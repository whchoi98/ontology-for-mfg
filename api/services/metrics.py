"""Metric store — named, parameterised, read-only queries with an agreed meaning.

A metric is a definition, not a stored value: `{id, name, unit, params, cypher}`.
Running it asks the graph at that moment, so there is nothing to keep in sync
and no second database of numbers. What the store adds over the model writing
Cypher on the fly is that the formula is fixed: "협력사 납기 준수율" is computed the
same way every time, by whoever asks.

A definition is only stored if it is a read (`cypher_guard.blocked_clause`), names
nothing the registry does not declare, and declares exactly the `$params` it uses.

The chat agent reaches the store through two tools (`metric_search`, `metric_run`):
it looks here first and falls back to exploring the graph with `neptune_query`
when no metric fits (ADR-014).
"""

from __future__ import annotations

import re
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from api.services import cypher_guard
from api.services.store import AlreadyExists, Doc, Forbidden, NotFound, get_store
from ontology import registry

KIND = "metric"
SEED_VERSION = 1
PARAM_VALUE_MAX = 200

ParamType = Literal["string", "integer", "number"]
Scalar = str | int | float


class MetricParam(BaseModel):
    name: str = Field(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,39}$")
    type: ParamType = "string"
    required: bool = True
    default: Scalar | None = None
    description: str = Field("", max_length=200)
    example: Scalar | None = None


