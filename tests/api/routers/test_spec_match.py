# tests/api/routers/test_spec_match.py
from unittest.mock import patch

from fastapi.testclient import TestClient

from api.main import app


@patch("api.routers.spec_match.rerank")
@patch("api.routers.spec_match.get_search")
def test_spec_match(mock_s, mock_r):
    mock_s.return_value.hybrid_search.return_value = [{"_id": "C1", "_source": {"name": "x"}}]
    mock_r.return_value = [{"id": "C1", "name": "x", "rerank_score": 0.9}]
    r = TestClient(app).post("/api/spec-match", json={"requirements": "8 inch QHD display"})
    assert r.status_code == 200 and "candidates" in r.json()


@patch("api.routers.spec_match.rerank")
@patch("api.routers.spec_match.get_search")
def test_spec_match_links_real_candidates_to_their_standards(mock_s, mock_r):
    """Real candidates are OpenSearch documents (`standards`), not the synthetic
    shape (`shared_standards`) — the subgraph must link them to standards too."""
    mock_s.return_value.hybrid_search.return_value = [{"_id": "x", "_source": {"id": "C1"}}]
    mock_r.return_value = [
        {"id": "C1", "name": "x", "rerank_score": 0.9, "standards": ["AEC-Q100", "JESD22"]}
    ]
    body = TestClient(app).post("/api/spec-match", json={"requirements": "AEC-Q100 MCU"}).json()

    assert body["_synthetic"] is False
    nodes = {n["data"]["id"]: n["data"] for n in body["subgraph"]["nodes"]}
    assert nodes["STD-AEC-Q100"]["label"] == "Standard"
    assert nodes["STD-JESD22"]["label"] == "Standard"
    conforms = {
        (e["data"]["source"], e["data"]["target"])
        for e in body["subgraph"]["edges"]
        if e["data"]["type"] == "CONFORMS_TO"
    }
    assert conforms == {("C1", "STD-AEC-Q100"), ("C1", "STD-JESD22")}
