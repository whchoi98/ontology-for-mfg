"""Rules the graph has to satisfy — declared once, rendered for each place a rule
can run.

A rule is a statement about the ontology ("a trade lane connects exactly two
regions"), not about one store. Where it runs depends on where the data is:

* `cypher`  — the property graph in Neptune. This is what the API executes
              (`api/services/rule_check.py`): a query that returns the violating
              rows, so no rows means the rule holds.
* `sparql`  — the same check for an RDF endpoint, including a *virtual* one
              (Ontop over relational tables), where the engine rewrites it to SQL.
              Only `MINUS`, `OPTIONAL` and `GROUP BY … HAVING` are used, so it does
              not depend on SHACL support or on `EXISTS`.
* `shacl`   — a shape for stores that can validate SHACL (`ontology/shapes.ttl`,
              rendered by `ontology/build_shacl.py`).

Three kinds:

* range        every `(a)-[:REL]->(b)` joins classes the registry declares for REL —
               generated, one per relationship type
* cardinality  how many REL edges a node of a class has (`CARDINALITIES` below)
* custom       anything else, hand-written Cypher (no SPARQL / SHACL rendering)

`violations()` evaluates the first two kinds on an in-memory graph
(`data.load_graph.GraphBatches`): the tests hold every rule against the generated
dataset, and the API falls back to it when Neptune cannot be asked.
"""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from typing import Any, Literal

from ontology import registry as reg

PREFIX = f"PREFIX mfg: <{reg.NAMESPACE}>"
SHAPES_NAMESPACE = "https://amzn.tech/mfg/shapes#"
# A check returns at most this many violating rows; one more is fetched to know
# whether there are more.
VIOLATION_LIMIT = 50

Severity = Literal["violation", "warning"]
Kind = Literal["range", "cardinality", "custom"]


@dataclass(frozen=True)
class Cardinality:
    """Every `label` node has between `min` and `max` `rel` edges, leaving it
    (`out`) or arriving at it (`in`)."""

    label: str
    rel: str
    direction: Literal["out", "in"]
    title: str
    min: int = 1
    max: int | None = None
    severity: Severity = "violation"


@dataclass(frozen=True)
class Rule:
    id: str
    kind: Kind
    title: str
    severity: Severity
    labels: tuple[str, ...]
    rels: tuple[str, ...]
    cypher: str
    sparql: str | None = None
    shacl: str | None = None
    cardinality: Cardinality | None = None


# Each line was checked against the generated dataset (tests/ontology/test_rules.py):
# a `violation` rule holds there with no exception; a `warning` rule is one the
# business would like to hold and the data does not fully meet.
CARDINALITIES: tuple[Cardinality, ...] = (
    Cardinality("Product", "MANUFACTURED_BY", "out", "완제품의 제조사는 정확히 하나", max=1),
    Cardinality("Module", "HAS_MODULE", "in", "모듈은 완제품 하나 이상에 속함"),
    Cardinality("Component", "CONSISTS_OF", "in", "부품은 모듈 하나 이상에 쓰임"),
    Cardinality("Component", "SUPPLIED_BY", "out", "부품의 협력사는 하나 이상"),
    Cardinality(
        "Component",
        "SUPPLIED_BY",
        "out",
        "부품의 협력사는 둘 이상 (단일 공급원 위험)",
        min=2,
        severity="warning",
    ),
    Cardinality("Plant", "LOCATED_IN", "out", "공장의 지역은 정확히 하나", max=1),
    Cardinality("Supplier", "LOCATED_IN", "out", "1차 협력사의 지역은 정확히 하나", max=1),
    Cardinality("SubSupplier", "LOCATED_IN", "out", "2차 협력사의 지역은 정확히 하나", max=1),
    Cardinality("CustomerAccount", "LOCATED_IN", "out", "OEM 고객의 지역은 정확히 하나", max=1),
    Cardinality(
        "SubSupplier", "SUB_SUPPLIES", "in", "2차 협력사의 상위 1차 협력사는 정확히 하나", max=1
    ),
    Cardinality(
        "TradeLane", "CONNECTS", "out", "운송 lane은 출발지와 도착지 두 지역을 이음", min=2, max=2
    ),
    Cardinality("Certification", "FOR_STANDARD", "out", "인증의 대상 표준은 정확히 하나", max=1),
    Cardinality(
        "Certification", "CERTIFIED_BY", "in", "인증은 공장 또는 부품 하나에 부여됨", max=1
    ),
    Cardinality(
        "QualityIncident", "ABOUT", "out", "품질 인시던트의 대상 부품은 정확히 하나", max=1
    ),
    Cardinality(
        "QualityIncident", "AT_PLANT", "out", "품질 인시던트의 발생 공장은 정확히 하나", max=1
    ),
    Cardinality(
        "EightDReport", "ADDRESSES", "out", "8D 리포트의 대상 인시던트는 정확히 하나", max=1
    ),
    Cardinality("Telemetry", "FROM", "out", "센서가 설치된 공장은 정확히 하나", max=1),
    Cardinality("ESGIndicator", "MEASURED_AT", "out", "ESG 지표의 측정 공장은 정확히 하나", max=1),
    Cardinality("CarbonScope", "EMITS", "in", "탄소 Scope 집계의 공장은 정확히 하나", max=1),
)


