"""GET /api/ontology/schema — the registry and the class models as one document.

The page shows three things a reader then relies on: which properties a class
has, how the loader keeps each one, and which relationship a field becomes.
Each is tied here to the declaration it comes from, and the storage claim to
what `data.load_graph.node_properties` really writes for the generated records.
"""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

import data.schemas as models
from api.main import app
from api.services import ontology_schema
from data.load_graph import generated_records, node_properties
from ontology import registry as reg


# Function-scoped: the auth bypass in conftest.py is patched in per test.
@pytest.fixture
def body() -> dict[str, Any]:
    r = TestClient(app).get("/api/ontology/schema")
    assert r.status_code == 200
    return r.json()


@pytest.fixture
def classes(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {c["label"]: c for c in body["classes"]}


def _field(classes: dict[str, dict[str, Any]], label: str, name: str) -> dict[str, Any]:
    return next(f for f in classes[label]["fields"] if f["name"] == name)


def test_every_registry_class_has_a_record_model_with_its_id_field() -> None:
    """The service looks the model up by label: a class without one would be a 500."""
    for spec in reg.NODES:
        model = getattr(models, spec.label, None)
        assert model is not None, f"data/schemas.py has no model for {spec.label}"
        assert spec.id_field in model.model_fields, f"{spec.label} has no field {spec.id_field}"


def test_counts_are_the_declared_ones(body: dict[str, Any]) -> None:
    assert body["namespace"] == reg.NAMESPACE
    assert body["class_count"] == len(reg.NODES) == len(body["classes"])
    assert body["relation_type_count"] == len(reg.rel_types()) == len(body["relations"])
    assert body["relation_count"] == len({(e.src, e.rel, e.dst) for e in reg.EDGES})
    assert body["property_count"] == sum(len(c["fields"]) for c in body["classes"])


def test_classes_come_in_registry_order_with_the_fields_of_their_model(
    body: dict[str, Any],
) -> None:
    assert [c["label"] for c in body["classes"]] == reg.labels()
    for c in body["classes"]:
        spec = reg.node_spec(c["label"])
        assert [f["name"] for f in c["fields"]] == list(getattr(models, c["label"]).model_fields)
        assert (c["ko"], c["entry"], c["reference"]) == (spec.ko, spec.entry, spec.is_reference)
        assert [f["name"] for f in c["fields"] if f["identifier"]] == [spec.id_field]
        assert c["id_field"] == spec.id_field


def test_types_are_readable(classes: dict[str, dict[str, Any]]) -> None:
    assert _field(classes, "Component", "name")["type"] == "str"
    assert _field(classes, "Component", "eol_date")["type"] == "date"
    assert _field(classes, "Component", "standards")["type"] == "list[str]"
    assert _field(classes, "Component", "supply")["type"] == "list[SupplyOffer]"
    assert _field(classes, "Substance", "rohs_restricted")["type"] == "bool"

    division = _field(classes, "Product", "division")
    assert division["type"] == "str"
    assert division["values"] == ["HA", "HE", "VS", "INNOTEK", "MAGNA"]
    tier = _field(classes, "Supplier", "tier")
    assert (tier["type"], tier["values"]) == ("int", ["1", "2"])


def test_required_and_default(classes: dict[str, dict[str, Any]]) -> None:
    assert _field(classes, "Product", "name")["required"] is True
    brand = _field(classes, "Product", "brand")
    assert (brand["required"], brand["default"]) == (False, "AMZN Tech")
    assert _field(classes, "Supplier", "tier")["default"] == "1"
    assert _field(classes, "Substance", "reach_svhc")["default"] == "false"
    # "No value" is not a default: None, an empty list, an empty string.
    assert _field(classes, "Product", "sku_code")["default"] is None
    assert _field(classes, "Product", "customer_ids")["default"] is None
    assert _field(classes, "CarbonScope", "id")["default"] is None

    # No class model uses these today; one that starts to must not take the
    # endpoint down. A factory computes a value per record, so nothing is
    # shown; a default JSON cannot hold is shown as text.
    class Sample(BaseModel):
        tags: list[str] = Field(default_factory=list)
        stamp: str = Field(default_factory=lambda: "generated")
        since: date = date(2026, 1, 1)

    described = {n: ontology_schema._default(i) for n, i in Sample.model_fields.items()}
    assert described == {"tags": None, "stamp": None, "since": '"2026-01-01"'}


def test_every_registry_rule_is_a_ref_on_the_field_it_is_derived_from(
    classes: dict[str, dict[str, Any]],
) -> None:
    for e in reg.EDGES:
        refs = _field(classes, e.record, e.field)["refs"]
        expected = {"rel": e.rel, "target": e.target, "outgoing": not e.reverse, "kind": e.kind}
        assert expected in refs, f"{e.record}.{e.field} does not name {e.rel}"
    total = sum(len(f["refs"]) for c in classes.values() for f in c["fields"])
    assert total == len(reg.EDGES)


def test_a_reverse_rule_points_back_at_the_source_class(
    classes: dict[str, dict[str, Any]],
) -> None:
    # Module.parent_product_ids materialises (Product)-[:HAS_MODULE]->(Module).
    (ref,) = _field(classes, "Module", "parent_product_ids")["refs"]
    assert ref == {"rel": "HAS_MODULE", "target": "Product", "outgoing": False, "kind": "fk_list"}
    # One field, two relationships: where the plant is and which lanes leave from there.
    rels = [r["rel"] for r in _field(classes, "Plant", "region")["refs"]]
    assert rels == ["LOCATED_IN", "SHIPS_VIA"]


def test_storage_is_what_the_loader_writes(classes: dict[str, dict[str, Any]]) -> None:
    """`node` / `node_joined` fields are node properties, `edge` fields never are —
    checked against the properties the loader builds for every generated record."""
    records = generated_records()
    for spec in reg.NODES:
        written: set[str] = set()
        joined: set[str] = set()
        for rec in records[spec.label]:
            props = node_properties(spec, rec) or {}
            written |= set(props)
            joined |= {k for k in spec.serialized_lists if isinstance(props.get(k), str)}
        by_storage: dict[str, set[str]] = {"node": set(), "node_joined": set(), "edge": set()}
        for f in classes[spec.label]["fields"]:
            by_storage[f["storage"]].add(f["name"])

        on_node = by_storage["node"] | by_storage["node_joined"]
        assert written <= on_node | {"id"}, f"{spec.label}: the loader writes an undeclared prop"
        assert not written & by_storage["edge"], f"{spec.label}: an edge-only field is on the node"
        assert by_storage["node_joined"] == set(spec.serialized_lists) == joined


def test_a_field_kept_only_as_edges_names_its_relationship(
    classes: dict[str, dict[str, Any]],
) -> None:
    """A list the loader drops from the node must become edges, or it is lost."""
    for c in classes.values():
        for f in c["fields"]:
            if f["storage"] == "edge":
                assert f["refs"], f"{c['label']}.{f['name']} is dropped and becomes no edge"


def test_relations_mirror_the_registry(body: dict[str, Any]) -> None:
    assert [r["rel"] for r in body["relations"]] == reg.rel_types()
    for r in body["relations"]:
        sources, targets = reg.endpoints(r["rel"])
        assert (r["sources"], r["targets"]) == (sources, targets)
        assert r["ttl"] == reg.ttl_property(r["rel"])
        assert r["props"] == reg.edge_props(r["rel"])
        assert [(x["source"], x["target"], x["record"], x["field"]) for x in r["rules"]] == [
            (e.src, e.dst, e.record, e.field) for e in reg.rules_for(r["rel"])
        ]

    by_rel = {r["rel"]: r for r in body["relations"]}
    assert by_rel["SUPPLIED_BY"]["props"] == ["leadtime", "moq", "otd", "unit_price_usd"]
    assert by_rel["LOCATED_IN"]["sources"] == [
        "Plant",
        "Supplier",
        "SubSupplier",
        "CustomerAccount",
    ]
    (join,) = by_rel["SHIPS_VIA"]["rules"]
    assert (join["kind"], join["field"], join["join_field"]) == ("join", "region", "origin_region")


def test_the_schema_is_built_once() -> None:
    assert ontology_schema.schema() is ontology_schema.schema()


def test_the_route_declares_its_response_model() -> None:
    op = TestClient(app).get("/openapi.json").json()["paths"]["/api/ontology/schema"]["get"]
    schema = op["responses"]["200"]["content"]["application/json"]["schema"]
    assert schema == {"$ref": "#/components/schemas/OntologySchema"}
