"""`api/services/metrics.py` — the metric store: named, parameterised, read-only
Cypher definitions the chat agent and the /metrics page run."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from api.services import cypher_guard
from api.services import metrics as m
from api.services.store import Forbidden, NotFound

GOOD = {
    "name": "공장별 인시던트 수",
    "unit": "건",
    "cypher": "MATCH (i:QualityIncident)-[:AT_PLANT]->(p:Plant {id: $plant_id}) RETURN count(i) AS n",
    "params": [{"name": "plant_id", "type": "string"}],
    "keywords": ["인시던트", "공장"],
}


def _create(**over):
    return m.create_metric(m.MetricCreate(id="plant_incidents", **{**GOOD, **over}), "amy")


def test_every_built_in_metric_is_a_valid_definition():
    seeds = m.seeds()
    assert len(seeds) == 8 and len({i for i, _ in seeds}) == 8
    for metric_id, doc in seeds:
        definition = m.MetricInput(**{k: doc[k] for k in m.MetricInput.model_fields if k in doc})
        assert m.problems(definition) == [], metric_id
        assert doc["builtin"] and doc["id"] == metric_id


def test_the_store_starts_with_the_built_ins_and_says_where_it_lives():
    assert m.backend() == "memory"
    listed = m.list_metrics()
    assert [d["id"] for d in listed] == sorted(i for i, _ in m.seeds())
    assert all(d["check"]["ok"] for d in listed)


@pytest.mark.parametrize(
    ("change", "fragment"),
    [
        ({"cypher": "MATCH (c:Component) SET c.x = 1 RETURN c"}, "쓰기 구문 SET"),
        ({"cypher": "MATCH (w:Warehouse) RETURN count(w)"}, "없는 클래스입니다: Warehouse"),
        ({"cypher": "MATCH (c:Component)-[:STORED_IN]->(p:Plant) RETURN c.id"}, "없는 관계"),
        (
            {"cypher": "MATCH (s:Supplier)-[:SUPPLIED_BY]->(c:Component) RETURN c.id"},
            "방향이 다른 패턴",
        ),
        ({"cypher": "MATCH (n) RETURN count(n)"}, "클래스를 하나 이상"),
        (
            {"cypher": "MATCH (c:Component {id: $id}) RETURN c.id"},
            "$id이(가) 매개변수 목록에 없습니다",
        ),
        (
            {"cypher": "MATCH (c:Component) RETURN count(c)"},
            "plant_id을(를) Cypher가 쓰지 않습니다",
        ),
    ],
)
def test_a_definition_that_cannot_be_trusted_is_refused(change, fragment):
    issues = m.problems(m.MetricInput(**{**GOOD, **change}))
    assert any(fragment in i for i in issues), issues


def test_a_default_must_match_its_declared_type():
    bad = {**GOOD, "params": [{"name": "plant_id", "type": "integer", "default": "abc"}]}
    assert any("기본값" in i for i in m.problems(m.MetricInput(**bad)))


def test_create_update_delete_and_version_conflict():
    created = _create()
    assert created["version"] == 1 and created["owner"] == "amy" and not created["builtin"]
    assert m.get_metric("plant_incidents")["name"] == GOOD["name"]

    updated = m.update_metric(
        "plant_incidents", m.MetricUpdate(**{**GOOD, "unit": "건수"}, version=1), "amy"
    )
    assert updated["version"] == 2 and updated["unit"] == "건수" and updated["updated_by"] == "amy"

    # An edit that started from version 1 lost the race: nothing is overwritten.
    with pytest.raises(m.VersionConflict) as e:
        m.update_metric("plant_incidents", m.MetricUpdate(**GOOD, version=1), "amy")
    assert e.value.current == 2
    assert m.get_metric("plant_incidents")["unit"] == "건수"

    assert m.delete_metric("plant_incidents", "amy") is True
    assert m.delete_metric("plant_incidents", "amy") is False
    with pytest.raises(NotFound):
        m.get_metric("plant_incidents")


def test_a_metric_a_user_created_is_theirs_to_change():
    _create()  # owner: amy
    with pytest.raises(Forbidden):
        m.update_metric("plant_incidents", m.MetricUpdate(**{**GOOD, "unit": "x"}, version=1), "bo")
    with pytest.raises(Forbidden):
        m.delete_metric("plant_incidents", "bo")
    kept = m.get_metric("plant_incidents")
    assert kept["version"] == 1 and kept["unit"] == GOOD["unit"]


def test_a_seeded_metric_is_shared_and_never_deleted():
    # The seed is written once: a deleted one would be gone for every user, and
    # the chat agent would lose the definition.
    with pytest.raises(Forbidden):
        m.delete_metric("supplier_delivery", "amy")
    seeded = m.get_metric("supplier_delivery")
    assert seeded["builtin"]
    # Anyone signed in may edit a seed; the edit is versioned and attributed.
    fields = {k: seeded[k] for k in m.MetricInput.model_fields}
    edited = m.update_metric(
        "supplier_delivery",
        m.MetricUpdate(**{**fields, "unit": "비율"}, version=seeded["version"]),
        "bo",
    )
    assert edited["version"] == seeded["version"] + 1 and edited["updated_by"] == "bo"


def test_a_duplicate_id_and_an_invalid_definition_are_both_refused():
    _create()
    with pytest.raises(m.InvalidDefinition, match="이미 있는 id"):
        _create()
    with pytest.raises(m.InvalidDefinition):
        m.update_metric(
            "plant_incidents",
            m.MetricUpdate(**{**GOOD, "cypher": "MATCH (c:Component) DELETE c"}, version=1),
            "amy",
        )
    with pytest.raises(NotFound):
        m.update_metric("no_such_metric", m.MetricUpdate(**GOOD, version=1), "amy")


def test_bind_applies_defaults_coerces_types_and_lists_every_problem():
    definition = {
        "params": [
            {"name": "plant_id", "type": "string"},
            {"name": "top", "type": "integer", "required": False, "default": 5},
            {"name": "ratio", "type": "number", "required": False},
        ]
    }
    assert m.bind(definition, {"plant_id": "AMZN-PLANT-001"}) == {
        "plant_id": "AMZN-PLANT-001",
        "top": 5,
    }
    assert m.bind(definition, {"plant_id": "P", "top": "7", "ratio": "0.5"}) == {
        "plant_id": "P",
        "top": 7,
        "ratio": 0.5,
    }
    with pytest.raises(m.InvalidDefinition) as e:
        m.bind(definition, {"top": 1.5, "ratio": "x", "extra": 1})
    assert len(e.value.problems) == 4  # missing, not an integer, not a number, undeclared
    with pytest.raises(m.InvalidDefinition):
        m.bind(definition, {"plant_id": True})


def test_search_ranks_by_the_question_and_lists_everything_for_an_empty_one():
    hits = m.search_metrics("협력사 납기 준수율이 얼마인가")
    assert hits[0]["id"] == "supplier_delivery"
    assert set(hits[0]) == {"id", "name", "description", "unit", "version", "params", "score"}
    assert "cypher" not in hits[0]  # the model gets the contract, not the query
    assert m.search_metrics("전혀 관계없는 주제 xyzzy") == []
    assert len(m.search_metrics("")) == 8


def test_run_binds_parameters_and_returns_columns_and_rows():
    client = MagicMock()
    client.run_cypher.return_value = [{"components": 12, "otd_avg": 0.93, "leadtime_avg_days": 21}]
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        out = m.run_metric("supplier_delivery", {"supplier_id": "AMZN-SUP1-050"})
    assert out["status"] == "ok" and out["row_count"] == 1
    assert out["columns"] == ["components", "otd_avg", "leadtime_avg_days"]
    assert out["params"] == {"supplier_id": "AMZN-SUP1-050"}
    assert client.run_cypher.call_args.args[1] == {"supplier_id": "AMZN-SUP1-050"}


def test_run_without_a_graph_reports_no_figure_at_all():
    with patch("api.services.cypher_guard.get_neptune", side_effect=RuntimeError("no endpoint")):
        out = m.run_metric("supplier_region_mix")
    assert out["status"] == "graph_unavailable" and out["rows"] == [] and out["row_count"] == 0


def test_run_reports_a_query_neptune_refused():
    with patch(
        "api.services.cypher_guard.run_readonly", side_effect=cypher_guard.QueryError("bad syntax")
    ):
        out = m.run_metric("supplier_region_mix")
    assert out["status"] == "query_error" and "bad syntax" in out["error"]


def test_run_refuses_missing_parameters_and_unknown_metrics():
    with pytest.raises(m.InvalidDefinition):
        m.run_metric("supplier_delivery", {})
    with pytest.raises(NotFound):
        m.run_metric("no_such_metric")
