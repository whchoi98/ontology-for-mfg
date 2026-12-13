# api/services/reranker.py
"""Optional Bedrock reranker (Cohere rerank request shape) with graceful fallback.

Off by default: `MFG_RERANK_MODEL_ID` is empty because no rerank model is offered in
ap-northeast-2. Without a model, or when the call fails, the documents keep their RRF
order and get a position-based `rerank_score` so the UI still has a score to show.
"""

from __future__ import annotations

import json
import logging

from api.aws_clients import bedrock_runtime
from api.config import settings

log = logging.getLogger("mfg.reranker")


def rerank(
    query: str, documents: list[dict], top_n: int = 10, text_key: str = "text"
) -> list[dict]:
    if not documents:
        return []
    if not settings.rerank_model:
        # Not configured — the expected state, so no Bedrock call and no warning per search.
        return _rrf_order(documents, top_n)
    try:
        body = json.dumps(
            {
                "query": query,
                "documents": [d.get(text_key, "") for d in documents],
                "top_n": top_n,
                "api_version": 2,
            }
        )
        resp = bedrock_runtime().invoke_model(modelId=settings.rerank_model, body=body)
        payload = json.loads(resp["body"].read())
        out: list[dict] = []
        for r in payload.get("results", []):
            idx = r["index"]
            if 0 <= idx < len(documents):
                doc = dict(documents[idx])
                doc["rerank_score"] = r.get("relevance_score", 0.0)
                out.append(doc)
        return out
    except Exception as exc:
        log.warning("reranker unavailable (%s) — returning RRF order", exc)
        return _rrf_order(documents, top_n)


def _rrf_order(documents: list[dict], top_n: int) -> list[dict]:
    """The first `top_n` documents as given, with a pseudo-score from the position."""
    result = []
    for i, doc in enumerate(documents[:top_n]):
        d = dict(doc)
        d["rerank_score"] = max(0.0, 1.0 - i * (1.0 / max(top_n, 1)))
        result.append(d)
    return result
