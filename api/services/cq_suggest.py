"""From a competency question to the part of the ontology that answers it.

Given the question as text, propose the classes and relationships it needs, a
class to start the traversal from, a draft verification query — and the concepts
it asks for that the ontology does not have (`gaps`).

Two routes to the same shape of answer:

* the model (`settings.haiku_model`, one forced tool call) reads the question
  against `registry.schema_hint()`
* a rule-based route, used when the model is unavailable or slow: class names
  found in the question, joined along the shortest path through the registry's
  relationships

Either way the result is held against the registry before it is returned: a name
the registry does not declare is never shown as a class or relationship, it
becomes a gap; and the draft query gets the same static check a saved CQ gets.

The question is the user's own text, so it passes the INPUT guardrail before the
model sees it, as a chat question does (ADR-011): blocked means the model is not
called and the rule-based route answers.
"""

from __future__ import annotations

import logging
import re
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeout
from typing import Any

from api.aws_clients import bedrock_runtime
from api.config import HAIKU_REQUEST_FIELDS, settings
from api.services import cypher_guard
from api.services.guardrails import check as check_guardrail
from ontology import registry

log = logging.getLogger("mfg.cq_suggest")

_MODEL_BUDGET_S = 20
_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="cq-suggest")

# Words people use for a class, beyond its label and Korean name. Longer terms are
# matched first, so "2차 협력사" is not also read as "협력사".
_ALIASES: dict[str, tuple[str, ...]] = {
    "Product": ("완제품", "제품", "product"),
    "Module": ("모듈", "module"),
    "Component": ("부품", "컴포넌트", "component", "bom"),
    "RawMaterial": ("원자재", "원재료", "소재", "raw material"),
    "Manufacturer": ("제조사", "사업부", "manufacturer"),
    "Supplier": (
        "1차 협력사",
        "협력사",
        "공급사",
        "공급업체",
        "벤더",
        "supplier",
        "tier-1",
        "tier 1",
    ),
    "SubSupplier": ("2차 협력사", "하위 협력사", "sub-supplier", "subsupplier", "tier-2", "tier 2"),
    "CustomerAccount": ("oem 고객", "고객사", "고객", "납품처", "customer"),
    "Plant": ("공장", "생산 시설", "생산시설", "plant"),
    "Region": ("지역", "국가", "나라", "region"),
    "TradeLane": ("운송 lane", "운송 경로", "물류 경로", "lane", "운송", "출하"),
    "Standard": ("표준", "규격", "standard", "aec-q", "jedec", "ipc", "iatf", "iso"),
    "Certification": ("인증서", "인증", "certification"),
    "Regulation": ("규제", "법규", "regulation", "rohs", "reach", "cbam", "ira", "usmca"),
    "Substance": ("화학물질", "유해 물질", "유해물질", "물질", "substance", "svhc"),
    "QualityIncident": ("품질 인시던트", "인시던트", "불량", "품질 이슈", "incident"),
    "EightDReport": ("8d 리포트", "8d 보고서", "8d"),
    "RootCause": ("근본원인", "근본 원인", "원인", "root cause"),
    "Telemetry": ("텔레메트리", "센서", "telemetry", "sensor"),
    "MaintenanceEvent": ("정비 이벤트", "정비", "보전", "maintenance"),
    "ESGIndicator": ("esg 지표", "esg"),
    "CarbonScope": ("탄소 scope", "탄소 배출", "탄소", "배출량", "scope", "co2"),
}

# Things manufacturing questions ask about that this ontology does not model.
_KNOWN_GAPS: dict[str, tuple[str, ...]] = {
    "재고": ("재고", "inventory", "stock"),
    "창고": ("창고", "warehouse"),
    "주문": ("주문", "발주", "purchase order", "po"),
    "계약": ("계약", "contract"),
    "설비": ("설비", "장비", "equipment", "machine"),
    "작업자": ("작업자", "인력", "operator", "worker"),
    "수요 예측": ("수요", "forecast", "demand"),
    "환율": ("환율", "exchange rate"),
}


def _var(label: str) -> str:
    return re.sub(r"(?<!^)(?=[A-Z])", "_", label).lower()