class MetricInput(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    description: str = Field("", max_length=500)
    unit: str = Field("", max_length=40)
    cypher: str = Field(min_length=1, max_length=4000)
    params: list[MetricParam] = Field(default_factory=list, max_length=8)
    keywords: list[str] = Field(default_factory=list, max_length=12)


class MetricCreate(MetricInput):
    id: str = Field(pattern=r"^[a-z][a-z0-9_]{2,47}$")


class MetricUpdate(MetricInput):
    # The version the edit started from; a mismatch means someone else saved first.
    version: int = Field(ge=1)


class InvalidDefinition(ValueError):
    def __init__(self, problems: list[str]):
        super().__init__("; ".join(problems))
        self.problems = problems


class VersionConflict(RuntimeError):
    def __init__(self, current: int):
        super().__init__(f"version is now {current}")
        self.current = current


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# ─────────────────────────────── built-in metrics ───────────────────────────
# The Cypher below is ordinary API Cypher: tests/integration/test_graph_contract.py
# finds these literals and checks every label, relationship, direction and property
# against what the loader writes.

_SEEDS: list[dict[str, Any]] = [
    {
        "id": "supplier_delivery",
        "name": "협력사 납기 준수율과 평균 리드타임",
        "description": "1차 협력사 한 곳이 공급하는 부품 수, 납기 준수율(OTD) 평균, 리드타임 평균.",
        "unit": "비율, 일",
        "cypher": (
            "MATCH (c:Component)-[s:SUPPLIED_BY]->(sup:Supplier {id: $supplier_id})\n"
            "RETURN sup.id AS supplier_id, sup.name AS supplier, count(c) AS components,\n"
            "       avg(s.otd) AS otd_avg, avg(s.leadtime) AS leadtime_days_avg"
        ),
        "params": [
            {
                "name": "supplier_id",
                "description": "1차 협력사 id",
                "example": "AMZN-SUP1-050",
            }
        ],
        "keywords": ["OTD", "납기", "리드타임", "협력사"],
    },
    {
        "id": "component_price_spread",
        "name": "부품 단가 범위",
        "description": "부품 하나에 견적을 낸 협력사 수와 단가의 최저, 최고, 평균.",
        "unit": "USD",
        "cypher": (
            "MATCH (c:Component {id: $component_id})-[s:SUPPLIED_BY]->(sup:Supplier)\n"
            "RETURN c.id AS component_id, count(sup) AS suppliers,\n"
            "       min(s.unit_price_usd) AS price_min_usd, max(s.unit_price_usd) AS price_max_usd,\n"
            "       avg(s.unit_price_usd) AS price_avg_usd"
        ),
        "params": [
            {"name": "component_id", "description": "부품 id", "example": "AMZN-CMP-DIS-00001"}
        ],
        "keywords": ["단가", "가격", "견적", "부품"],
    },
    {
        "id": "single_source_by_category",
        "name": "단일 공급원 부품 수",
        "description": "협력사가 한 곳뿐인 부품을 부품 분류별로 센 값. 공급 중단 위험의 크기.",
        "unit": "개",
        "cypher": (
            "MATCH (c:Component)-[:SUPPLIED_BY]->(sup:Supplier)\n"
            "WITH c, count(sup) AS suppliers\n"
            "WHERE suppliers = 1\n"
            "RETURN c.category AS category, count(c) AS single_source_components\n"
            "ORDER BY single_source_components DESC"
        ),
        "params": [],
        "keywords": ["단일 공급원", "single source", "공급 위험", "이원화"],
    },
    {
        "id": "incidents_by_severity",
        "name": "공장 품질 인시던트 수",
        "description": "공장 한 곳에서 발생한 품질 인시던트를 심각도별로 센 값.",
        "unit": "건",
        "cypher": (
            "MATCH (i:QualityIncident)-[:AT_PLANT]->(p:Plant {id: $plant_id})\n"
            "RETURN p.id AS plant_id, i.severity AS severity, count(i) AS incidents\n"
            "ORDER BY incidents DESC"
        ),
        "params": [{"name": "plant_id", "description": "공장 id", "example": "AMZN-PLANT-001"}],
        "keywords": ["인시던트", "불량", "품질", "심각도"],
    },
    {
        "id": "supplier_region_mix",
        "name": "지역별 1차 협력사 수",
        "description": "1차 협력사가 어느 지역에 몇 곳 있는지. 지역 편중을 볼 때 쓴다.",
        "unit": "곳",
        "cypher": (
            "MATCH (s:Supplier)-[:LOCATED_IN]->(r:Region)\n"
            "RETURN r.id AS region, count(s) AS suppliers\n"
            "ORDER BY suppliers DESC"
        ),
        "params": [],
        "keywords": ["지역", "편중", "협력사 분포", "국가"],
    },
    {
        "id": "restricted_substance_components",
        "name": "규제 물질 포함 부품 수",
        "description": "규제 하나가 지정한 물질을 선언한 부품 수와 해당 물질 수.",
        "unit": "개",
        "cypher": (
            "MATCH (c:Component)-[:CONTAINS_SUBSTANCE]->(sub:Substance)"
            "-[:REGULATED_BY]->(reg:Regulation {id: $regulation_id})\n"
            "RETURN reg.id AS regulation, count(DISTINCT c) AS components,\n"
            "       count(DISTINCT sub) AS substances"
        ),
        "params": [
            {
                "name": "regulation_id",
                "description": "규제 id (RoHS, REACH-SVHC)",
                "example": "RoHS",
            }
        ],
        "keywords": ["RoHS", "REACH", "SVHC", "규제 물질", "유해 물질"],
    },
    {
        "id": "plant_carbon_by_scope",
        "name": "공장 탄소 배출량",
        "description": "공장 한 곳의 Scope 1, 2, 3 배출량 합계.",
        "unit": "tCO2e",
        "cypher": (
            "MATCH (p:Plant {id: $plant_id})-[:EMITS]->(c:CarbonScope)\n"
            "RETURN p.id AS plant_id, c.scope AS scope, sum(c.co2e_tons) AS co2e_tons\n"
            "ORDER BY scope"
        ),
        "params": [{"name": "plant_id", "description": "공장 id", "example": "AMZN-PLANT-001"}],
        "keywords": ["탄소", "배출", "Scope", "ESG", "CO2"],
    },
    {
        "id": "lane_transit_by_origin",
        "name": "출발 지역별 평균 운송 일수",
        "description": "운송 lane을 출발 지역으로 묶은 lane 수와 평균 운송 일수.",
        "unit": "일",
        "cypher": (
            "MATCH (l:TradeLane)-[:CONNECTS {end: 'origin'}]->(r:Region)\n"
            "RETURN r.id AS origin, count(l) AS lanes, avg(l.transit_days) AS transit_days_avg\n"
            "ORDER BY transit_days_avg DESC"
        ),
        "params": [],
        "keywords": ["운송", "lane", "리드타임", "물류"],
    },
]


def seeds() -> list[tuple[str, Doc]]:
    out: list[tuple[str, Doc]] = []
    for raw in _SEEDS:
        params = [MetricParam(**p).model_dump() for p in raw["params"]]
        out.append(
            (
                raw["id"],
                {
                    **raw,
                    "params": params,
                    "version": 1,
                    "owner": "system",
                    "builtin": True,
                    "created_at": "2026-12-14T00:00:00Z",
                    "updated_at": "2026-12-14T00:00:00Z",
                },
            )
        )
    return out


def _store():
    store = get_store()
    store.seed(KIND, seeds(), SEED_VERSION)
    return store


# ────────────────────────────────── validation ──────────────────────────────


def problems(definition: MetricInput) -> list[str]:
    """Why this definition cannot be stored (empty == it can)."""
    out: list[str] = []
    report = cypher_guard.analyze(definition.cypher)
    if not report["read_only"]:
        out.append(f"쓰기 구문 {report['blocked_clause']}은 저장할 수 없습니다 (읽기 전용).")
    for label in report["unknown_labels"]:
        out.append(f"온톨로지에 없는 클래스입니다: {label}")
    for rel in report["unknown_rels"]:
        out.append(f"온톨로지에 없는 관계입니다: {rel}")
    for pattern in report["bad_patterns"]:
        out.append(f"온톨로지와 방향이 다른 패턴입니다: {pattern}")
    for prop in report["unknown_rel_props"]:
        out.append(f"관계에 없는 속성입니다: {prop}")
    if not report["labels"]:
        out.append("클래스를 하나 이상 지정해야 합니다 (예: MATCH (c:Component)).")

    declared = [p.name for p in definition.params]
    used = report["params"]
    if len(set(declared)) != len(declared):
        out.append("매개변수 이름이 중복됩니다.")
    for name in used:
        if name not in declared:
            out.append(f"Cypher가 쓰는 ${name}이(가) 매개변수 목록에 없습니다.")
    for name in declared:
        if name not in used:
            out.append(f"매개변수 {name}을(를) Cypher가 쓰지 않습니다.")
    for p in definition.params:
        if p.default is not None:
            try:
                _coerce(p, p.default)
            except ValueError as e:
                out.append(f"{p.name} 기본값: {e}")
    return out


def _coerce(param: MetricParam, value: Any) -> Scalar:
    if isinstance(value, bool):
        raise ValueError("참, 거짓 값은 받을 수 없습니다")
    if param.type == "string":
        text = str(value)
        if not text or len(text) > PARAM_VALUE_MAX:
            raise ValueError(f"1자 이상 {PARAM_VALUE_MAX}자 이하여야 합니다")
        return text
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError("숫자가 아닙니다") from None
    if number != number or number in (float("inf"), float("-inf")):
        raise ValueError("숫자가 아닙니다")
    if param.type == "integer":
        if number != int(number):
            raise ValueError("정수가 아닙니다")
        return int(number)
    return number


def bind(definition: Doc, raw: dict[str, Any] | None) -> dict[str, Scalar]:
    """Values for the declared params from caller input (defaults applied, types
    coerced). Raises `InvalidDefinition` listing every problem."""
    raw = dict(raw or {})
    bound: dict[str, Scalar] = {}
    issues: list[str] = []
    for spec in definition.get("params", []):
        p = MetricParam(**spec)
        value = raw.pop(p.name, None)
        if value is None or value == "":
            value = p.default
        if value is None:
            if p.required:
                issues.append(f"{p.name} 값이 필요합니다.")
            continue
        try:
            bound[p.name] = _coerce(p, value)
        except ValueError as e:
            issues.append(f"{p.name}: {e}")
    for name in raw:
        issues.append(f"정의에 없는 매개변수입니다: {name}")
    if issues:
        raise InvalidDefinition(issues)
    return bound


# ───────────────────────────────────── CRUD ─────────────────────────────────


def _public(doc: Doc) -> Doc:
    """A stored definition plus what is derived from it at read time."""
    report = cypher_guard.analyze(doc.get("cypher", ""))
    return {**doc, "check": report}


def backend() -> str:
    return _store().backend


def list_metrics() -> list[Doc]:
    return [_public(d) for d in _store().list(KIND)]


def get_metric(metric_id: str) -> Doc:
    doc = _store().get(KIND, metric_id)
    if doc is None:
        raise NotFound(metric_id)
    return _public(doc)


def create_metric(definition: MetricCreate, actor: str) -> Doc:
    issues = problems(definition)
    if issues:
        raise InvalidDefinition(issues)
    now = _now()
    doc: Doc = {
        **definition.model_dump(),
        "version": 1,
        "owner": actor,
        "builtin": False,
        "created_at": now,
        "updated_at": now,
    }
    try:
        return _public(_store().create(KIND, definition.id, doc))
    except AlreadyExists:
        raise InvalidDefinition([f"이미 있는 id입니다: {definition.id}"]) from None


def _owned_by_someone_else(doc: Doc, actor: str) -> bool:
    """A definition a user created is theirs to change. The seeded ones are shared:
    anyone signed in may edit them (every edit is versioned and attributed) — there
    is no admin role in this API to reserve that for (ADR-014)."""
    owner = doc.get("owner")
    return not doc.get("builtin") and bool(owner) and owner != actor


def update_metric(metric_id: str, definition: MetricUpdate, actor: str) -> Doc:
    issues = problems(definition)
    if issues:
        raise InvalidDefinition(issues)

    def apply(current: Doc) -> Doc:
        if _owned_by_someone_else(current, actor):
            raise Forbidden("다른 사용자가 만든 지표는 만든 사람만 수정할 수 있습니다.")
        if int(current.get("version", 1)) != definition.version:
            raise VersionConflict(int(current.get("version", 1)))
        fields = definition.model_dump(exclude={"version"})
        return {
            **current,
            **fields,
            "version": definition.version + 1,
            "updated_at": _now(),
            "updated_by": actor,
        }

    return _public(_store().mutate(KIND, metric_id, apply))


def delete_metric(metric_id: str, actor: str) -> bool:
    """Delete a metric its owner created. A seeded metric is never deleted: the seed
    is written once, so it would be gone for every user and not come back."""
    doc = _store().get(KIND, metric_id)
    if doc is None:
        return False
    if doc.get("builtin"):
        raise Forbidden("기본 제공 지표는 삭제할 수 없습니다.")
    if _owned_by_someone_else(doc, actor):
        raise Forbidden("다른 사용자가 만든 지표는 만든 사람만 삭제할 수 있습니다.")
    return _store().delete(KIND, metric_id)


# ──────────────────────────────── search and run ────────────────────────────

_TOKEN = re.compile(r"[0-9A-Za-z가-힣_\-]{2,}")


def _class_names(labels: list[str]) -> list[str]:
    out: list[str] = []
    for label in labels:
        out.append(label)
        try:
            out.append(registry.node_spec(label).ko)
        except KeyError:
            continue
    return out


def _score(query: str, doc: Doc) -> int:
    """How well a question matches a metric. Korean has no word boundaries a regex
    can trust ("협력사의"), so a term counts when it is inside the question or a
    question token is inside the metric's text."""
    q = query.lower()
    strong = [doc["id"], doc["name"], *doc.get("keywords", [])]
    weak = [doc.get("description", ""), *_class_names(doc["check"]["labels"])]
    score = 0
    for text in strong:
        for term in _TOKEN.findall(text.lower()):
            if term in q:
                score += 3
    for text in weak:
        for term in _TOKEN.findall(text.lower()):
            if term in q:
                score += 1
    haystack = " ".join(strong + weak).lower()
    for token in set(_TOKEN.findall(q)):
        if token in haystack:
            score += 1
    return score


def _summary(doc: Doc) -> Doc:
    return {
        "id": doc["id"],
        "name": doc["name"],
        "description": doc.get("description", ""),
        "unit": doc.get("unit", ""),
        "version": doc.get("version", 1),
        "params": [
            {k: p.get(k) for k in ("name", "type", "required", "default", "description", "example")}
            for p in doc.get("params", [])
        ],
    }


def search_metrics(query: str, limit: int = 5) -> list[Doc]:
    """Metrics that fit a question, best first. An empty question lists them all."""
    docs = list_metrics()
    query = (query or "").strip()
    if not query:
        return [_summary(d) for d in docs][:20]
    scored = sorted(((_score(query, d), d) for d in docs), key=lambda sd: (-sd[0], sd[1]["id"]))
    return [{**_summary(d), "score": s} for s, d in scored if s > 0][:limit]


def run_metric(metric_id: str, raw_params: dict[str, Any] | None = None) -> Doc:
    """Run a stored metric. `status` is `ok`, `graph_unavailable` (the graph could
    not be asked — no figure is implied) or `query_error` (Neptune refused it)."""
    doc = get_metric(metric_id)
    bound = bind(doc, raw_params)
    out: Doc = {
        "metric_id": doc["id"],
        "name": doc["name"],
        "unit": doc.get("unit", ""),
        "version": doc.get("version", 1),
        "params": bound,
        "columns": [],
        "rows": [],
        "row_count": 0,
    }
    try:
        result = cypher_guard.run_readonly(doc["cypher"], bound)
    except cypher_guard.ReadOnlyViolation as e:
        return {**out, "status": "query_error", "error": str(e)}
    except cypher_guard.QueryError as e:
        return {**out, "status": "query_error", "error": str(e)}
    except cypher_guard.GraphUnavailable:
        return {
            **out,
            "status": "graph_unavailable",
            "note": "그래프에 연결할 수 없어 값을 계산하지 못했습니다.",
        }
    rows = result["results"]
    columns = list(rows[0].keys()) if rows and isinstance(rows[0], dict) else []
    return {
        **out,
        "status": "ok",
        "columns": columns,
        "rows": rows,
        "row_count": result["row_count"],
        "truncated": bool(result.get("truncated")),
        "latency_ms": result["latency_ms"],
    }
