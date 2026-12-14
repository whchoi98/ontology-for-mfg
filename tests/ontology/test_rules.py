"""`ontology/rules.py` — the rules that SHACL would express, declared once and
rendered as openCypher, SPARQL and SHACL."""

from __future__ import annotations

import pytest
import rdflib
from rdflib.plugins.sparql import prepareQuery

from data.load_graph import build_graph, generated_records
from ontology import build_shacl
from ontology import registry as reg
from ontology import rules as rl

SH = rdflib.Namespace("http://www.w3.org/ns/shacl#")
MFG = rdflib.Namespace(reg.NAMESPACE)


@pytest.fixture(scope="module")
def graph():
    built = build_graph(records=generated_records())
    # The rule tests below mean nothing on an empty graph.
    assert sum(built.node_counts().values()) == 10_844
    assert sum(built.edge_counts().values()) == 31_119
    return built


def test_there_is_one_range_rule_per_relationship_and_ids_are_unique():
    all_rules = rl.rules()
    ids = [r.id for r in all_rules]
    assert len(ids) == len(set(ids)) == 48
    assert [r.id for r in all_rules if r.kind == "range"] == [
        f"RANGE-{rel}" for rel in reg.rel_types()
    ]
    assert len([r for r in all_rules if r.kind == "cardinality"]) == len(rl.CARDINALITIES) == 19
    assert {r.id for r in all_rules if r.kind == "custom"} == {
        "BIZ-CRITICAL-INCIDENT-8D",
        "BIZ-ROHS-DECLARED",
    }
    assert rl.rule("RANGE-SUPPLIED_BY").rels == ("SUPPLIED_BY",)
    with pytest.raises(KeyError):
        rl.rule("NOPE")


def test_every_rule_names_only_what_the_registry_declares():
    labels, rels = set(reg.labels()), set(reg.rel_types())
    for r in rl.rules():
        assert set(r.labels) <= labels, r.id
        assert set(r.rels) <= rels, r.id
    for c in rl.CARDINALITIES:
        dom, rng = reg.endpoints(c.rel)
        assert c.label in (dom if c.direction == "out" else rng), c


def test_rule_cypher_is_a_read_that_returns_at_most_the_violation_cap():
    from api.services import cypher_guard

    for r in rl.rules():
        assert cypher_guard.blocked_clause(r.cypher) is None, r.id
        assert r.cypher.rstrip().endswith(f"LIMIT {rl.VIOLATION_LIMIT + 1}"), r.id


def test_every_sparql_rendering_parses():
    rendered = [r for r in rl.rules() if r.sparql]
    assert len(rendered) == 46  # range + cardinality; the custom rules are Cypher only
    for r in rendered:
        prepareQuery(r.sparql)


def test_the_generated_dataset_meets_every_rule_declared_as_a_violation(graph):
    for r in rl.rules():
        rows = rl.violations(r, graph)
        if r.kind == "custom":
            assert rows is None
        elif r.severity == "violation":
            assert rows == [], f"{r.id}: {rows[:3]}"


def test_the_single_source_warning_finds_the_components_with_one_supplier(graph):
    rows = rl.violations(rl.rule("CARD-Component-SUPPLIED_BY-out-MIN2"), graph)
    assert len(rows) == 1014 and all(row["found"] == 1 for row in rows)


def test_a_broken_graph_is_caught_by_the_in_memory_evaluation(graph):
    import copy

    broken = copy.deepcopy(graph)
    # A Plant supplied by a Supplier: SUPPLIED_BY does not allow that pair.
    plant, supplier = broken.nodes["Plant"][0]["id"], broken.nodes["Supplier"][0]["id"]
    broken.edges[("SUPPLIED_BY", "Plant", "Supplier")] = [{"src": plant, "dst": supplier}]
    assert rl.violations(rl.rule("RANGE-SUPPLIED_BY"), broken) == [
        {"source": plant, "target": supplier}
    ]
    # A product that lost its manufacturer.
    key = next(k for k in broken.edges if k[0] == "MANUFACTURED_BY")
    lost = broken.edges[key].pop()["src"]
    rows = rl.violations(rl.rule("CARD-Product-MANUFACTURED_BY-out-MIN1"), broken)
    assert {"id": lost, "found": 0} in rows


# ─── SHACL ─────────────────────────────────────────────────────────────────


def test_shapes_ttl_is_up_to_date_with_the_rules():
    assert (
        build_shacl.SHAPES_PATH.read_text(encoding="utf-8") == build_shacl.render_shacl()
    ), "ontology/shapes.ttl is stale — run `python -m ontology.build_shacl`"


def test_shapes_parse_and_target_registry_classes():
    g = rdflib.Graph().parse(data=build_shacl.render_shacl(), format="turtle")
    shapes = set(g.subjects(rdflib.RDF.type, SH.NodeShape))
    assert len(shapes) == 46
    classes = {MFG[label] for label in reg.labels()}
    for target in g.objects(None, SH.targetClass):
        assert target in classes
    for target in g.objects(None, SH.targetSubjectsOf):
        assert str(target).startswith(reg.NAMESPACE)


# ─── SPARQL on a small RDF graph ───────────────────────────────────────────


def _rdf(triples: list[tuple[str, str, str]], types: dict[str, str]) -> rdflib.Graph:
    g = rdflib.Graph()
    for node, label in types.items():
        g.add((MFG[node], rdflib.RDF.type, MFG[label]))
    for s, p, o in triples:
        g.add((MFG[s], MFG[p], MFG[o]))
    return g


def _ttl(rel: str) -> str:
    return next(e.ttl for e in reg.EDGES if e.rel == rel)


def test_the_range_sparql_finds_an_edge_between_the_wrong_classes():
    rule = rl.rule("RANGE-SUPPLIED_BY")
    prop = _ttl("SUPPLIED_BY")
    types = {"c1": "Component", "s1": "Supplier", "p1": "Plant"}
    clean = _rdf([("c1", prop, "s1")], types)
    assert list(clean.query(rule.sparql)) == []
    broken = _rdf([("c1", prop, "s1"), ("p1", prop, "s1")], types)
    rows = list(broken.query(rule.sparql))
    assert len(rows) == 1 and MFG["p1"] in rows[0]


def test_the_cardinality_sparql_finds_nodes_with_too_few_and_too_many_edges():
    rule = rl.rule("CARD-Product-MANUFACTURED_BY-out-MIN1")
    prop = _ttl("MANUFACTURED_BY")
    types = {"ok": "Product", "none": "Product", "two": "Product", "m1": "Manufacturer",
             "m2": "Manufacturer"}  # fmt: skip
    g = _rdf([("ok", prop, "m1"), ("two", prop, "m1"), ("two", prop, "m2")], types)
    found = {row[0] for row in g.query(rule.sparql)}
    assert found == {MFG["none"], MFG["two"]}