def _find_terms(question: str, table: dict[str, tuple[str, ...]]) -> list[str]:
    """Keys of `table` whose terms occur in the question, in order of first mention.
    A span of text is claimed by the longest term that covers it."""
    text = question.lower()
    spans: list[tuple[int, int, str]] = []
    terms = sorted(
        ((term, key) for key, ts in table.items() for term in ts), key=lambda tk: -len(tk[0])
    )
    for term, key in terms:
        # A Latin term must start a word and not run into more letters ("po" is not in
        # "component"); digits may follow ("aec-q" in "AEC-Q100").
        pattern = rf"(?<![a-z0-9]){re.escape(term)}(?![a-z])" if term.isascii() else re.escape(term)
        for m in re.finditer(pattern, text):
            if not any(s < m.end() and m.start() < e for s, e, _ in spans):
                spans.append((m.start(), m.end(), key))
    out: list[str] = []
    for _, _, key in sorted(spans):
        if key not in out:
            out.append(key)
    return out


def _neighbours() -> dict[str, list[tuple[str, str, str, str]]]:
    """label -> [(other label, src, rel, dst)] over every registry relationship,
    usable in both directions."""
    adj: dict[str, list[tuple[str, str, str, str]]] = {n.label: [] for n in registry.NODES}
    for e in registry.EDGES:
        adj[e.src].append((e.dst, e.src, e.rel, e.dst))
        adj[e.dst].append((e.src, e.src, e.rel, e.dst))
    return adj


def connect(labels: list[str]) -> list[tuple[str, str, str]]:
    """Directed `(src, rel, dst)` relationships that join the given classes into one
    connected pattern: each class is attached to what is already joined by the
    shortest path through the registry. Classes on the way are pulled in."""
    if not labels:
        return []
    adj = _neighbours()
    joined = [labels[0]]
    triples: list[tuple[str, str, str]] = []
    for target in labels[1:]:
        if target in joined:
            continue
        # BFS from everything joined so far to `target`.
        prev: dict[str, tuple[str, tuple[str, str, str]] | None] = {lbl: None for lbl in joined}
        queue = deque(joined)
        while queue and target not in prev:
            here = queue.popleft()
            for other, src, rel, dst in adj[here]:
                if other not in prev:
                    prev[other] = (here, (src, rel, dst))
                    queue.append(other)
        if target not in prev:
            joined.append(target)  # no path: it stays a class on its own
            continue
        path: list[tuple[str, str, str]] = []
        node = target
        while prev[node] is not None:
            node, triple = prev[node][0], prev[node][1]  # type: ignore[index]
            path.append(triple)
        for src, rel, dst in reversed(path):
            if (src, rel, dst) not in triples:
                triples.append((src, rel, dst))
            for lbl in (src, dst):
                if lbl not in joined:
                    joined.append(lbl)
    return triples


def draft_cypher(labels: list[str], triples: list[tuple[str, str, str]]) -> str:
    """A read that walks the suggested pattern and returns each class's id."""
    if not labels:
        return ""
    lines: list[str] = []
    bound: set[str] = set()

    def node(label: str) -> str:
        if label in bound:
            return f"({_var(label)})"
        bound.add(label)
        return f"({_var(label)}:{label})"

    for src, rel, dst in triples:
        left = node(src)
        lines.append(f"MATCH {left}-[:{rel}]->{node(dst)}")
    for label in labels:
        if label not in bound:
            lines.append(f"MATCH {node(label)}")
    ordered = [
        lbl for lbl in dict.fromkeys([*labels, *(t for tr in triples for t in (tr[0], tr[2]))])
    ]
    returns = ", ".join(f"{_var(lbl)}.id AS {_var(lbl)}_id" for lbl in ordered)
    lines.append(f"RETURN {returns}")
    lines.append("LIMIT 20")
    return "\n".join(lines)


def _from_rules(question: str) -> dict[str, Any]:
    named = _find_terms(question, _ALIASES)
    triples = connect(named)
    # Classes the join passes through are part of the mapping too.
    labels = list(dict.fromkeys([*named, *(end for s, _, d in triples for end in (s, d))]))
    return {
        "labels": labels,
        "triples": triples,
        "entry": next((lbl for lbl in labels if registry.node_spec(lbl).entry), None),
        "gaps": _find_terms(question, _KNOWN_GAPS),
        "cypher": draft_cypher(labels, triples),
        "params": {},
        "reasons": {},
    }


