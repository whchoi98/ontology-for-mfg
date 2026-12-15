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


# ─── /ops/stores ────────────────────────────────────────────────────────────


def _store_contents():
    from api.services import store_contents as sc

    return sc.StoreContents(
        checked_at="2026-12-15T04:12:08+00:00",
        cache_ttl_s=30,
        graph=sc.GraphContents(
            source="dataset",
            source_reason="not_configured",
            nodes=3,
            edges=2,
            classes=[
                sc.ClassCount(
                    label="Component",
                    ko="부품",
                    entry=True,
                    count=3,
                    sample_id="AMZN-CMP-MLCC-0001",
                )
            ],
            relationships=[
                sc.RelationshipCount(
                    rel="SUPPLIED_BY", sources=["Component"], targets=["Supplier"], count=2
                )
            ],
        ),
        search=sc.SearchContents(index="mfg-search", error="access_denied"),
        documents=sc.DocumentContents(
            store="memory",
            total=1,
            kinds=[sc.KindCount(kind="cq", count=1)],
            cq_status={"draft": 1},
            recent=[sc.RecentDocument(kind="cq", id="CQ-0001", name="질문", version=1)],
        ),
    )


def test_stores_serves_every_store_with_its_reason():
    """The route is the collected contents as they are: a store that could not be read
    keeps its `error`, a graph counted from the dataset says so, and the answer is
    still a 200."""
    from fastapi.testclient import TestClient

    from api.main import app

    with patch("api.routers.ops.store_contents.collect", return_value=_store_contents()) as collect:
        resp = TestClient(app).get("/api/ops/stores")

    assert resp.status_code == 200
    collect.assert_called_once_with()
    body = resp.json()
    assert set(body) == {"checked_at", "cache_ttl_s", "graph", "search", "documents"}
    assert (body["graph"]["source"], body["graph"]["source_reason"]) == (
        "dataset",
        "not_configured",
    )
    assert body["graph"]["classes"][0] == {
        "label": "Component", "ko": "부품", "entry": True, "count": 3, "sample_id": "AMZN-CMP-MLCC-0001",
    }  # fmt: skip
    assert body["graph"]["relationships"][0]["targets"] == ["Supplier"]
    # Not read is null, never a zero.
    assert (body["search"]["error"], body["search"]["documents"]) == ("access_denied", None)
    assert (body["documents"]["store"], body["documents"]["cq_status"]) == ("memory", {"draft": 1})
    assert body["documents"]["recent"][0]["updated_at"] is None


def test_stores_declares_its_response_schema():
    from fastapi.testclient import TestClient

    from api.main import app

    paths = TestClient(app).get("/openapi.json").json()["paths"]
    schema = paths["/api/ops/stores"]["get"]["responses"]["200"]["content"]["application/json"]
    assert schema["schema"] == {"$ref": "#/components/schemas/StoreContents"}
