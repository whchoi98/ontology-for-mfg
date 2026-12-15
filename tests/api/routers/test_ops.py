# tests/api/routers/test_ops.py
"""B11: /ops/eval must not mutate the shared cached response per request."""

from __future__ import annotations

import time
from unittest.mock import patch

import pytest

from api.routers import ops


@pytest.fixture
def _seeded_cache():
    saved = dict(ops._eval_cache)
    cached = ops.EvalResponse(
        pass_rate=1.0,
        passes=1,
        total=1,
        avg_latency_ms=10,
        cached_at_unix=int(time.time()),
        rows=[],
        history=[],
    )
    ops._eval_cache.update({"updated_at": time.time(), "result": cached})
    try:
        yield cached
    finally:
        ops._eval_cache.clear()
        ops._eval_cache.update(saved)


def _hist(n: int) -> list[dict]:
    return [
        {
            "run_id": f"r{i}",
            "ts": i,
            "pass_rate": 1.0,
            "passes": 1,
            "total": 1,
            "avg_latency_ms": 10,
        }
        for i in range(n)
    ]


def test_eval_cached_path_returns_per_request_copy(_seeded_cache):
    with patch("api.routers.ops._load_eval_history", side_effect=lambda limit: _hist(limit)):
        r1 = ops.eval_status(run=False, history_limit=1)
        r2 = ops.eval_status(run=False, history_limit=3)
    assert r1 is not r2
    assert len(r1.history) == 1
    assert len(r2.history) == 3
    # The shared cached object itself is never mutated.
    assert _seeded_cache.history == []
    assert ops._eval_cache["result"] is _seeded_cache


def test_eval_fresh_run_does_not_leak_history_into_cache():
    saved = dict(ops._eval_cache)
    try:
        ops._eval_cache.update({"updated_at": 0.0, "result": None})
        with (
            patch("api.routers.ops.get_search", side_effect=RuntimeError("no aoss")),
            patch("api.routers.ops._persist_eval_run"),
            patch("api.routers.ops._load_eval_history", side_effect=lambda limit: _hist(limit)),
        ):
            r = ops.eval_status(run=True, history_limit=2)
        assert len(r.history) == 2
        assert ops._eval_cache["result"] is not r
        assert ops._eval_cache["result"].history == []
    finally:
        ops._eval_cache.clear()
        ops._eval_cache.update(saved)


@patch("api.routers.ops.get_search")
@patch("api.routers.ops.get_neptune")
def test_ingest_flags_fallback_counts(mock_nep, mock_search):
    """With Neptune unreachable the panel shows sample counts — flagged, not as live."""
    mock_nep.side_effect = RuntimeError("NEPTUNE_ENDPOINT not configured")
    mock_search.side_effect = RuntimeError("no AOSS")
    status = ops.ingest_status()
    assert status.synthetic is True
    assert status.neptune["Component"] == 3000


@patch("api.routers.ops.get_search")
@patch("api.routers.ops.get_neptune")
def test_ingest_reports_live_counts_unflagged(mock_nep, mock_search):
    mock_nep.return_value.run_cypher.side_effect = [
        [{"lbl": "Component", "c": 3000}],
        [{"rel": "SUPPLIED_BY", "c": 7}],
    ]
    mock_search.return_value.client.count.return_value = {"count": 42}
    status = ops.ingest_status()
    assert status.synthetic is False
    assert status.neptune == {"Component": 3000, ":SUPPLIED_BY": 7}
    assert status.opensearch_docs == 42


# ─── /ops/resources ─────────────────────────────────────────────────────────


def _infra_status():
    from api.services import infra_status as infra

    return infra.InfraStatus(
        checked_at="2026-12-15T00:39:33+00:00",
        cache_ttl_s=30,
        compute=infra.ComputeStatus(
            cluster="c", services=[infra.EcsService(name="c-api", running=2, desired=2)]
        ),
        graph=infra.ClusterStatus(capacity_unit="NCU", status="available"),
        documents=infra.ClusterStatus(capacity_unit="ACU", error="not_configured"),
        search=infra.SearchStatus(error="access_denied", doc_count=12),
        edge=infra.EdgeStatus(status="Deployed"),
        auth=infra.AuthStatus(estimated_users=2),
        ai=infra.AiStatus(chat_model="s", chat_effort="low", haiku_model="h", embed_model="e"),
    )


def test_resources_serves_every_group_with_its_reason():
    """The route is the collected status as it is: a group that could not be read keeps
    its `error` (the web names it), and the answer is still a 200."""
    from fastapi.testclient import TestClient

    from api.main import app

    with patch("api.routers.ops.infra_status.collect", return_value=_infra_status()) as collect:
        resp = TestClient(app).get("/api/ops/resources")

    assert resp.status_code == 200
    collect.assert_called_once_with()
    body = resp.json()
    assert set(body) == {
        "checked_at", "cache_ttl_s", "compute", "graph", "documents", "search", "edge", "auth", "ai",
    }  # fmt: skip
    assert body["compute"]["services"][0]["name"] == "c-api"
    assert body["documents"]["error"] == "not_configured"
    assert (body["search"]["error"], body["search"]["doc_count"]) == ("access_denied", 12)


def test_resources_declares_its_response_schema():
    from fastapi.testclient import TestClient

    from api.main import app

    paths = TestClient(app).get("/openapi.json").json()["paths"]
    schema = paths["/api/ops/resources"]["get"]["responses"]["200"]["content"]["application/json"]
    assert schema["schema"] == {"$ref": "#/components/schemas/InfraStatus"}