# ─────────────────────────────────── model ──────────────────────────────────

_TOOL_SCHEMA = {
    "type": "object",
    "properties": {
        "classes": {
            "type": "array",
            "description": "Ontology classes the question needs, most central first.",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string", "description": "Exact class label from the list"},
                    "reason": {
                        "type": "string",
                        "description": "한 문장, 한국어: 이 클래스가 필요한 이유",
                    },
                },
                "required": ["label", "reason"],
            },
        },
        "relations": {
            "type": "array",
            "description": "Relationship types the question needs (exact names from the schema).",
            "items": {"type": "string"},
        },
        "entry_class": {
            "type": "string",
            "description": "The class to start the traversal from (an entry class).",
        },
        "gaps": {
            "type": "array",
            "description": "한국어 명사. 질문에 필요한데 목록에 없는 개념 (없으면 빈 배열).",
            "items": {"type": "string"},
        },
        "cypher": {
            "type": "string",
            "description": "One read-only openCypher query that answers the question, "
            "or an empty string if the schema cannot answer it.",
        },
        "params": {
            "type": "object",
            "description": "Example value for every $parameter the query uses.",
            "additionalProperties": {"type": "string"},
        },
    },
    "required": ["classes", "relations", "entry_class", "gaps", "cypher", "params"],
}

_SYSTEM = (
    "You map competency questions for a hi-tech manufacturing ontology onto its classes "
    "and relationships. Use only the class labels and relationship types you are given, "
    "spelled exactly. If the question needs a concept that is not listed, put it in `gaps` "
    "and do not invent a label for it.\n"
    "The query must be a read: MATCH / OPTIONAL MATCH / WHERE / WITH / RETURN / ORDER BY / "
    "LIMIT only. Follow the relationship directions as written. Match a specific node by "
    "its `id` property through a $parameter and give an example value in `params`. Return "
    "named columns (`x.id AS x_id`), never whole nodes, and end with LIMIT 20 unless the "
    "query aggregates. If the listed schema cannot answer the question, return an empty "
    "`cypher` and say what is missing in `gaps`."
)


def _class_list() -> str:
    return "\n".join(
        f"- {n.label} ({n.ko}){' — entry class' if n.entry else ''}" for n in registry.NODES
    )


def _ask_model(question: str, persona: str | None) -> dict[str, Any]:
    user = (
        f"## Classes\n{_class_list()}\n\n"
        f"## Relationships (direction as written)\n{registry.schema_hint()}\n\n"
        "Ids look like AMZN-CMP-IC-00001 (Component), AMZN-SUP1-001 (Supplier), "
        "AMZN-PLANT-001 (Plant), INC-2026-0412 (QualityIncident); a Standard's or "
        "Regulation's id is its code (AEC-Q100, RoHS); a Region's id is its country code (KR).\n\n"
        f"## Competency question{f' (asked by: {persona})' if persona else ''}\n{question}\n\n"
        "Call `emit_mapping` exactly once."
    )
    resp = bedrock_runtime().converse(
        # The Haiku tier only: the chat model (Sonnet 5.5) rejects a forced tool choice.
        # No sampling parameters — the newer tiers refuse non-default values.
        modelId=settings.haiku_model,
        messages=[{"role": "user", "content": [{"text": user}]}],
        system=[{"text": _SYSTEM}],
        inferenceConfig={"maxTokens": 1200},
        additionalModelRequestFields=HAIKU_REQUEST_FIELDS,
        toolConfig={
            "tools": [
                {
                    "toolSpec": {
                        "name": "emit_mapping",
                        "description": "Emit the ontology mapping for the competency question.",
                        "inputSchema": {"json": _TOOL_SCHEMA},
                    }
                }
            ],
            "toolChoice": {"tool": {"name": "emit_mapping"}},
        },
    )
    for block in resp.get("output", {}).get("message", {}).get("content", []):
        tool_use = block.get("toolUse")
        if tool_use and tool_use.get("name") == "emit_mapping":
            return tool_use.get("input") or {}
    raise RuntimeError(f"no tool_use block (stop={resp.get('stopReason')!r})")


class _Blocked(Exception):
    """The guardrail refused the question: the model is not called."""


