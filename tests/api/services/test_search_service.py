# tests/api/services/test_search_service.py
from unittest.mock import MagicMock, patch

import requests
from botocore.credentials import ReadOnlyCredentials

from api.services.search import HybridSearchService


class _RotatingCreds:
    """Stand-in for botocore RefreshableCredentials (ECS task role): the
    frozen snapshot changes when the provider rotates the keys."""

    def __init__(self) -> None:
        self.current = ReadOnlyCredentials("AKIAOLDKEY", "old-secret", "old-token")

    def get_frozen_credentials(self) -> ReadOnlyCredentials:
        return self.current

    # Attribute access (what a frozen-string signer reads at construction).
    @property
    def access_key(self) -> str:
        return self.current.access_key

    @property
    def secret_key(self) -> str:
        return self.current.secret_key

    @property
    def token(self) -> str:
        return self.current.token


@patch("api.services.search.boto3.Session")
@patch("api.services.search.OpenSearch")
@patch("api.services.embedding.bedrock_runtime")
def test_hybrid_returns_top_n(mock_br, mock_os_cls, mock_session):
    mock_session.return_value.get_credentials.return_value = _RotatingCreds()
    # Mock embedding
    mock_br.return_value.invoke_model.return_value = {
        "body": MagicMock(read=lambda: b'{"embedding":[0.1,0.2,0.3]}')
    }
    # Mock OS
    mock_os = MagicMock()
    mock_os.search.side_effect = [
        {"hits": {"hits": [{"_id": "C1", "_score": 1.0, "_source": {"name": "MCU"}}]}},
        {"hits": {"hits": [{"_id": "C2", "_score": 1.0, "_source": {"name": "PCB"}}]}},
    ]
    mock_os_cls.return_value = mock_os

    svc = HybridSearchService(host="dummy", region="ap-northeast-2")
    hits = svc.hybrid_search("BGA package", top_n=10)
    assert len(hits) >= 1
    # Both queries leave the 1024-float vector out of the hits (~20 KB each).
    bodies = [c.kwargs["body"] for c in mock_os.search.call_args_list]
    assert len(bodies) == 2
    assert all(b["_source"] == {"excludes": ["embedding"]} for b in bodies)


@patch("api.services.search.boto3.Session")
@patch("api.services.search.OpenSearch")
def test_aoss_auth_picks_up_rotated_credentials(mock_os_cls, mock_session):
    """The singleton service must sign with the *current* task-role keys.
    Freezing access/secret/token strings at construction makes every AOSS
    call 403 after ECS rotates the credentials (until the task restarts)."""
    creds = _RotatingCreds()
    mock_session.return_value.get_credentials.return_value = creds
    HybridSearchService(host="dummy.aoss.amazonaws.com", region="ap-northeast-2")
    auth = mock_os_cls.call_args.kwargs["http_auth"]

    def _signed_headers() -> dict:
        req = requests.Request(
            "POST", "https://dummy.aoss.amazonaws.com/mfg-search/_search", data=b"{}"
        ).prepare()
        return dict(auth(req).headers)

    h1 = _signed_headers()
    assert "AKIAOLDKEY" in h1["Authorization"]
    assert "/aoss/" in h1["Authorization"]

    creds.current = ReadOnlyCredentials("AKIANEWKEY", "new-secret", "new-token")
    h2 = _signed_headers()
    assert "AKIANEWKEY" in h2["Authorization"]
    assert h2["X-Amz-Security-Token"] == "new-token"


@patch("api.services.search.boto3.Session")
@patch("api.services.search.OpenSearch")
@patch("api.services.embedding.bedrock_runtime")
def test_a_label_filter_reaches_both_queries(mock_br, mock_os_cls, mock_session):
    """The index holds every entry class; `labels` keeps a search inside some of them.
    k-NN is filtered after the nearest neighbours are picked (works on every engine),
    so it asks for more of them."""
    mock_session.return_value.get_credentials.return_value = _RotatingCreds()
    mock_br.return_value.invoke_model.return_value = {
        "body": MagicMock(read=lambda: b'{"embedding":[0.1,0.2,0.3]}')
    }
    mock_os = MagicMock()
    mock_os.search.return_value = {"hits": {"hits": []}}
    mock_os_cls.return_value = mock_os
    svc = HybridSearchService(host="dummy", region="ap-northeast-2")

    svc.hybrid_search("BlueOcean", top_n=5, labels=["Supplier", "SubSupplier"])
    bm25, knn = (c.kwargs["body"]["query"] for c in mock_os.search.call_args_list)
    wanted = [{"terms": {"label": ["Supplier", "SubSupplier"]}}]
    assert bm25["bool"]["filter"] == wanted and "match" in bm25["bool"]["must"][0]
    assert knn["bool"]["filter"] == wanted
    assert knn["bool"]["must"][0]["knn"]["embedding"]["k"] == 200

    mock_os.search.reset_mock()
    svc.hybrid_search("BGA package", top_n=5)  # unfiltered: the queries are unchanged
    bm25, knn = (c.kwargs["body"]["query"] for c in mock_os.search.call_args_list)
    assert "match" in bm25 and knn["knn"]["embedding"]["k"] == 50
