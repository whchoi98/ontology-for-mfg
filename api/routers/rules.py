"""Ontology rules — the checks declared in `ontology/rules.py`, each with its
openCypher, SPARQL and SHACL form, and the result of running them."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter

from api.schemas import RuleRunResponse, RulesResponse
from api.services import rule_check

router = APIRouter(tags=["rules"])


@router.get("/rules", response_model=RulesResponse)
def list_rules() -> dict[str, Any]:
    items = rule_check.list_rules()
    return {"rules": items, "count": len(items), "last_run": rule_check.last_run()}


@router.post("/rules/run", response_model=RuleRunResponse)
def run_rules() -> dict[str, Any]:
    return rule_check.run_rules()
