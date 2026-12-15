"""The ontology schema — what `ontology/registry.py` and `data/schemas.py` declare,
as one document for the schema page."""

from __future__ import annotations

from fastapi import APIRouter

from api.services import ontology_schema

router = APIRouter(tags=["ontology"])


@router.get("/ontology/schema", response_model=ontology_schema.OntologySchema)
def get_schema() -> ontology_schema.OntologySchema:
    """Every class with its properties (type, whether required, how the loader keeps
    it, which relationship it becomes) and every relationship type with the classes it
    joins. Declared, not counted: the graph is not asked."""
    return ontology_schema.schema()
