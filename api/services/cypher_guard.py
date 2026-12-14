"""Read-only openCypher: the one path a query written outside this codebase takes
to the graph — whether the chat model wrote it (`chat._tool_neptune`) or a user
saved it (a competency question, a metric).

Three steps, each independent of the others:

* `blocked_clause()` — the deterministic deny-list of write / destructive clauses
  (ADR-002). The task role's read-only Neptune grant is the second wall.
* `analyze()` — which classes and relationships the query names, and whether
  `ontology/registry.py` declares them (`ontology/cypher_refs.py`). No graph needed.
* `run_readonly()` — deny-list, row cap, bounded result, timed.
"""

from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

import requests
from botocore.exceptions import BotoCoreError, ClientError

from api.services.neptune import get_neptune
from ontology import cypher_refs

log = logging.getLogger("mfg.cypher_guard")

# Deterministic deny-list of Cypher write/destructive clauses + dangerous
# procedure namespaces. Defense-in-depth against LLM prompt-injection — the
# system prompt and Bedrock Guardrails are probabilistic; this is not.
# `\b` word boundaries + IGNORECASE catch case mixing; the COMPILE constants
# keep the hot-path cheap. `blocked_clause` also runs it over a comment- and
# backtick-stripped copy so LOAD/**/CSV or CALL `db`.x() can't split a
# multi-word clause. The `apoc` lookahead is an allow-list: only the six
# read-only namespaces pass, so `apoc.cypher.*` and `apoc.periodic.*` (which
# run a Cypher string) are refused. `\s*` around the dot keeps
# `CALL apoc . cypher.run(…)` from slipping past.
WRITE_PATTERN = re.compile(
    r"\b("
    r"CREATE|DELETE|DETACH\s+DELETE|SET|REMOVE|MERGE|DROP|"
    r"FOREACH|LOAD\s+CSV|USING\s+PERIODIC\s+COMMIT|"
    r"CALL\s+db\s*\.\s*|CALL\s+dbms\s*\.\s*|"
    r"CALL\s+apoc\s*\.\s*(?!coll|convert|map|meta|text|util)"
    r")\b",
    re.IGNORECASE,
)

# Cost cap for reads nobody reviewed. `MATCH (t:Telemetry) RETURN t` would
# otherwise pull thousands of nodes into the Bedrock toolResult (next-turn
# ValidationException / context blow-up) and the SSE tool_result event.
MAX_ROWS = 100
RESULT_MAX_BYTES = 32_000
# Answers about the caller, not the query: not authenticated, not authorised,
# throttled. The graph was not asked, so these are not a `QueryError`.
_NOT_ASKED = frozenset({401, 403, 429})
_TRAILING_LIMIT = re.compile(
    r"\bLIMIT\s+(\d+|\$[A-Za-z_][A-Za-z0-9_]*)\s*$",
    re.IGNORECASE,
)


class ReadOnlyViolation(ValueError):
    """The query holds a write / destructive clause; `clause` names it."""

    def __init__(self, clause: str):
        super().__init__(f"read-only mode: {clause} rejected")
        self.clause = clause


class GraphUnavailable(RuntimeError):
    """Neptune is not configured or did not answer — no statement about the data."""


class QueryError(RuntimeError):
    """Neptune answered and refused the query (syntax, unknown function, …)."""


def strip_comments(cypher: str, *, drop_backticks: bool = False) -> str:
    """Replace `//` and `/* */` comments with a space, honouring string
    literals and backtick identifiers.

    Cypher treats comments as whitespace, so `LOAD/**/CSV` or
    `CALL/**/db.labels()` execute but slip past a whitespace-only regex. The deny-list
    therefore also runs on this normalised form (with backticks dropped so
    `` CALL `db`.labels() `` normalises to `CALL db.labels()`). String
    contents are kept verbatim — a keyword inside a literal stays visible
    (false positive at worst, never a false negative).
    """
    out: list[str] = []
    i, n = 0, len(cypher)
    quote: str | None = None
    while i < n:
        ch = cypher[i]
        if quote:
            if ch == "\\" and quote != "`" and i + 1 < n:
                out.append(cypher[i : i + 2])
                i += 2
                continue
            if ch == quote:
                quote = None
                if ch == "`" and drop_backticks:
                    i += 1
                    continue
            out.append(ch)
            i += 1
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            if not (ch == "`" and drop_backticks):
                out.append(ch)
            i += 1
            continue
        if cypher.startswith("//", i):
            j = cypher.find("\n", i)
            i = n if j == -1 else j  # keep the newline itself
            out.append(" ")
            continue
        if cypher.startswith("/*", i):
            j = cypher.find("*/", i + 2)
            i = n if j == -1 else j + 2
            out.append(" ")
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def blocked_clause(cypher: str) -> str | None:
    """The write / destructive clause in `cypher`, upper-cased, or None for a read."""
    # Deny-list on the raw text AND on the comment/backtick-normalised form.
    m = WRITE_PATTERN.search(cypher) or WRITE_PATTERN.search(
        strip_comments(cypher, drop_backticks=True)
    )
    return " ".join(m.group(0).upper().split()) if m else None


