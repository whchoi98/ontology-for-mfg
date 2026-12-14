"""HTTP surface of the metric store, the competency questions and the rules:
status codes and the shape the web reads. Service logic is tested in
tests/api/services/."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.services import rule_check
from api.services.store import StoreUnavailable

client = TestClient(app)

METRIC = {
    "id": "plant_incidents",
    "name": "공장별 인시던트 수",
    "unit": "건",
    "cypher": "MATCH (i:QualityIncident)-[:AT_PLANT]->(p:Plant {id: $plant_id}) RETURN count(i) AS n",
    "params": [{"name": "plant_id", "type": "string"}],
}
METRIC_BODY = {k: v for k, v in METRIC.items() if k != "id"}
QUESTION = {
    "question": "이 공장에서 발생한 품질 인시던트는 무엇인가?",
    "persona": "quality",
    "cypher": "MATCH (i:QualityIncident)-[:AT_PLANT]->(p:Plant {id: $plant_id}) RETURN i.id",
    "params": {"plant_id": "AMZN-PLANT-001"},
}


def _graph(rows):
    neptune = MagicMock()
    neptune.run_cypher.return_value = rows
    return patch("api.services.cypher_guard.get_neptune", return_value=neptune)


def _no_graph():
    return patch("api.services.cypher_guard.get_neptune", side_effect=RuntimeError("no endpoint"))


# ─── metrics ───────────────────────────────────────────────────────────────


def test_metrics_list_names_the_store_it_came_from():
    body = client.get("/api/metrics").json()
    assert body["count"] == 8 == len(body["metrics"])
    assert body["store"] == "memory"
    assert body["metrics"][0]["check"]["ok"] is True


def test_metric_create_read_update_delete():
    created = client.post("/api/metrics", json=METRIC)
    assert created.status_code == 201
    assert created.json()["owner"] == "test@test.local"  # the signed-in user

    assert client.get("/api/metrics/plant_incidents").json()["version"] == 1
    saved = client.put(
        "/api/metrics/plant_incidents", json={**METRIC, "unit": "건수", "version": 1}
    )
    assert saved.status_code == 200 and saved.json()["version"] == 2

    stale = client.put("/api/metrics/plant_incidents", json={**METRIC, "version": 1})
    assert stale.status_code == 409 and stale.json()["detail"]["current_version"] == 2

    assert client.delete("/api/metrics/plant_incidents").json() == {"deleted": True}
    assert client.get("/api/metrics/plant_incidents").status_code == 404
    assert client.delete("/api/metrics/plant_incidents").status_code == 404


def test_an_untrustworthy_metric_is_a_422_with_reasons():
    bad = {**METRIC, "cypher": "MATCH (w:Warehouse) SET w.x = 1 RETURN w"}
    res = client.post("/api/metrics", json=bad)
    assert res.status_code == 422
    problems = res.json()["detail"]["problems"]
    assert any("쓰기 구문" in p for p in problems) and any("Warehouse" in p for p in problems)
    assert client.get("/api/metrics/plant_incidents").status_code == 404  # nothing was stored


def test_metric_validate_checks_without_storing():
    definition = {k: v for k, v in METRIC.items() if k != "id"}
    ok = client.post("/api/metrics/validate", json=definition).json()
    assert ok["ok"] is True and ok["problems"] == [] and ok["check"]["params"] == ["plant_id"]
    bad = client.post("/api/metrics/validate", json={**definition, "params": []}).json()
    assert bad["ok"] is False and bad["problems"]
    assert client.get("/api/metrics").json()["count"] == 8


def test_metric_run_returns_rows_or_says_the_graph_was_not_asked():
    with _graph([{"region": "KR", "suppliers": 31}]):
        ran = client.post("/api/metrics/supplier_region_mix/run", json={}).json()
    assert ran["status"] == "ok" and ran["rows"] == [{"region": "KR", "suppliers": 31}]
    with _no_graph():
        res = client.post("/api/metrics/supplier_region_mix/run")  # body is optional
    assert res.status_code == 200 and res.json()["status"] == "graph_unavailable"
    assert client.post("/api/metrics/supplier_delivery/run", json={}).status_code == 422
    assert client.post("/api/metrics/no_such_metric/run", json={}).status_code == 404


@pytest.mark.parametrize("bad_id", ["Bad-Id", "x", "a" * 60])
def test_metric_ids_are_bounded(bad_id):
    assert client.get(f"/api/metrics/{bad_id}").status_code == 422
    assert client.post("/api/metrics", json={**METRIC, "id": bad_id}).status_code == 422


def test_a_lost_database_is_a_503_not_a_memory_answer():
    with patch("api.services.metrics.get_store", side_effect=StoreUnavailable("OperationalError")):
        assert client.get("/api/metrics").status_code == 503
    with patch("api.services.cq.get_store", side_effect=StoreUnavailable("OperationalError")):
        assert client.get("/api/cq").status_code == 503


# ─── competency questions ──────────────────────────────────────────────────


def test_cq_cycle_over_http():
    created = client.post("/api/cq", json=QUESTION)
    assert created.status_code == 201
    cq_id = created.json()["id"]
    assert cq_id == "CQ-0009" and created.json()["status"] == "draft"

    assert client.post(f"/api/cq/{cq_id}/status", json={"to": "approved"}).status_code == 422
    assert (
        client.post(f"/api/cq/{cq_id}/status", json={"to": "review"}).json()["status"] == "review"
    )
    commented = client.post(f"/api/cq/{cq_id}/comments", json={"text": "기대 조건 확인했습니다."})
    assert commented.json()["comments"][-1]["by"] == "test@test.local"

    with _graph([{"i.id": "INC-2026-0412"}]):
        ran = client.post(f"/api/cq/{cq_id}/run").json()
    assert ran["last_run"]["status"] == "pass" and ran["last_run"]["stage"] == "data"

    approved = client.post(f"/api/cq/{cq_id}/status", json={"to": "approved", "note": "확인"})
    assert approved.json()["status"] == "approved"

    edited = client.put(
        f"/api/cq/{cq_id}", json={**QUESTION, "question": "이 공장의 인시던트 수는?", "version": 1}
    )
    assert edited.status_code == 200 and edited.json()["status"] == "review"
    assert client.put(f"/api/cq/{cq_id}", json={**QUESTION, "version": 1}).status_code == 409

    assert client.delete(f"/api/cq/{cq_id}").json() == {"deleted": True}
    assert client.get(f"/api/cq/{cq_id}").status_code == 404


def test_cq_bad_input_is_rejected():
    assert client.post("/api/cq", json={"question": ""}).status_code == 422
    write = client.post("/api/cq", json={"question": "x", "cypher": "MATCH (n:Plant) DELETE n"})
    assert write.status_code == 422 and "쓰기 구문" in write.json()["detail"]["problems"][0]
    assert client.get("/api/cq/not-an-id").status_code == 422
    assert client.get("/api/cq/CQ-9999").status_code == 404
    assert client.post("/api/cq/CQ-0001/status", json={"to": "published"}).status_code == 422
    assert client.post("/api/cq/CQ-0001/comments", json={"text": ""}).status_code == 422


def test_cq_run_all_and_coverage():
    with _no_graph():
        ran = client.post("/api/cq/run-all").json()
    assert ran["total"] == 8 and ran["skipped"] == 8 and len(ran["cqs"]) == 8
    cov = client.get("/api/cq/coverage").json()
    assert cov["classes_total"] == 22 and cov["relations_total"] == 27
    assert cov["classes_covered"] and {g["name"] for g in cov["gaps"]} == {"재고", "창고"}


def test_cq_suggest_degrades_to_rules_without_the_model():
    with patch("api.services.cq_suggest.bedrock_runtime", side_effect=RuntimeError("no creds")):
        res = client.post(
            "/api/cq/suggest", json={"question": "이 부품을 공급하는 협력사는 어느 지역에 있는가?"}
        )
    body = res.json()
    assert res.status_code == 200 and body["source"] == "rules"
    assert {"Component", "Supplier", "Region"} <= {c["label"] for c in body["classes"]}
    assert body["check"]["ok"] and body["cypher"]
    assert client.post("/api/cq/suggest", json={"question": "x" * 501}).status_code == 422
    assert (
        client.post("/api/cq/suggest", json={"question": "q", "persona": "ceo"}).status_code == 422
    )


# ─── rules ─────────────────────────────────────────────────────────────────


def test_rules_list_and_run():
    rule_check._cache.update(at=0.0, result=None)
    listed = client.get("/api/rules").json()
    assert listed["count"] == 48 and listed["last_run"] is None
    assert {"id", "kind", "title", "severity", "cypher", "sparql", "shacl"} <= set(
        listed["rules"][0]
    )

    with _no_graph():
        ran = client.post("/api/rules/run").json()
    assert ran["graph"] == "synthetic" and ran["_synthetic"] is True
    assert ran["total"] == 48 and ran["fail"] == 0 and ran["warn"] == 1
    assert client.get("/api/rules").json()["last_run"]["total"] == 48
    rule_check._cache.update(at=0.0, result=None)


# ─── who may change a definition ───────────────────────────────────────────


def test_a_seeded_definition_cannot_be_deleted():
    metric = client.delete("/api/metrics/supplier_delivery")
    assert metric.status_code == 403 and "기본 제공" in metric.json()["detail"]["message"]
    assert client.get("/api/metrics/supplier_delivery").status_code == 200

    question = client.delete("/api/cq/CQ-0001")
    assert question.status_code == 403 and "기본 제공" in question.json()["detail"]["message"]
    assert client.get("/api/cq/CQ-0001").status_code == 200


def test_someone_elses_definition_is_a_403_not_an_overwrite():
    from api.services import cq as cq_svc
    from api.services import metrics as metric_svc

    metric_svc.create_metric(metric_svc.MetricCreate(id="theirs_metric", **METRIC_BODY), "amy")
    saved = client.put("/api/metrics/theirs_metric", json={**METRIC_BODY, "version": 1})
    assert saved.status_code == 403 and "만든 사람" in saved.json()["detail"]["message"]
    assert client.delete("/api/metrics/theirs_metric").status_code == 403
    assert client.get("/api/metrics/theirs_metric").json()["version"] == 1

    cq_id = cq_svc.create_cq(cq_svc.CqInput(**QUESTION), "amy")["id"]
    assert client.put(f"/api/cq/{cq_id}", json={**QUESTION, "version": 1}).status_code == 403
    assert client.delete(f"/api/cq/{cq_id}").status_code == 403
    # Review stays open to everyone signed in.
    assert (
        client.post(f"/api/cq/{cq_id}/comments", json={"text": "확인했습니다"}).status_code == 200
    )
