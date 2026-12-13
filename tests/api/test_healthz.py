from fastapi.testclient import TestClient

from api.main import app


def test_healthz():
    client = TestClient(app)
    r = client.get("/healthz")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


def test_healthz_is_unhealthy_when_a_router_failed_to_import(monkeypatch):
    """A release whose router did not import used to pass the ALB health check and
    serve 404 for that scenario. Unhealthy lets the ECS circuit breaker roll it back."""
    from api import main

    assert main._failed_routers == []  # every router imports in this build
    monkeypatch.setattr(main, "_failed_routers", ["chat"])
    r = TestClient(main.app).get("/healthz")
    assert r.status_code == 503
    assert r.json()["failed_routers"] == ["chat"]
