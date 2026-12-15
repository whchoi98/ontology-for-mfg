"""The ontology as it is declared: every class with its properties, every
relationship type with the classes it joins — for the schema page.

Two declarations make up the schema, and this module joins them by field name:

* `ontology/registry.py` — the classes, the relationship rules and the field
  each rule derives its edges from
* `data/schemas.py` — the fields of each class (the generator writes exactly
  these, `tests/api/routers/test_ontology.py` holds it to that)

Nothing here asks the graph. It says what the loader writes for a record, not
how many records are loaded (`/ops/stores` counts those).
"""

from __future__ import annotations

import json
import types
from datetime import date
from functools import lru_cache
from typing import Any, Literal, Union, get_args, get_origin

from pydantic import BaseModel
from pydantic.fields import FieldInfo

import data.schemas as models
from ontology import registry as reg

# How the loader keeps a field (`data.load_graph.node_properties`):
#   node         a scalar, written as a node property when it has a value
#   node_joined  a list the API reads from the node: comma-joined property (and edges)
#   edge         any other list / object: dropped from the node, exists as edges only
FieldStorage = Literal["node", "node_joined", "edge"]

_SCALARS: dict[Any, str] = {str: "str", int: "int", float: "float", bool: "bool", date: "date"}


class FieldRef(BaseModel):
    """A relationship the loader derives from this field."""

    rel: str
    target: str  # the class at the other end
    outgoing: bool  # (this class)-[:rel]->(target) when true, the reverse when false
    kind: reg.EdgeKind


class ClassField(BaseModel):
    name: str
    type: str  # str, int, float, bool, date, list[str], list[SupplyOffer], …
    values: list[str] = []  # allowed values of an enumerated field
    required: bool
    default: str | None = None
    identifier: bool  # holds the application id of the node
    storage: FieldStorage
    refs: list[FieldRef] = []


class OntologyClass(BaseModel):
    label: str
    ko: str
    entry: bool  # a traversal may start here (indexed for search)
    reference: bool  # public reference data, not generated records
    id_field: str
    fields: list[ClassField]


class RelationRule(BaseModel):
    """One `(source)-[:rel]->(target)` derivation: `record.field` holds the id(s) of
    the other end, or for a join equals `join_field` of the other class."""

    source: str
    target: str
    record: str
    field: str
    kind: reg.EdgeKind
    join_field: str = ""


class OntologyRelation(BaseModel):
    rel: str
    ttl: str  # object property name in schema.ttl
    sources: list[str]
    targets: list[str]
    props: list[str]  # properties the loader writes on the edge
    rules: list[RelationRule]


class OntologySchema(BaseModel):
    namespace: str
    class_count: int
    property_count: int
    relation_type_count: int
    relation_count: int  # distinct (source, type, target); one type can join several pairs
    classes: list[OntologyClass]
    relations: list[OntologyRelation]


def _describe(tp: Any) -> tuple[str, list[str], bool, bool]:
    """(type name, allowed values, is a list, holds objects) of a field annotation."""
    origin = get_origin(tp)
    if origin in (Union, types.UnionType):
        args = [a for a in get_args(tp) if a is not type(None)]
        if len(args) == 1:  # `X | None`: the row says whether a value is required
            return _describe(args[0])
        return " | ".join(_describe(a)[0] for a in args), [], False, False
    if origin is Literal:
        literals = get_args(tp)
        kinds = {type(v) for v in literals}
        name = _SCALARS.get(next(iter(kinds)), "str") if len(kinds) == 1 else "str"
        return name, [str(v) for v in literals], False, False
    if origin is list:
        (inner,) = get_args(tp) or (Any,)
        name, values, _, is_object = _describe(inner)
        return f"list[{name}]", values, True, is_object
    if isinstance(tp, type) and issubclass(tp, BaseModel):
        return tp.__name__, [], False, True
    return _SCALARS.get(tp, getattr(tp, "__name__", str(tp))), [], False, False


def _default(info: FieldInfo) -> str | None:
    """A fixed default worth showing.

    Not "no value" (None, an empty list or string), and not one a factory
    computes for each record: that has no single value to show, and
    `info.default` is then pydantic's "undefined" marker, not a value.
    """
    if info.is_required() or info.default_factory is not None:
        return None
    if info.default in (None, "", []):
        return None
    if isinstance(info.default, str):
        return info.default
    return json.dumps(info.default, default=str)


def _field(spec: reg.NodeSpec, name: str, info: FieldInfo) -> ClassField:
    type_name, values, is_list, is_object = _describe(info.annotation)
    storage: FieldStorage = (
        "node_joined"
        if name in spec.serialized_lists
        else "edge" if is_list or is_object else "node"
    )
    return ClassField(
        name=name,
        type=type_name,
        values=values,
        required=info.is_required(),
        default=_default(info),
        identifier=name == spec.id_field,
        storage=storage,
        refs=[
            FieldRef(rel=e.rel, target=e.target, outgoing=not e.reverse, kind=e.kind)
            for e in reg.EDGES
            if e.record == spec.label and e.field == name
        ],
    )


def model_of(label: str) -> type[BaseModel]:
    """The record model of a registry class (same name in `data/schemas.py`)."""
    return getattr(models, label)


def _class(spec: reg.NodeSpec) -> OntologyClass:
    return OntologyClass(
        label=spec.label,
        ko=spec.ko,
        entry=spec.entry,
        reference=spec.is_reference,
        id_field=spec.id_field,
        fields=[_field(spec, n, info) for n, info in model_of(spec.label).model_fields.items()],
    )


def _relation(rel: str) -> OntologyRelation:
    sources, targets = reg.endpoints(rel)
    return OntologyRelation(
        rel=rel,
        ttl=reg.ttl_property(rel),
        sources=sources,
        targets=targets,
        props=reg.edge_props(rel),
        rules=[
            RelationRule(
                source=e.src,
                target=e.dst,
                record=e.record,
                field=e.field,
                kind=e.kind,
                join_field=e.join_field,
            )
            for e in reg.rules_for(rel)
        ],
    )


@lru_cache(maxsize=1)
def schema() -> OntologySchema:
    """The whole schema. Both declarations are import-time constants, so it is built once."""
    classes = [_class(n) for n in reg.NODES]
    rel_types = reg.rel_types()
    return OntologySchema(
        namespace=reg.NAMESPACE,
        class_count=len(classes),
        property_count=sum(len(c.fields) for c in classes),
        relation_type_count=len(rel_types),
        # Two rules can join the same pair (CONNECTS: origin and destination region).
        relation_count=len({(e.src, e.rel, e.dst) for e in reg.EDGES}),
        classes=classes,
        relations=[_relation(r) for r in rel_types],
    )
