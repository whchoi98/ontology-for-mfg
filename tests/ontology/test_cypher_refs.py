"""`ontology/cypher_refs.py` — the static reader that links a saved query to the
ontology (competency questions, metrics) and backs the graph contract test."""

from __future__ import annotations

from ontology import cypher_refs as cr


def test_parse_reads_labels_relationships_direction_and_properties():
    refs = cr.parse(
        "MATCH (c:Component {id: $id})-[s:SUPPLIED_BY]->(sup:Supplier) "
        "RETURN sup.name, s.leadtime"
    )
    assert refs.labels == {"Component", "Supplier"}
    assert refs.rels == {"SUPPLIED_BY"}
    assert refs.triples == {("Component", "SUPPLIED_BY", "Supplier")}
    assert {("Component", "id"), ("Supplier", "name")} <= refs.node_props
    assert ("SUPPLIED_BY", "leadtime") in refs.rel_props


def test_a_reverse_arrow_is_read_in_its_real_direction():
    refs = cr.parse("MATCH (sup:Supplier)<-[:SUPPLIED_BY]-(c:Component) RETURN c.id")
    assert refs.triples == {("Component", "SUPPLIED_BY", "Supplier")}


def test_an_undirected_pattern_claims_no_direction():
    refs = cr.parse("MATCH (sup:Supplier)-[:SUPPLIED_BY]-(c:Component) RETURN c.id")
    assert refs.triples == set()
    assert cr.check(refs).ok


def test_check_names_what_the_registry_does_not_declare():
    found = cr.check(cr.parse("MATCH (w:Warehouse)-[:STORES]->(c:Component) RETURN c.id"))
    assert found.unknown_labels == ["Warehouse"]
    assert found.unknown_rels == ["STORES"]
    assert not found.ok

    wrong_way = cr.check(cr.parse("MATCH (s:Supplier)-[:SUPPLIED_BY]->(c:Component) RETURN c.id"))
    assert wrong_way.bad_patterns == ["(Supplier)-[:SUPPLIED_BY]->(Component)"]

    prop = cr.check(cr.parse("MATCH (c:Component)-[s:SUPPLIED_BY]->(:Supplier) RETURN s.colour"))
    assert prop.unknown_rel_props == ["SUPPLIED_BY.colour"]


def test_params_come_in_order_of_first_use_and_skip_string_literals():
    text = "MATCH (c:Component {id: $b}) WHERE c.name <> '$not' AND c.x = $a AND c.y = $b RETURN c"
    assert cr.params(text) == ["b", "a"]


def test_every_declared_relationship_is_a_declared_triple():
    from ontology import registry as reg

    assert {t[1] for t in cr.declared_triples()} == set(reg.rel_types())
