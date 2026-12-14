"""Metric store — define, change, delete and run named metrics (`api/services/metrics.py`).

A definition that is not a read, or that names something the ontology does not
declare, is refused with 422 and the list of reasons. Running a metric never
500s on a missing graph: `status: graph_unavailable` says no figure was computed.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi import Path as PathParam
from pydantic import BaseModel, Field

from api.schemas import MetricDoc, MetricListResponse, MetricRunResponse, MetricValidation
from api.services import cypher_guard
from api.services import metrics as svc
from api.services.store import Forbidden, NotFound, StoreUnavailable

router = APIRouter(tags=["metrics"])
log = logging.getLogger("mfg.metrics")

_ID = PathParam(pattern=r"^[a-z][a-z0-9_]{2,47}$")


class MetricRunRequest(BaseModel):
    params: dict[str, str | int | float] = Field(default_factory=dict, max_length=8)


def _actor(request: Request) -> str:
    return getattr(request.state, "user_email", None) or "anonymous"


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    try:
        return fn(*args)
    except NotFound:
        raise HTTPException(404, {"message": "없는 지표입니다."}) from None
    except svc.InvalidDefinition as e:
        raise HTTPException(422, {"problems": e.problems}) from None
    except svc.VersionConflict as e:
        raise HTTPException(
            409,
            {
                "message": "다른 사람이 먼저 저장했습니다. 다시 불러온 뒤 수정하세요.",
                "current_version": e.current,
            },
        ) from None
    except Forbidden as e:
        raise HTTPException(403, {"message": e.reason}) from None
    except StoreUnavailable:
        log.exception("metric store unavailable")
        raise HTTPException(503, {"message": "저장소에 연결할 수 없습니다."}) from None


@router.get("/metrics", response_model=MetricListResponse)
def list_metrics() -> dict[str, Any]:
    items = _call(svc.list_metrics)
    return {"metrics": items, "count": len(items), "store": svc.backend()}


@router.post("/metrics", response_model=MetricDoc, status_code=201)
def create_metric(request: Request, body: svc.MetricCreate = Body(...)) -> dict[str, Any]:
    return _call(svc.create_metric, body, _actor(request))


@router.post("/metrics/validate", response_model=MetricValidation)
def validate_metric(body: svc.MetricInput = Body(...)) -> dict[str, Any]:
    """Check a definition without storing it."""
    issues = svc.problems(body)
    return {"ok": not issues, "problems": issues, "check": cypher_guard.analyze(body.cypher)}


@router.get("/metrics/{metric_id}", response_model=MetricDoc)
def get_metric(metric_id: str = _ID) -> dict[str, Any]:
    return _call(svc.get_metric, metric_id)


@router.put("/metrics/{metric_id}", response_model=MetricDoc)
def update_metric(
    request: Request, metric_id: str = _ID, body: svc.MetricUpdate = Body(...)
) -> dict[str, Any]:
    return _call(svc.update_metric, metric_id, body, _actor(request))


@router.delete("/metrics/{metric_id}")
def delete_metric(request: Request, metric_id: str = _ID) -> dict[str, bool]:
    if not _call(svc.delete_metric, metric_id, _actor(request)):
        raise HTTPException(404, {"message": "없는 지표입니다."})
    return {"deleted": True}


@router.post("/metrics/{metric_id}/run", response_model=MetricRunResponse)
def run_metric(
    metric_id: str = _ID, body: MetricRunRequest = Body(default_factory=MetricRunRequest)
) -> dict[str, Any]:
    return _call(svc.run_metric, metric_id, body.params)
