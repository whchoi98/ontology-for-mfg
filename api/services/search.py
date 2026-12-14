# api/services/search.py
"""Hybrid search: Nori BM25 + Titan v2 KNN, fused with Reciprocal Rank Fusion (k=60).

Returns the top-N hits in RRF order. An optional Bedrock reranker (`services/reranker.py`,
off unless `MFG_RERANK_MODEL_ID` is set) is applied by the routers, not here.

The index holds one document per node of every entry class (`registry.entry_labels()`,
written by `data/load_search.py`). `labels` narrows a search to some of them: the
component scenarios pass `["Component"]`, the chat agent passes the class it wants to
enter the graph from.
"""

from __future__ import annotations

import boto3
from opensearchpy import AWSV4SignerAuth, OpenSearch, RequestsHttpConnection

from api.config import settings
from api.services.embedding import embed_text

# Every document carries its 1024-float `embedding`. Nothing reads it back from a hit, and
# returning it adds ~20 KB per hit to the search response and the tool results.
_SOURCE_FILTER = {"excludes": ["embedding"]}

# k-NN with a label filter is a post-filter (the k nearest are picked first, then
# filtered), which works on every k-NN engine; `knn.filter` does not. A larger k keeps
# enough of a small class among the candidates.
_KNN_K = 50
_KNN_K_FILTERED = 200


def _filtered(query: dict, labels: list[str] | None) -> dict:
    if not labels:
        return query
    return {"bool": {"must": [query], "filter": [{"terms": {"label": list(labels)}}]}}


class HybridSearchService:
    def __init__(
        self, host: str | None = None, region: str | None = None, index: str | None = None
    ):
        self.host = host or settings.opensearch_host
        self.region = region or settings.aws_region
        self.index = index or settings.opensearch_index
        # Keep the *refreshable* credentials object, not frozen key strings:
        # this service is a process-wide singleton and ECS rotates task-role
        # keys hourly. AWSV4SignerAuth takes get_frozen_credentials() per
        # request, so signatures follow the rotation instead of 403-ing
        # until the task restarts.
        creds = boto3.Session().get_credentials()
        auth = AWSV4SignerAuth(creds, self.region, "aoss")
        self.client = OpenSearch(
            hosts=[{"host": self.host, "port": 443}],
            http_auth=auth,
            use_ssl=True,
            verify_certs=True,
            connection_class=RequestsHttpConnection,
        )

    def bm25(self, q: str, size: int = 50, labels: list[str] | None = None) -> list[dict]:
        match = {"match": {"text": {"query": q, "analyzer": "nori_korean"}}}
        body = {
            "query": _filtered(match, labels),
            "size": size,
            "_source": _SOURCE_FILTER,
        }
        res = self.client.search(index=self.index, body=body)
        return res["hits"]["hits"]

    def knn(self, q: str, size: int = 50, labels: list[str] | None = None) -> list[dict]:
        emb = embed_text(q)
        k = _KNN_K_FILTERED if labels else max(size, _KNN_K)
        body = {
            "query": _filtered({"knn": {"embedding": {"vector": emb, "k": k}}}, labels),
            "size": size,
            "_source": _SOURCE_FILTER,
        }
        res = self.client.search(index=self.index, body=body)
        return res["hits"]["hits"]

    @staticmethod
    def rrf(hit_lists: list[list[dict]], k: int = 60) -> list[tuple[str, float]]:
        scores: dict[str, float] = {}
        for hits in hit_lists:
            for rank, h in enumerate(hits, start=1):
                doc_id = h["_id"]
                scores[doc_id] = scores.get(doc_id, 0.0) + 1.0 / (k + rank)
        return sorted(scores.items(), key=lambda kv: kv[1], reverse=True)

    def hybrid_search(self, q: str, top_n: int = 10, labels: list[str] | None = None) -> list[dict]:
        bm = self.bm25(q, size=50, labels=labels)
        kn = self.knn(q, size=50, labels=labels)
        fused = self.rrf([bm, kn])
        ids = [doc_id for doc_id, _ in fused[: top_n * 2]]
        # Build hit map for return
        hits_by_id = {h["_id"]: h for h in (bm + kn)}
        return [hits_by_id[i] for i in ids if i in hits_by_id][:top_n]


_svc: HybridSearchService | None = None


def get_search() -> HybridSearchService:
    global _svc
    if _svc is None:
        _svc = HybridSearchService()
    return _svc
