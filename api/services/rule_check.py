"""Run the ontology's rules (`ontology/rules.py`) against the graph.

Each rule's Cypher returns the rows that break it, so a rule passes when the
query comes back empty. The queries go through the read-only gateway like any
other (`cypher_guard.run_readonly`).

When Neptune cannot be asked, the range and cardinality rules are evaluated on
the synthetic dataset built in memory instead (`_synthetic: true`) — the same
rules, the same data the loader would write; hand-written rules have no such
evaluator and are reported as skipped. A result never claims more than it
checked: `graph` says which of the two answered.
"""

from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from api.services import cypher_guard
from ontology import rules as rl

log = logging.getLogger("mfg.rule_check")

SAMPLE_ROWS = 10
_CACHE_TTL_S = 600

_cache: dict[str, Any] = {"at": 0.0, "result": None}
_run_lock = threading.Lock()
_dataset_lock = threading.Lock()
_dataset: Any = None


def describe(rule: rl.Rule) -> dict[str, Any]:
    return {
        "id": rule.id,
        "kind": rule.kind,
        "title": rule.title,
        "severity": rule.severity,
        "labels": list(rule.labels),
        "rels": list(rule.rels),
        "cypher": rule.cypher,
        "sparql": rule.sparql,
        "shacl": rule.shacl,
    }


def list_rules() -> list[dict[str, Any]]:
    return [describe(r) for r in rl.rules()]


def _synthetic_graph() -> Any:
    """The generated dataset as the loader would build it (about 2 s, then cached)."""
    global _dataset
    with _dataset_lock:
        if _dataset is None:
            from data.load_graph import build_graph, generated_records

            _dataset = build_graph(records=generated_records())
        return _dataset


def _outcome(rule: rl.Rule, rows: list, latency_ms: int | None = None) -> dict[str, Any]:
    more = len(rows) > rl.VIOLATION_LIMIT
    count = min(len(rows), rl.VIOLATION_LIMIT)
    if count == 0:
        status = "pass"
    else:
        status = "fail" if rule.severity == "violation" else "warn"
    out: dict[str, Any] = {
        "rule_id": rule.id,
        "status": status,
        "violations": count,
        "more": more,
        "sample": rows[:SAMPLE_ROWS],
    }
    if latency_ms is not None:
        out["latency_ms"] = latency_ms
    return out


def _on_graph(rule: rl.Rule) -> dict[str, Any]:
    try:
        result = cypher_guard.run_readonly(rule.cypher, max_rows=rl.VIOLATION_LIMIT + 1)
    except cypher_guard.GraphUnavailable:
        raise
    except Exception as e:  # QueryError / ReadOnlyViolation: this rule, not the run
        return {"rule_id": rule.id, "status": "error", "violations": 0, "detail": str(e)[:300]}
    return _outcome(rule, result["results"], result["latency_ms"])


def _on_graph_after_probe(rule: rl.Rule) -> dict[str, Any]:
    """The probe showed the graph answers. A later rule it does not answer (a
    timeout, a 5xx) is that rule's error — it must not discard the others'
    results and swap the whole run for the generated dataset."""
    try:
        return _on_graph(rule)
    except cypher_guard.GraphUnavailable as e:
        return {
            "rule_id": rule.id,
            "status": "error",
            "violations": 0,
            "detail": f"그래프가 이 규칙의 질의에 응답하지 못했습니다 ({e})."[:300],
        }


def _on_dataset(rule: rl.Rule) -> dict[str, Any]:
    rows = rl.violations(rule, _synthetic_graph())
    if rows is None:
        return {
            "rule_id": rule.id,
            "status": "skipped",
            "violations": 0,
            "detail": "직접 작성한 규칙은 그래프에 연결돼야 실행할 수 있습니다.",
        }
    # Same cap the Cypher has, so both paths report "50, and more" alike.
    return _outcome(rule, rows[: rl.VIOLATION_LIMIT + 1])


def _summarise(results: list[dict[str, Any]], graph: str) -> dict[str, Any]:
    counts = {"pass": 0, "fail": 0, "warn": 0, "skipped": 0, "error": 0}
    for r in results:
        counts[r["status"]] += 1
    return {
        "graph": graph,
        "_synthetic": graph == "synthetic",
        "ran_at": int(time.time()),
        "total": len(results),
        **counts,
        "results": results,
    }


def run_rules() -> dict[str, Any]:
    """Run every rule now and remember the outcome for `last_run()`."""
    all_rules = rl.rules()
    with _run_lock:
        try:
            # One probe decides where the rules run; the rest go in parallel.
            first = _on_graph(all_rules[0])
        except cypher_guard.GraphUnavailable as e:
            log.info("rules: graph unavailable (%s) — evaluating on the synthetic dataset", e)
            result = _summarise([_on_dataset(r) for r in all_rules], "synthetic")
        else:
            with ThreadPoolExecutor(max_workers=6) as pool:
                rest = list(pool.map(_on_graph_after_probe, all_rules[1:]))
            result = _summarise([first, *rest], "neptune")
        _cache["at"] = time.time()
        _cache["result"] = result
        return result


def last_run() -> dict[str, Any] | None:
    """The most recent run in this process, if it is younger than the cache TTL."""
    if _cache["result"] is not None and time.time() - _cache["at"] < _CACHE_TTL_S:
        return _cache["result"]
    return None