def _names(labels: list[str]) -> str:
    return ", ".join(reg.node_spec(lbl).ko for lbl in labels)


def _bound(c: Cardinality, found: str, or_word: str) -> str:
    """`found < min OR found > max`, with the store's spelling of OR."""
    low = f"{found} < {c.min}"
    return low if c.max is None else f"{low} {or_word} {found} > {c.max}"


# ─────────────────────────────────── range ──────────────────────────────────


def _pairs(rel: str) -> list[tuple[str, str]]:
    return sorted({(e.src, e.dst) for e in reg.rules_for(rel)})


def _range_rule(rel: str) -> Rule:
    pairs = _pairs(rel)
    dom, rng = reg.endpoints(rel)
    prop = reg.ttl_property(rel)
    allowed = " OR ".join(f"('{s}' IN labels(a) AND '{d}' IN labels(b))" for s, d in pairs)
    cypher = (
        f"MATCH (a)-[:{rel}]->(b)\n"
        f"WHERE NOT ({allowed})\n"
        "RETURN a.id AS source, b.id AS target\n"
        f"LIMIT {VIOLATION_LIMIT + 1}"
    )
    minus = "\n".join(
        f"  MINUS {{ ?source mfg:{prop} ?target . ?source a mfg:{s} . ?target a mfg:{d} }}"
        for s, d in pairs
    )
    sparql = (
        f"{PREFIX}\n"
        "SELECT ?source ?target WHERE {\n"
        f"  ?source mfg:{prop} ?target .\n"
        f"{minus}\n"
        "}\n"
        f"LIMIT {VIOLATION_LIMIT + 1}"
    )

    def one_of(labels: list[str]) -> str:
        if len(labels) == 1:
            return f"sh:class mfg:{labels[0]}"
        members = " ".join(f"[ sh:class mfg:{lbl} ]" for lbl in labels)
        return f"sh:or ( {members} )"

    shacl = (
        f"mfgsh:Range-{prop} a sh:NodeShape ;\n"
        f"    sh:targetSubjectsOf mfg:{prop} ;\n"
        f'    sh:message "{rel}: 출발 {_names(dom)}, 도착 {_names(rng)}"@ko ;\n'
        f"    {one_of(dom)} ;\n"
        f"    sh:property [ sh:path mfg:{prop} ; {one_of(rng)} ] ."
    )
    return Rule(
        id=f"RANGE-{rel}",
        kind="range",
        title=f"{rel} 관계의 출발은 {_names(dom)}, 도착은 {_names(rng)}",
        severity="violation",
        labels=tuple(dict.fromkeys([*dom, *rng])),
        rels=(rel,),
        cypher=cypher,
        sparql=sparql,
        shacl=shacl,
    )


# ──────────────────────────────── cardinality ───────────────────────────────