def _screen(question: str) -> None:
    """INPUT guardrail on the question. Raises `_Blocked`; a check that could not
    be made fails open with a log line, like the chat's."""
    if not settings.bedrock_guardrail_id:
        return
    try:
        verdict = check_guardrail(question, "INPUT")
    except Exception as e:
        log.warning("cq suggest: guardrail check failed (fail-open): %s", type(e).__name__)
        return
    if verdict.blocked:
        log.warning("cq suggest: guardrail intervened: %s", ",".join(verdict.hits))
        raise _Blocked


def _screened_ask(question: str, persona: str | None) -> dict[str, Any]:
    _screen(question)
    return _ask_model(question, persona)


def _from_model(raw: dict[str, Any]) -> dict[str, Any]:
    """The model's answer with everything the registry does not declare moved to gaps."""
    known = set(registry.labels())
    rels = set(registry.rel_types())
    labels: list[str] = []
    reasons: dict[str, str] = {}
    gaps = [str(g).strip()[:40] for g in raw.get("gaps") or [] if str(g).strip()]
    for item in raw.get("classes") or []:
        label = str((item or {}).get("label", "")).strip()
        if label in known:
            if label not in labels:
                labels.append(label)
                reasons[label] = str(item.get("reason", ""))[:200]
        elif label and label not in gaps:
            gaps.append(label[:40])
    cypher = str(raw.get("cypher") or "").strip()
    if cypher and cypher_guard.blocked_clause(cypher):
        cypher = ""  # a write is never offered as a draft
    report = cypher_guard.analyze(cypher)
    # The query is the link to the ontology: what it names is part of the suggestion.
    for label in report["labels"]:
        if label in known and label not in labels:
            labels.append(label)
    wanted = [r for r in dict.fromkeys([*(raw.get("relations") or []), *report["rels"]])]
    for rel in wanted:
        if rel not in rels and rel not in gaps:
            gaps.append(str(rel)[:40])
    triples = [
        (e.src, e.rel, e.dst)
        for e in registry.EDGES
        if e.rel in wanted and e.src in labels and e.dst in labels
    ]
    entry = str(raw.get("entry_class") or "")
    if entry not in labels or not registry.node_spec(entry).entry:
        entry = next((lbl for lbl in labels if registry.node_spec(lbl).entry), "")
    params = raw.get("params") if isinstance(raw.get("params"), dict) else {}
    return {
        "labels": labels,
        "triples": list(dict.fromkeys(triples)),
        "entry": entry or None,
        "gaps": list(dict.fromkeys(gaps))[:12],
        "cypher": cypher,
        "params": {str(k): str(v)[:200] for k, v in params.items() if k in report["params"]},
        "reasons": reasons,
    }


def suggest(question: str, persona: str | None = None) -> dict[str, Any]:
    """Classes, relationships, entry class, gaps and a draft query for a CQ.

    `source` is `model` or `rules`; `check` is the registry check on the draft query;
    `guardrail_blocked` says the rules answered because the guardrail refused the question.
    """
    source = "model"
    blocked = False
    try:
        found = _from_model(_pool.submit(_screened_ask, question, persona).result(_MODEL_BUDGET_S))
    except _Blocked:
        found, source, blocked = _from_rules(question), "rules", True
    except FutureTimeout:
        log.warning("cq suggest: model exceeded %ss — rule-based suggestion", _MODEL_BUDGET_S)
        found, source = _from_rules(question), "rules"
    except Exception as e:
        log.warning("cq suggest: model failed (%s) — rule-based suggestion", type(e).__name__)
        found, source = _from_rules(question), "rules"
    if source == "model" and not found["labels"] and not found["gaps"]:
        found, source = _from_rules(question), "rules"

    classes = []
    for label in found["labels"]:
        spec = registry.node_spec(label)
        classes.append(
            {
                "label": label,
                "ko": spec.ko,
                "group": spec.group,
                "entry": spec.entry,
                "reason": found["reasons"].get(label, ""),
            }
        )
    return {
        "question": question,
        "source": source,
        "guardrail_blocked": blocked,
        "classes": classes,
        "relations": [{"src": s, "rel": r, "dst": d} for s, r, d in found["triples"]],
        "entry_class": found["entry"],
        "gaps": found["gaps"],
        "cypher": found["cypher"],
        "params": found["params"],
        "check": cypher_guard.analyze(found["cypher"]),
    }