def cap_rows(cypher: str, limit: int = MAX_ROWS, params: dict[str, Any] | None = None) -> str:
    """Append `LIMIT <limit>` or clamp a larger trailing LIMIT.

    Expects comment-free input (so the appended clause can't land inside a
    trailing `//` comment). A trailing `LIMIT $param` becomes a literal: the
    bound value when `params` holds a whole number for it (a metric's "top
    N"), never above the cap; the cap itself otherwise. The param may be
    reused elsewhere, so it isn't rewritten. UNION / non-literal limits are
    still bounded by the post-hoc slice in `truncate_rows`.
    """
    q = cypher.rstrip().rstrip(";").rstrip()
    m = _TRAILING_LIMIT.search(q)
    if not m:
        return f"{q}\nLIMIT {limit}"
    token = m.group(1)
    if token.startswith("$"):
        bound = (params or {}).get(token[1:])
        asked = bound if isinstance(bound, int) and not isinstance(bound, bool) else limit
        return f"{q[:m.start(1)]}{min(max(asked, 0), limit)}{q[m.end(1):]}"
    if int(token) > limit:
        return f"{q[:m.start(1)]}{limit}{q[m.end(1):]}"
    return q


def truncate_rows(
    rows: list, max_rows: int = MAX_ROWS, max_bytes: int = RESULT_MAX_BYTES
) -> dict[str, Any]:
    """Bound a result by row count and serialized size, with an explicit marker
    so the reader knows it is looking at a partial answer."""
    total = len(rows)
    kept: list = []
    used = 0
    truncated = total > max_rows
    for row in rows[:max_rows]:
        size = len(json.dumps(row, ensure_ascii=False, default=str).encode("utf-8")) + 1
        if used + size > max_bytes:
            truncated = True
            break
        kept.append(row)
        used += size
    out: dict[str, Any] = {"results": kept, "row_count": len(kept)}
    if truncated:
        out["truncated"] = True
        out["rows_returned_by_db"] = total
        out["note"] = (
            f"결과가 {total}행 중 {len(kept)}행으로 잘렸습니다 "
            f"(최대 {max_rows}행 / {max_bytes // 1000}KB). "
            "필요한 속성만 RETURN 하거나 집계(count/collect)·LIMIT 으로 범위를 좁혀 다시 질의하세요."
        )
    return out


def analyze(cypher: str) -> dict[str, Any]:
    """Static report on a query: is it a read, what does it name, does the
    registry declare those names. JSON-able; `ok` is true only for a read whose
    every label, relationship, direction and edge property is declared."""
    text = cypher.strip()
    refs = cypher_refs.parse(strip_comments(text))
    found = cypher_refs.check(refs)
    clause = blocked_clause(text) if text else None
    return {
        "ok": bool(text) and clause is None and found.ok,
        "empty": not text,
        "read_only": clause is None,
        "blocked_clause": clause,
        "labels": sorted(refs.labels),
        "rels": sorted(refs.rels),
        "params": cypher_refs.params(text),
        "unknown_labels": found.unknown_labels,
        "unknown_rels": found.unknown_rels,
        "bad_patterns": found.bad_patterns,
        "unknown_rel_props": found.unknown_rel_props,
    }


def run_readonly(
    cypher: str, params: dict[str, Any] | None = None, *, max_rows: int = MAX_ROWS
) -> dict[str, Any]:
    """Run a read against Neptune: `{results, row_count, latency_ms, truncated?}`.

    Raises `ReadOnlyViolation` before anything is sent, `GraphUnavailable` when
    the graph cannot be asked, `QueryError` when it rejects the query.
    """
    text = (cypher or "").strip()
    if not text:
        raise QueryError("empty cypher")
    clause = blocked_clause(text)
    if clause:
        log.warning("blocked write clause %r in cypher=%r", clause, text[:200])
        raise ReadOnlyViolation(clause)
    # Comments are whitespace in Cypher, so executing the stripped form is
    # semantically identical and lets `cap_rows` append safely.
    capped = cap_rows(strip_comments(text), max_rows, params)
    try:
        client = get_neptune()
    except Exception as e:  # NEPTUNE_ENDPOINT unset, no credentials
        raise GraphUnavailable(str(e)) from e
    t0 = time.perf_counter()
    try:
        rows = client.run_cypher(capped, params or {}) or []
    except requests.HTTPError as e:
        status = e.response.status_code if e.response is not None else 0
        if 400 <= status < 500 and status not in _NOT_ASKED:
            detail = (e.response.text if e.response is not None else str(e))[:300]
            raise QueryError(detail) from e
        raise GraphUnavailable(f"neptune {status}") from e
    except requests.RequestException as e:
        raise GraphUnavailable(type(e).__name__) from e
    except (RuntimeError, BotoCoreError, ClientError) as e:
        # The client signs inside the call (SigV4), so this is where missing
        # credentials or a failed refresh show up — not at `get_neptune()`.
        raise GraphUnavailable(type(e).__name__) from e
    out = truncate_rows(rows, max_rows)
    out["latency_ms"] = int((time.perf_counter() - t0) * 1000)
    return out