def _cardinality_rule(c: Cardinality) -> Rule:
    prop = reg.ttl_property(c.rel)
    arrow = f"(n)-[r:{c.rel}]->(m)" if c.direction == "out" else f"(n)<-[r:{c.rel}]-(m)"
    cypher = (
        f"MATCH (n:{c.label})\n"
        f"OPTIONAL MATCH {arrow}\n"
        "WITH n, count(r) AS found\n"
        f"WHERE {_bound(c, 'found', 'OR')}\n"
        "RETURN n.id AS id, found\n"
        f"LIMIT {VIOLATION_LIMIT + 1}"
    )
    triple = f"?node mfg:{prop} ?other" if c.direction == "out" else f"?other mfg:{prop} ?node"
    sparql = (
        f"{PREFIX}\n"
        "SELECT ?node (COUNT(?other) AS ?found) WHERE {\n"
        f"  ?node a mfg:{c.label} .\n"
        f"  OPTIONAL {{ {triple} }}\n"
        "}\n"
        "GROUP BY ?node\n"
        f"HAVING ({_bound(c, 'COUNT(?other)', '||')})\n"
        f"LIMIT {VIOLATION_LIMIT + 1}"
    )
    path = f"mfg:{prop}" if c.direction == "out" else f"[ sh:inversePath mfg:{prop} ]"
    counts = f"sh:minCount {c.min}" + (f" ; sh:maxCount {c.max}" if c.max is not None else "")
    severity = "sh:Violation" if c.severity == "violation" else "sh:Warning"
    shape_id = f"Card-{c.label}-{prop}-{c.direction}-min{c.min}"
    shacl = (
        f"mfgsh:{shape_id} a sh:NodeShape ;\n"
        f"    sh:targetClass mfg:{c.label} ;\n"
        f"    sh:severity {severity} ;\n"
        f'    sh:message "{c.title}"@ko ;\n'
        f"    sh:property [ sh:path {path} ; {counts} ] ."
    )
    return Rule(
        id=f"CARD-{c.label}-{c.rel}-{c.direction}-MIN{c.min}",
        kind="cardinality",
        title=c.title,
        severity=c.severity,
        labels=(c.label,),
        rels=(c.rel,),
        cypher=cypher,
        sparql=sparql,
        shacl=shacl,
        cardinality=c,
    )


# ─────────────────────────────────── custom ─────────────────────────────────

_CUSTOM: tuple[Rule, ...] = (
    Rule(
        id="BIZ-CRITICAL-INCIDENT-8D",
        kind="custom",
        title="CRITICAL 품질 인시던트에는 8D 리포트가 있어야 함",
        severity="warning",
        labels=("QualityIncident", "EightDReport"),
        rels=("ADDRESSES",),
        cypher=(
            "MATCH (i:QualityIncident)\n"
            "WHERE i.severity = 'CRITICAL'\n"
            "OPTIONAL MATCH (d:EightDReport)-[:ADDRESSES]->(i)\n"
            "WITH i, count(d) AS found\n"
            "WHERE found < 1\n"
            "RETURN i.id AS id, i.title AS title\n"
            f"LIMIT {VIOLATION_LIMIT + 1}"
        ),
    ),
    Rule(
        id="BIZ-ROHS-DECLARED",
        kind="custom",
        title="RoHS 제한 물질을 선언한 부품이 없어야 함",
        severity="warning",
        labels=("Component", "Substance", "Regulation"),
        rels=("CONTAINS_SUBSTANCE", "REGULATED_BY"),
        cypher=(
            "MATCH (c:Component)-[:CONTAINS_SUBSTANCE]->(s:Substance)"
            "-[:REGULATED_BY]->(r:Regulation {id: 'RoHS'})\n"
            "RETURN c.id AS id, s.id AS substance\n"
            f"LIMIT {VIOLATION_LIMIT + 1}"
        ),
    ),
)


def rules() -> list[Rule]:
    """Every rule: one range rule per relationship type, the declared
    cardinalities, then the hand-written ones."""
    return [
        *(_range_rule(rel) for rel in reg.rel_types()),
        *(_cardinality_rule(c) for c in CARDINALITIES),
        *_CUSTOM,
    ]


def rule(rule_id: str) -> Rule:
    for r in rules():
        if r.id == rule_id:
            return r
    raise KeyError(rule_id)


# ────────────────────────── evaluation on an in-memory graph ─────────────────


def violations(r: Rule, graph: Any) -> list[dict[str, Any]] | None:
    """Violating rows of a range / cardinality rule on a `GraphBatches`, in the
    shape the rule's Cypher returns. None for a custom rule (no evaluator)."""
    if r.kind == "range":
        rel = r.rels[0]
        allowed = set(_pairs(rel))
        return [
            {"source": row["src"], "target": row["dst"]}
            for (edge_rel, src, dst), rows in graph.edges.items()
            if edge_rel == rel and (src, dst) not in allowed
            for row in rows
        ]
    if r.kind == "cardinality" and r.cardinality is not None:
        c = r.cardinality
        found: Counter = Counter()
        for (edge_rel, src, dst), rows in graph.edges.items():
            if edge_rel != c.rel:
                continue
            if c.direction == "out" and src == c.label:
                found.update(row["src"] for row in rows)
            if c.direction == "in" and dst == c.label:
                found.update(row["dst"] for row in rows)
        out = []
        for node in graph.nodes.get(c.label, []):
            n = found.get(node["id"], 0)
            if n < c.min or (c.max is not None and n > c.max):
                out.append({"id": node["id"], "found": n})
        return out
    return None
