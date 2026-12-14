from fastapi.testclient import TestClient

from api.main import app


def test_all_12_scenario_routes_present():
    client = TestClient(app)
    r = client.get("/openapi.json")
    paths = set(r.json()["paths"].keys())
    expected = {
        "/api/search",
        "/api/chat",
        "/api/insights",
        "/api/spec-match",
        "/api/compliance",
        "/api/substitute",
        "/api/price",
        "/api/lane",
        "/api/lane/reroute",
        "/api/supplier-rfm",
        "/api/eight-d",
        "/api/esg",
        "/api/pdm",
    }
    missing = expected - paths
    assert not missing, f"missing routes: {missing}"


def test_cq_metric_and_rule_routes_present():
    paths = set(TestClient(app).get("/openapi.json").json()["paths"].keys())
    expected = {
        "/api/metrics",
        "/api/metrics/validate",
        "/api/metrics/{metric_id}",
        "/api/metrics/{metric_id}/run",
        "/api/cq",
        "/api/cq/suggest",
        "/api/cq/coverage",
        "/api/cq/run-all",
        "/api/cq/{cq_id}",
        "/api/cq/{cq_id}/status",
        "/api/cq/{cq_id}/comments",
        "/api/cq/{cq_id}/run",
        "/api/rules",
        "/api/rules/run",
    }
    missing = expected - paths
    assert not missing, f"missing routes: {missing}"
