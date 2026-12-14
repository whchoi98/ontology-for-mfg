"""Competency questions (CQ) — the questions the ontology has to be able to answer,
kept as shared, verifiable records instead of a list in a document.

One CQ goes through a cycle:

* define  — the question, who asks it, a verification query and what its result
            must look like (`Expectation`)
* share   — `draft → review → approved`, with comments; anyone signed in can review
* verify  — in two stages. *Ontology*: the query may only name classes and
            relationships the registry declares (static, no graph). *Data*: the
            query is run read-only and the result is held against the expectation

A CQ may be saved before the ontology can answer it — that is what a requirement
is. The names it needs and the registry lacks show up as gaps (`coverage()`), which
is how a CQ drives the next change to the ontology.

The link between a CQ and the ontology is the query: the classes and
relationships it names are read out of it (`ontology/cypher_refs.py`).
"""

from __future__ import annotations

import json
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from api.services import cypher_guard
from api.services.store import AlreadyExists, Doc, Forbidden, NotFound, get_store
from ontology import registry

KIND = "cq"
SEED_VERSION = 1
RUNS_KEPT = 20
COMMENTS_KEPT = 200
SAMPLE_ROWS = 3
SAMPLE_MAX_BYTES = 1500

Persona = Literal["buyer", "engineer", "quality", "scm", "plant"]
Status = Literal["draft", "review", "approved", "retired"]
Scalar = str | int | float

# What may follow what. Editing an approved CQ sends it back to review (see update_cq).
TRANSITIONS: dict[str, tuple[str, ...]] = {
    "draft": ("review", "retired"),
    "review": ("approved", "draft", "retired"),
    "approved": ("review", "retired"),
    "retired": ("draft",),
}


class Expectation(BaseModel):
    """What the verification query's result must look like for the CQ to pass."""

    # min_rows: at least `value` rows · max_rows: at most `value` rows (0 == "must not
    # exist") · contains: some returned value contains `text`
    kind: Literal["min_rows", "max_rows", "contains"] = "min_rows"
    value: int = Field(1, ge=0, le=cypher_guard.MAX_ROWS)
    text: str = Field("", max_length=200)


