"""Competency questions — define, share, verify (`api/services/cq.py`), and the
suggestion that maps a question onto the ontology (`api/services/cq_suggest.py`)."""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import Any, Literal

from fastapi import APIRouter, Body, HTTPException, Request
from fastapi import Path as PathParam
from pydantic import BaseModel, Field

from api.schemas import (
    CqCoverageResponse,
    CqDoc,
    CqListResponse,
    CqRunAllResponse,
    CqSuggestion,
)
from api.services import cq as svc
from api.services.cq_suggest import suggest
from api.services.store import Forbidden, NotFound, StoreUnavailable

router = APIRouter(tags=["cq"])
log = logging.getLogger("mfg.cq")

_ID = PathParam(pattern=r"^CQ-\d{4,8}$")


class SuggestRequest(BaseModel):
    question: str = Field(min_length=1, max_length=500)
    persona: svc.Persona | None = None


class StatusRequest(BaseModel):
    to: Literal["draft", "review", "approved", "retired"]
    note: str = Field("", max_length=300)


class CommentRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


def _actor(request: Request) -> str:
    return getattr(request.state, "user_email", None) or "anonymous"


def _call(fn: Callable[..., Any], *args: Any) -> Any:
    try:
        return fn(*args)
    except NotFound:
        raise HTTPException(404, {"message": "없는 CQ입니다."}) from None
    except svc.InvalidCq as e:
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
        log.exception("cq store unavailable")
        raise HTTPException(503, {"message": "저장소에 연결할 수 없습니다."}) from None


@router.get("/cq", response_model=CqListResponse)
def list_cqs() -> dict[str, Any]:
    items = _call(svc.list_cqs)
    return {"cqs": items, "count": len(items), "store": svc.backend()}


@router.post("/cq", response_model=CqDoc, status_code=201)
def create_cq(request: Request, body: svc.CqInput = Body(...)) -> dict[str, Any]:
    return _call(svc.create_cq, body, _actor(request))


@router.post("/cq/suggest", response_model=CqSuggestion)
def suggest_mapping(body: SuggestRequest = Body(...)) -> dict[str, Any]:
    """Classes, relationships, gaps and a draft query for a question. Nothing is stored."""
    return suggest(body.question, body.persona)


@router.get("/cq/coverage", response_model=CqCoverageResponse)
def coverage() -> dict[str, Any]:
    return _call(svc.coverage)


@router.post("/cq/run-all", response_model=CqRunAllResponse)
def run_all(request: Request) -> dict[str, Any]:
    return _call(svc.run_all, _actor(request))


@router.get("/cq/{cq_id}", response_model=CqDoc)
def get_cq(cq_id: str = _ID) -> dict[str, Any]:
    return _call(svc.get_cq, cq_id)


@router.put("/cq/{cq_id}", response_model=CqDoc)
def update_cq(request: Request, cq_id: str = _ID, body: svc.CqUpdate = Body(...)) -> dict[str, Any]:
    return _call(svc.update_cq, cq_id, body, _actor(request))


@router.delete("/cq/{cq_id}")
def delete_cq(request: Request, cq_id: str = _ID) -> dict[str, bool]:
    if not _call(svc.delete_cq, cq_id, _actor(request)):
        raise HTTPException(404, {"message": "없는 CQ입니다."})
    return {"deleted": True}


@router.post("/cq/{cq_id}/status", response_model=CqDoc)
def set_status(
    request: Request, cq_id: str = _ID, body: StatusRequest = Body(...)
) -> dict[str, Any]:
    return _call(svc.set_status, cq_id, body.to, _actor(request), body.note)


@router.post("/cq/{cq_id}/comments", response_model=CqDoc)
def add_comment(
    request: Request, cq_id: str = _ID, body: CommentRequest = Body(...)
) -> dict[str, Any]:
    return _call(svc.add_comment, cq_id, body.text, _actor(request))


@router.post("/cq/{cq_id}/run", response_model=CqDoc)
def run_cq(request: Request, cq_id: str = _ID) -> dict[str, Any]:
    return _call(svc.run_cq, cq_id, _actor(request))