class CqInput(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    persona: Persona | None = None
    cypher: str = Field("", max_length=4000)
    params: dict[str, Scalar] = Field(default_factory=dict, max_length=8)
    expectation: Expectation = Field(default_factory=Expectation)
    # Concepts the question needs and the ontology does not have yet.
    gaps: list[str] = Field(default_factory=list, max_length=12)


class CqUpdate(CqInput):
    version: int = Field(ge=1)


class InvalidCq(ValueError):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


class VersionConflict(RuntimeError):
    def __init__(self, current: int):
        super().__init__(f"version is now {current}")
        self.current = current


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# ──────────────────────────────── built-in CQs ──────────────────────────────
# Like the metrics, these queries are checked by tests/integration/test_graph_contract.py
# against what the loader writes.

_SEEDS: list[dict[str, Any]] = [
    {
        "id": "CQ-0001",
        "question": "이 부품을 공급하는 1차 협력사는 누구이고 어느 지역에 있는가?",
        "persona": "buyer",
        "cypher": (
            "MATCH (c:Component {id: $component_id})-[s:SUPPLIED_BY]->(sup:Supplier)"
            "-[:LOCATED_IN]->(r:Region)\n"
            "RETURN sup.id AS supplier_id, sup.name AS supplier, r.id AS region,\n"
            "       s.unit_price_usd AS unit_price_usd, s.leadtime AS leadtime_days"
        ),
        "params": {"component_id": "AMZN-CMP-DIS-00001"},
        "status": "approved",
    },
    {
        "id": "CQ-0002",
        "question": "AEC-Q100을 따르는 부품은 어떤 모듈에 들어가는가?",
        "persona": "engineer",
        "cypher": (
            "MATCH (m:Module)-[:CONSISTS_OF]->(c:Component)-[:CONFORMS_TO]->"
            "(st:Standard {id: $standard_id})\n"
            "RETURN c.id AS component_id, c.category AS category, m.id AS module_id\n"
            "LIMIT 20"
        ),
        "params": {"standard_id": "AEC-Q100"},
        "status": "approved",
    },
    {
        "id": "CQ-0003",
        "question": "이 품질 인시던트의 근본원인은 어느 협력사를 가리키는가?",
        "persona": "quality",
        "cypher": (
            "MATCH (d:EightDReport)-[:ADDRESSES]->(i:QualityIncident {id: $incident_id})\n"
            "MATCH (d)-[:IDENTIFIES]->(rc:RootCause)-[:LINKED_TO]->(sup:Supplier)\n"
            "RETURN i.id AS incident_id, rc.id AS root_cause_id, rc.description AS root_cause,\n"
            "       sup.id AS supplier_id, sup.name AS supplier"
        ),
        "params": {"incident_id": "INC-2026-0412"},
        "status": "approved",
    },
    {
        "id": "CQ-0004",
        "question": "CBAM 대상 운송 lane으로 출하하는 공장은 어디인가?",
        "persona": "scm",
        "cypher": (
            "MATCH (p:Plant)-[:SHIPS_VIA]->(l:TradeLane)-[:SUBJECT_TO]->"
            "(reg:Regulation {id: $regulation_id})\n"
            "RETURN p.id AS plant_id, p.region AS region, count(l) AS lanes\n"
            "ORDER BY lanes DESC"
        ),
        "params": {"regulation_id": "CBAM"},
        "status": "approved",
    },
    {
        "id": "CQ-0005",
        "question": "이 공장의 센서는 어떤 부품을 감시하는가?",
        "persona": "plant",
        "cypher": (
            "MATCH (c:Component)<-[:MONITORS]-(t:Telemetry)-[:FROM]->(p:Plant {id: $plant_id})\n"
            "RETURN t.id AS sensor_id, t.metric AS metric, c.id AS component_id\n"
            "LIMIT 20"
        ),
        "params": {"plant_id": "AMZN-PLANT-001"},
        "status": "approved",
    },
    {
        "id": "CQ-0006",
        "question": "RoHS 제한 물질을 선언한 부품이 들어간 완제품은 무엇인가?",
        "persona": "quality",
        "cypher": (
            "MATCH (pr:Product)-[:HAS_MODULE]->(m:Module)-[:CONSISTS_OF]->(c:Component)\n"
            "MATCH (c)-[:CONTAINS_SUBSTANCE]->(sub:Substance)-[:REGULATED_BY]->"
            "(reg:Regulation {id: $regulation_id})\n"
            "RETURN pr.id AS product_id, count(DISTINCT c) AS components\n"
            "ORDER BY components DESC\n"
            "LIMIT 20"
        ),
        "params": {"regulation_id": "RoHS"},
        "status": "review",
    },
    {
        "id": "CQ-0007",
        "question": "2차 협력사가 이 지역에 있는 1차 협력사는 누구인가?",
        "persona": "buyer",
        "cypher": (
            "MATCH (sup:Supplier)-[:SUB_SUPPLIES]->(sub:SubSupplier)-[:LOCATED_IN]->"
            "(r:Region {id: $region_id})\n"
            "RETURN sup.id AS supplier_id, sup.name AS supplier, count(sub) AS sub_suppliers\n"
            "ORDER BY sub_suppliers DESC"
        ),
        "params": {"region_id": "CN"},
        "status": "review",
    },
    {
        "id": "CQ-0008",
        "question": "재고가 안전 재고보다 적은 부품은 어느 창고에 있는가?",
        "persona": "scm",
        "cypher": "",
        "params": {},
        "gaps": ["재고", "창고"],
        "status": "draft",
    },
]


def seeds() -> list[tuple[str, Doc]]:
    stamp = "2026-12-14T00:00:00Z"
    out: list[tuple[str, Doc]] = []
    for raw in _SEEDS:
        out.append(
            (
                raw["id"],
                {
                    "expectation": Expectation().model_dump(),
                    "gaps": [],
                    **raw,
                    "version": 1,
                    "author": "system",
                    "builtin": True,
                    "created_at": stamp,
                    "updated_at": stamp,
                    "comments": [],
                    "runs": [],
                },
            )
        )
    return out


def _store():
    store = get_store()
    store.seed(KIND, seeds(), SEED_VERSION)
    return store


def backend() -> str:
    return _store().backend


# ────────────────────────────────── validation ──────────────────────────────


def problems(definition: CqInput) -> list[str]:
    """Why this CQ cannot be stored. Names the ontology lacks are *not* a reason —
    a CQ may run ahead of the ontology — but a write clause always is."""
    out: list[str] = []
    # The gateway reads at most MAX_ROWS rows, so "at most MAX_ROWS" could not
    # tell exactly that many from more. Checked with or without a query: the
    # query may be added later, the bound is stored now.
    if (
        definition.expectation.kind == "max_rows"
        and definition.expectation.value >= cypher_guard.MAX_ROWS
    ):
        out.append(
            f"'행 수 이하' 기대값은 {cypher_guard.MAX_ROWS - 1} 이하여야 합니다 "
            f"(검증은 {cypher_guard.MAX_ROWS}행까지만 읽습니다)."
        )
    cypher = definition.cypher.strip()
    if not cypher:
        if definition.params:
            out.append("검증 질의가 없으면 매개변수 값을 둘 수 없습니다.")
        return out
    report = cypher_guard.analyze(cypher)
    if not report["read_only"]:
        out.append(f"쓰기 구문 {report['blocked_clause']}은 저장할 수 없습니다 (읽기 전용).")
    for name in report["params"]:
        if name not in definition.params:
            out.append(f"검증 질의가 쓰는 ${name}의 값이 없습니다.")
    for name in definition.params:
        if name not in report["params"]:
            out.append(f"매개변수 {name}을(를) 검증 질의가 쓰지 않습니다.")
    if definition.expectation.kind == "contains" and not definition.expectation.text.strip():
        out.append("'값 포함' 기대 조건에는 찾을 문자열이 필요합니다.")
    return out


def _public(doc: Doc) -> Doc:
    """A stored CQ plus what is derived at read time: the ontology check on its
    query and the most recent verification run."""
    runs = doc.get("runs") or []
    return {
        **doc,
        "check": cypher_guard.analyze(doc.get("cypher", "")),
        "last_run": runs[0] if runs else None,
    }


# ───────────────────────────────────── CRUD ─────────────────────────────────

_ID = re.compile(r"^CQ-(\d{4,})$")


def list_cqs() -> list[Doc]:
    return [_public(d) for d in _store().list(KIND)]


def get_cq(cq_id: str) -> Doc:
    doc = _store().get(KIND, cq_id)
    if doc is None:
        raise NotFound(cq_id)
    return _public(doc)


def create_cq(definition: CqInput, actor: str) -> Doc:
    issues = problems(definition)
    if issues:
        raise InvalidCq(issues)
    store = _store()
    now = _now()
    body: Doc = {
        **definition.model_dump(),
        "status": "draft",
        "version": 1,
        "author": actor,
        "builtin": False,
        "created_at": now,
        "updated_at": now,
        "comments": [],
        "runs": [],
    }
    # Ids are sequential for people to say out loud; two tasks can pick the same
    # next number, so the insert decides and the loser takes the following one.
    taken = [int(m.group(1)) for d in store.list(KIND) if (m := _ID.match(d["id"]))]
    number = max(taken, default=0) + 1
    for _ in range(20):
        cq_id = f"CQ-{number:04d}"
        try:
            return _public(store.create(KIND, cq_id, {**body, "id": cq_id}))
        except AlreadyExists:
            number += 1
    raise RuntimeError("could not allocate a CQ id")


def _written_by_someone_else(doc: Doc, actor: str) -> bool:
    """The definition of a CQ a user wrote is theirs to change; reviewing it
    (comments, status, verification) is open to everyone signed in. The seeded CQs
    are shared and anyone may edit them — an edit to an approved one sends it back
    to review. There is no reviewer or admin role in this API (ADR-014)."""
    author = doc.get("author")
    return not doc.get("builtin") and bool(author) and author != actor


def update_cq(cq_id: str, definition: CqUpdate, actor: str) -> Doc:
    issues = problems(definition)
    if issues:
        raise InvalidCq(issues)

    def apply(current: Doc) -> Doc:
        if _written_by_someone_else(current, actor):
            raise Forbidden("다른 사용자가 만든 CQ의 정의는 만든 사람만 수정할 수 있습니다.")
        if int(current.get("version", 1)) != definition.version:
            raise VersionConflict(int(current.get("version", 1)))
        fields = definition.model_dump(exclude={"version"})
        changed = any(
            current.get(k) != fields[k] for k in ("question", "cypher", "params", "expectation")
        )
        updated = {
            **current,
            **fields,
            "version": definition.version + 1,
            "updated_at": _now(),
            "updated_by": actor,
        }
        # A run belongs to the query and expectation it ran with: kept, it would
        # show the edited query as verified and feed the approval gate.
        if any(current.get(k) != fields[k] for k in ("cypher", "params", "expectation")):
            updated["runs"] = []
        # What was approved is no longer what is stored.
        if changed and current.get("status") == "approved":
            updated["status"] = "review"
            updated["comments"] = _with_comment(
                current, actor, "승인 후 내용이 바뀌어 다시 검토합니다.", kind="status", to="review"
            )
        return updated

    return _public(_store().mutate(KIND, cq_id, apply))


def delete_cq(cq_id: str, actor: str) -> bool:
    """Delete a CQ its author wrote. A seeded CQ is never deleted (the seed is
    written once and would not come back); retire it instead."""
    doc = _store().get(KIND, cq_id)
    if doc is None:
        return False
    if doc.get("builtin"):
        raise Forbidden("기본 제공 CQ는 삭제할 수 없습니다. 폐기 상태로 바꾸세요.")
    if _written_by_someone_else(doc, actor):
        raise Forbidden("다른 사용자가 만든 CQ는 만든 사람만 삭제할 수 있습니다.")
    return _store().delete(KIND, cq_id)


# ───────────────────────────── share: status, comments ──────────────────────


def _with_comment(doc: Doc, actor: str, text: str, *, kind: str = "comment", to: str = "") -> list:
    entry: Doc = {"by": actor, "at": _now(), "text": text, "kind": kind}
    if to:
        entry["to"] = to
    return [*(doc.get("comments") or []), entry][-COMMENTS_KEPT:]


def add_comment(cq_id: str, text: str, actor: str) -> Doc:
    def apply(current: Doc) -> Doc:
        return {**current, "comments": _with_comment(current, actor, text)}

    return _public(_store().mutate(KIND, cq_id, apply))


def set_status(cq_id: str, to: str, actor: str, note: str = "") -> Doc:
    def apply(current: Doc) -> Doc:
        status = current.get("status", "draft")
        if to not in TRANSITIONS.get(status, ()):
            raise InvalidCq([f"{status} 상태에서 {to}(으)로 바꿀 수 없습니다."])
        if to in ("review", "approved"):
            report = cypher_guard.analyze(current.get("cypher", ""))
            if report["empty"]:
                raise InvalidCq(["검증 질의가 없는 CQ는 검토나 승인으로 넘길 수 없습니다."])
            if to == "approved":
                if not report["ok"]:
                    raise InvalidCq(["온톨로지 검사를 통과하지 못한 CQ는 승인할 수 없습니다."])
                runs = current.get("runs") or []
                if runs and runs[0]["status"] in ("fail", "error"):
                    raise InvalidCq(["마지막 검증이 실패한 CQ는 승인할 수 없습니다."])
        updated = {**current, "status": to, "updated_at": _now()}
        updated["comments"] = _with_comment(current, actor, note, kind="status", to=to)
        if to == "approved":
            updated["approved_by"] = actor
        return updated

    return _public(_store().mutate(KIND, cq_id, apply))


# ──────────────────────────────────── verify ────────────────────────────────


def _sample(rows: list) -> list:
    kept: list = []
    used = 0
    for row in rows[:SAMPLE_ROWS]:
        size = len(json.dumps(row, ensure_ascii=False, default=str).encode("utf-8"))
        if used + size > SAMPLE_MAX_BYTES:
            break
        kept.append(row)
        used += size
    return kept


def _judge(expectation: Doc, rows: list, count: int, truncated: bool) -> tuple[str, str]:
    """`(status, detail)` for a result of `count` rows.

    `rows` holds fewer than `count` when the result was cut at the gateway's size
    cap. Row counts are judged on `count`; a text search that misses on a cut
    result proves nothing and is `skipped`, not a fail.
    """
    kind = expectation.get("kind", "min_rows")
    value = int(expectation.get("value", 1))
    if kind == "max_rows":
        return ("pass" if count <= value else "fail"), f"{count}행 (기대: {value}행 이하)"
    if kind == "contains":
        text = str(expectation.get("text", ""))
        needle = text.lower()
        hit = any(
            needle in str(v).lower() for row in rows if isinstance(row, dict) for v in row.values()
        )
        if not hit and truncated:
            return (
                "skipped",
                f"결과가 잘려 {count}행 중 {len(rows)}행만 확인했습니다. "
                "반환 열을 줄여 다시 검증하세요.",
            )
        return ("pass" if hit else "fail"), f"{count}행, '{text}' {'포함' if hit else '없음'}"
    return ("pass" if count >= value else "fail"), f"{count}행 (기대: {value}행 이상)"


def _verify(doc: Doc) -> Doc:
    """One verification run of a CQ, not yet stored.

    `status`: pass · fail · skipped (nothing could be concluded) · error.
    `stage` says where a fail came from: `ontology` (the query names something the
    registry lacks) or `data` (the graph answered and the result missed the expectation).
    """
    report = cypher_guard.analyze(doc.get("cypher", ""))
    if report["empty"]:
        return {"status": "skipped", "detail": "검증 질의가 없습니다."}
    if not report["read_only"]:
        return {"status": "error", "detail": f"쓰기 구문 {report['blocked_clause']}"}
    if not report["ok"]:
        missing = (
            report["unknown_labels"]
            + report["unknown_rels"]
            + report["bad_patterns"]
            + report["unknown_rel_props"]
        )
        return {
            "status": "fail",
            "stage": "ontology",
            "detail": "온톨로지에 없는 이름: " + ", ".join(missing),
        }
    try:
        result = cypher_guard.run_readonly(doc["cypher"], doc.get("params") or {})
    except cypher_guard.GraphUnavailable:
        return {
            "status": "skipped",
            "stage": "data",
            "detail": "그래프에 연결할 수 없어 데이터 검증을 건너뛰었습니다. 온톨로지 검사는 통과했습니다.",
        }
    except (cypher_guard.QueryError, cypher_guard.ReadOnlyViolation) as e:
        return {"status": "error", "stage": "data", "detail": str(e)[:300]}
    rows = result["results"]
    truncated = bool(result.get("truncated"))
    # What the graph returned, not what survived the size cap.
    count = int(result.get("rows_returned_by_db", result["row_count"]))
    status, detail = _judge(doc.get("expectation") or {}, rows, count, truncated)
    return {
        "status": status,
        "stage": "data",
        "detail": detail,
        "row_count": count,
        "latency_ms": result["latency_ms"],
        "sample": _sample(rows),
    }


def run_cq(cq_id: str, actor: str) -> Doc:
    """Verify one CQ and keep the run in its history (newest first)."""
    doc = _store().get(KIND, cq_id)
    if doc is None:
        raise NotFound(cq_id)
    run = {"at": _now(), "by": actor, **_verify(doc)}

    def apply(current: Doc) -> Doc:
        return {**current, "runs": [run, *(current.get("runs") or [])][:RUNS_KEPT]}

    return _public(_store().mutate(KIND, cq_id, apply))


def run_all(actor: str) -> Doc:
    """Verify every CQ that is not retired — the regression run after an ontology change."""
    ids = [d["id"] for d in _store().list(KIND) if d.get("status") != "retired"]
    with ThreadPoolExecutor(max_workers=4) as pool:
        docs = list(pool.map(lambda cq_id: run_cq(cq_id, actor), ids))
    counts = {"pass": 0, "fail": 0, "skipped": 0, "error": 0}
    for d in docs:
        counts[d["last_run"]["status"]] += 1
    return {"total": len(docs), **counts, "cqs": docs}


# ─────────────────────────── CQ ↔ ontology coverage ─────────────────────────


def coverage() -> Doc:
    """Which classes and relationships the CQs exercise, which none does, and which
    concepts the CQs ask for that the ontology does not have."""
    live = [d for d in list_cqs() if d.get("status") != "retired"]
    by_label: dict[str, list[str]] = {n.label: [] for n in registry.NODES}
    by_rel: dict[str, list[str]] = {r: [] for r in registry.rel_types()}
    gaps: dict[str, list[str]] = {}
    for d in live:
        check = d["check"]
        for label in check["labels"]:
            if label in by_label:
                by_label[label].append(d["id"])
        for rel in check["rels"]:
            if rel in by_rel:
                by_rel[rel].append(d["id"])
        for name in [*d.get("gaps", []), *check["unknown_labels"], *check["unknown_rels"]]:
            gaps.setdefault(name, []).append(d["id"])

    classes = [
        {
            "label": n.label,
            "ko": n.ko,
            "group": n.group,
            "entry": n.entry,
            "cqs": by_label[n.label],
        }
        for n in registry.NODES
    ]
    relations = []
    for rel in registry.rel_types():
        dom, rng = registry.endpoints(rel)
        relations.append({"rel": rel, "src": dom, "dst": rng, "cqs": by_rel[rel]})
    return {
        "cq_count": len(live),
        "classes": classes,
        "relations": relations,
        "gaps": [{"name": k, "cqs": sorted(set(v))} for k, v in sorted(gaps.items())],
        "classes_covered": sum(1 for c in classes if c["cqs"]),
        "classes_total": len(classes),
        "relations_covered": sum(1 for r in relations if r["cqs"]),
        "relations_total": len(relations),
    }
