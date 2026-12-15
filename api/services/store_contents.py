"""Store contents — what GET /api/ops/stores reports.

What the three data stores hold right now: the classes and relationships of the Neptune
graph, the documents of the OpenSearch Serverless index, and the definitions kept in the
Aurora document store. `infra_status` answers "is the resource up"; this answers "what
is in it".

The rules are those of `infra_status`. Each store answers on its own. A read that failed
says why in `error` and leaves its figures empty — a count this page did not get is
`None`, never a zero. The reads run in parallel under one deadline and the result is
kept for `CACHE_TTL_S` per task.

The graph has one more state. When Neptune cannot be asked, the generated dataset (the
records the loader writes into the graph) is counted in its place and the group says so
with `source: "dataset"`, as the rule check does.

Only names, counts and samples leave this module: no endpoint, DSN or ARN, no vector,
and nothing about who wrote a definition.
"""

from __future__ import annotations

import concurrent.futures
import datetime as _dt
import logging
import threading
import time
from collections import Counter
from collections.abc import Callable
from typing import Any, Literal, cast

from pydantic import BaseModel

from api.config import settings
from api.services import cq as cq_svc
from api.services import cypher_guard, infra_status
from api.services import metrics as metric_svc
from api.services.infra_status import ProbeError
from api.services.search import get_search
from api.services.store import StoreUnavailable
from ontology import registry

log = logging.getLogger("mfg.store_contents")

CACHE_TTL_S = 30
# All three stores together. Neptune's HTTP timeout is 30 s, longer than CloudFront's
# origin timeout, so the wait is bounded here and not by the client.
_DEADLINE_S = 12
_SEARCH_TIMEOUT_S = 4
# The index is asked up to eight times, one request after another. A request is sent only
# while it can still end inside the deadline; what was read by then is the answer.
_SEARCH_BUDGET_S = _DEADLINE_S - 1

SAMPLES = 5  # sample documents of the index, recent documents of the store
TEXT_CHARS = 120
NAME_CHARS = 80


# ─── what the page gets ─────────────────────────────────────────────────────


class ClassCount(BaseModel):
    label: str
    ko: str | None = None  # None: a label the registry does not declare
    entry: bool = False
    count: int
    sample_id: str | None = None


class RelationshipCount(BaseModel):
    rel: str
    # The classes the registry lets it join; empty for a type it does not declare.
    sources: list[str] = []
    targets: list[str] = []
    count: int


class GraphContents(BaseModel):
    source: Literal["neptune", "dataset"] | None = None
    # Why the dataset was counted in place of the graph (`source == "dataset"`).
    source_reason: ProbeError | None = None
    nodes: int | None = None
    edges: int | None = None
    classes: list[ClassCount] = []
    relationships: list[RelationshipCount] = []
    error: ProbeError | None = None


class LabelCount(BaseModel):
    label: str
    ko: str | None = None
    count: int


class VectorField(BaseModel):
    field: str
    dimension: int | None = None
    method: str | None = None
    space_type: str | None = None
    engine: str | None = None


class SearchSample(BaseModel):
    id: str | None = None  # the application id (`_source.id`), not the index's `_id`
    label: str | None = None
    name: str | None = None
    text: str | None = None  # at most TEXT_CHARS characters


class SearchContents(BaseModel):
    index: str | None = None
    documents: int | None = None
    # Three more reads of the same index, each with its own reason: the count can
    # answer while the aggregation, the mapping or the samples cannot.
    classes: list[LabelCount] = []
    classes_error: ProbeError | None = None
    vector: VectorField | None = None
    vector_error: ProbeError | None = None
    samples: list[SearchSample] = []
    samples_error: ProbeError | None = None
    error: ProbeError | None = None


class KindCount(BaseModel):
    kind: str
    count: int


class RecentDocument(BaseModel):
    kind: str
    id: str
    name: str
    version: int | None = None
    updated_at: str | None = None  # ISO 8601, UTC


Backend = Literal["postgres", "memory"]


class DocumentContents(BaseModel):
    store: Backend | None = None
    total: int | None = None
    kinds: list[KindCount] = []
    cq_status: dict[str, int] = {}
    recent: list[RecentDocument] = []
    error: ProbeError | None = None


class StoreContents(BaseModel):
    checked_at: str  # ISO 8601, UTC — when the reads ran, not when this copy was served
    cache_ttl_s: int
    graph: GraphContents
    search: SearchContents
    documents: DocumentContents


# ─── a read and its reason ──────────────────────────────────────────────────


def _reason(exc: Exception) -> ProbeError:
    if isinstance(exc, StoreUnavailable):
        return "unreachable"
    return infra_status.reason_of(exc)


def _try[T](what: str, read: Callable[[], T]) -> tuple[T | None, ProbeError | None]:
    """The value `read` returned, or the reason it returned none."""
    try:
        return read(), None
    except Exception as exc:  # a failed read is a state of the page, not a failed request
        reason = _reason(exc)
        if reason != "not_configured":
            log.warning("store contents: %s failed (%s): %s", what, reason, exc)
        return None, reason


def _cut(text: Any, chars: int) -> str | None:
    if text is None:
        return None
    text = " ".join(str(text).split())
    return text if len(text) <= chars else text[: chars - 1] + "…"


def _ko(label: str) -> str | None:
    return registry.node_spec(label).ko if label in registry.labels() else None


# ─── graph ──────────────────────────────────────────────────────────────────

# The loader gives a node exactly one label. Two reads for the classes: the sample id
# is the less certain function (`min` over strings) and must not cost the counts.
_CLASS_COUNTS = "MATCH (n) RETURN labels(n)[0] AS label, count(n) AS c"
_CLASS_SAMPLES = "MATCH (n) RETURN labels(n)[0] AS label, min(n.id) AS sample_id"
_REL_COUNTS = "MATCH ()-[r]->() RETURN type(r) AS rel, count(r) AS c"

_dataset_lock = threading.Lock()
_dataset: tuple[dict[str, int], dict[str, str], dict[str, int]] | None = None


def _dataset_counts() -> tuple[dict[str, int], dict[str, str], dict[str, int]]:
    """Nodes per class, one id per class and edges per type of the generated dataset.
    Building it takes a second or two; only these counts are kept, not the dataset."""
    global _dataset
    with _dataset_lock:
        if _dataset is None:
            from data.load_graph import build_graph, generated_records

            graph = build_graph(records=generated_records())
            _dataset = (
                graph.node_counts(),
                {
                    label: min(str(row["id"]) for row in rows)
                    for label, rows in graph.nodes.items()
                    if rows
                },
                graph.edge_counts(),
            )
        return _dataset


def _graph_contents(
    source: Literal["neptune", "dataset"],
    nodes: dict[str, int],
    samples: dict[str, str],
    rels: dict[str, int],
    *,
    complete: bool = True,
    source_reason: ProbeError | None = None,
) -> GraphContents:
    """One row per registry class and relationship type, then whatever else the source
    holds. A class the source was asked about and has none of is a 0; with a cut
    answer (`complete=False`) a missing row is unknown, so it is left out and there is
    no total."""
    known_labels, known_rels = registry.labels(), registry.rel_types()
    classes = [
        ClassCount(
            label=spec.label,
            ko=spec.ko,
            entry=spec.entry,
            count=nodes.get(spec.label, 0),
            sample_id=samples.get(spec.label),
        )
        for spec in registry.NODES
        if complete or spec.label in nodes
    ]
    classes += [
        ClassCount(label=label, count=count, sample_id=samples.get(label))
        for label, count in nodes.items()
        if label not in known_labels
    ]
    relationships = []
    for rel in known_rels:
        if complete or rel in rels:
            sources, targets = registry.endpoints(rel)
            relationships.append(
                RelationshipCount(rel=rel, sources=sources, targets=targets, count=rels.get(rel, 0))
            )
    relationships += [
        RelationshipCount(rel=rel, count=count)
        for rel, count in rels.items()
        if rel not in known_rels
    ]
    return GraphContents(
        source=source,
        source_reason=source_reason,
        nodes=sum(nodes.values()) if complete else None,
        edges=sum(rels.values()) if complete else None,
        classes=classes,
        relationships=relationships,
    )


def _graph_from_dataset(reason: ProbeError) -> GraphContents:
    counts, _ = _try("generated dataset", _dataset_counts)
    if counts is None:
        # Neither could be counted. The reason shown is the graph's: that is the store
        # the page is about (the dataset's own failure is in the log).
        return GraphContents(error=reason)
    nodes, samples, rels = counts
    return _graph_contents("dataset", nodes, samples, rels, source_reason=reason)


def _unasked(exc: cypher_guard.GraphUnavailable) -> ProbeError:
    if not settings.neptune_endpoint:
        return "not_configured"
    status = getattr(getattr(exc.__cause__, "response", None), "status_code", None)
    return "access_denied" if status in (401, 403) else "unreachable"


def _column(rows: list[dict[str, Any]], key: str, value: str) -> dict[str, Any]:
    return {str(r[key]): r[value] for r in rows if r.get(key) and r.get(value) is not None}


def _graph() -> GraphContents:
    def read() -> GraphContents:
        try:
            counted = cypher_guard.run_readonly(_CLASS_COUNTS)
            related = cypher_guard.run_readonly(_REL_COUNTS)
        except cypher_guard.GraphUnavailable as exc:
            reason = _unasked(exc)
            if reason != "not_configured":
                log.warning("store contents: graph not asked (%s): %s", reason, exc)
            return _graph_from_dataset(reason)
        sampled, _ = _try("graph sample ids", lambda: cypher_guard.run_readonly(_CLASS_SAMPLES))
        return _graph_contents(
            "neptune",
            {k: int(v) for k, v in _column(counted["results"], "label", "c").items()},
            {
                k: str(v)
                for k, v in _column(
                    (sampled or {}).get("results", []), "label", "sample_id"
                ).items()
            },
            {k: int(v) for k, v in _column(related["results"], "rel", "c").items()},
            complete=not (counted.get("truncated") or related.get("truncated")),
        )

    contents, reason = _try("graph", read)
    return contents if contents is not None else GraphContents(error=reason)


def _graph_unanswered(reason: ProbeError) -> GraphContents:
    """The graph read gave nothing. No answer in time is "could not be asked", so the
    dataset stands in; a read that broke is an error and nothing stands in for it."""
    return _graph_from_dataset(reason) if reason == "unreachable" else GraphContents(error=reason)


# ─── search ─────────────────────────────────────────────────────────────────

_SAMPLE_FIELDS = ["id", "label", "name", "text"]  # an allow-list: the vector never leaves


def _label_counts(client: Any, index: str) -> list[LabelCount]:
    body = {"size": 0, "aggs": {"by_label": {"terms": {"field": "label", "size": 50}}}}
    found = client.search(index=index, body=body, request_timeout=_SEARCH_TIMEOUT_S)
    return [
        LabelCount(label=str(b["key"]), ko=_ko(str(b["key"])), count=int(b["doc_count"]))
        for b in found["aggregations"]["by_label"]["buckets"]
    ]


def _vector_field(client: Any, index: str) -> VectorField:
    mapping = client.indices.get_mapping(index=index, request_timeout=_SEARCH_TIMEOUT_S)
    for body in mapping.values():
        for name, prop in ((body.get("mappings") or {}).get("properties") or {}).items():
            if prop.get("type") == "knn_vector":
                method = prop.get("method") or {}
                return VectorField(
                    field=name,
                    dimension=prop.get("dimension"),
                    method=method.get("name"),
                    space_type=method.get("space_type"),
                    engine=method.get("engine"),
                )
    raise infra_status.Skip("not_found")


def _samples(
    client: Any, index: str, labels: list[str], in_time: Callable[[], bool]
) -> list[SearchSample]:
    """One document of each of the largest classes, so the samples show what kinds of
    thing the index holds; without the class counts, the first few documents. Stops
    asking when `in_time` says another request would not end in time."""

    def hits(query: dict[str, Any], size: int) -> list[SearchSample]:
        body = {"size": size, "query": query, "_source": {"includes": _SAMPLE_FIELDS}}
        found = client.search(index=index, body=body, request_timeout=_SEARCH_TIMEOUT_S)
        return [
            SearchSample(
                id=_cut(src.get("id"), NAME_CHARS),
                label=_cut(src.get("label"), NAME_CHARS),
                name=_cut(src.get("name"), NAME_CHARS),
                text=_cut(src.get("text"), TEXT_CHARS),
            )
            for src in (hit.get("_source") or {} for hit in found["hits"]["hits"])
        ]

    if not labels:
        return hits({"match_all": {}}, SAMPLES)
    out: list[SearchSample] = []
    for label in labels[:SAMPLES]:
        if out and not in_time():
            break
        out += hits({"bool": {"filter": [{"terms": {"label": [label]}}]}}, 1)
    return out


def _search() -> SearchContents:
    index = settings.opensearch_index
    base = SearchContents(index=index)
    started = time.monotonic()

    def in_time() -> bool:
        return time.monotonic() - started + _SEARCH_TIMEOUT_S <= _SEARCH_BUDGET_S

    def read[T](what: str, ask: Callable[[], T]) -> tuple[T | None, ProbeError | None]:
        """A secondary read, or `unreachable` when the index answers too slowly for
        one more request: the group would be cut at the deadline and lose its count."""
        if not in_time():
            log.warning("store contents: %s not asked, the index answers too slowly", what)
            return None, "unreachable"
        return _try(what, ask)

    def count() -> tuple[Any, int]:
        if not settings.opensearch_host:
            raise infra_status.Skip("not_configured")
        client = get_search().client
        return client, int(client.count(index=index, request_timeout=_SEARCH_TIMEOUT_S)["count"])

    counted, reason = _try("search index count", count)
    if counted is None:
        return base.model_copy(update={"error": reason})
    client, documents = counted
    classes, classes_error = read("search index classes", lambda: _label_counts(client, index))
    vector, vector_error = read("search index mapping", lambda: _vector_field(client, index))
    samples, samples_error = read(
        "search index samples",
        lambda: _samples(client, index, [c.label for c in classes or []], in_time),
    )
    return base.model_copy(
        update={
            "documents": documents,
            "classes": classes or [],
            "classes_error": classes_error,
            "vector": vector,
            "vector_error": vector_error,
            "samples": samples or [],
            "samples_error": samples_error,
        }
    )


# ─── documents ──────────────────────────────────────────────────────────────

_CQ_STATUSES = ("draft", "review", "approved", "retired")


def _when(doc: dict[str, Any]) -> _dt.datetime:
    try:
        when = _dt.datetime.fromisoformat(str(doc.get("updated_at")))
    except ValueError:
        return _dt.datetime.min.replace(tzinfo=_dt.UTC)
    return when if when.tzinfo else when.replace(tzinfo=_dt.UTC)


def _documents() -> DocumentContents:
    def read() -> DocumentContents:
        # Through the services, not the table: they seed the built-in definitions first,
        # so the counts are the ones /cq and /metrics show.
        kinds = {
            cq_svc.KIND: (cq_svc.list_cqs(), "question"),
            metric_svc.KIND: (metric_svc.list_metrics(), "name"),
        }
        status = Counter(str(doc.get("status") or "") for doc in kinds[cq_svc.KIND][0])
        rows = [
            (_when(doc), kind, str(doc.get("id") or ""), doc, name)
            for kind, (docs, name) in kinds.items()
            for doc in docs
        ]
        rows.sort(key=lambda r: (r[1], r[2]))  # a stable order among equal times
        rows.sort(key=lambda r: r[0], reverse=True)
        return DocumentContents(
            store=cast(Backend, cq_svc.backend()),  # checked by the model
            total=len(rows),
            kinds=[KindCount(kind=kind, count=len(docs)) for kind, (docs, _) in kinds.items()],
            cq_status={
                **{s: status.get(s, 0) for s in _CQ_STATUSES},
                **{s: n for s, n in status.items() if s and s not in _CQ_STATUSES},
            },
            # Field by field: `author`, `owner` and the comments stay in the store.
            recent=[
                RecentDocument(
                    kind=kind,
                    id=doc_id,
                    name=_cut(doc.get(name), NAME_CHARS) or "",
                    version=doc.get("version") if isinstance(doc.get("version"), int) else None,
                    updated_at=str(doc["updated_at"]) if doc.get("updated_at") else None,
                )
                for _, kind, doc_id, doc, name in rows[:SAMPLES]
            ],
        )

    contents, reason = _try("document store", read)
    return contents if contents is not None else DocumentContents(error=reason)


# ─── the page ───────────────────────────────────────────────────────────────

# Field of StoreContents → its read, and what the field holds when the read gave nothing.
_PROBES: dict[str, tuple[Callable[[], BaseModel], Callable[[ProbeError], BaseModel]]] = {
    "graph": (_graph, _graph_unanswered),
    "search": (
        _search,
        lambda reason: SearchContents(index=settings.opensearch_index, error=reason),
    ),
    "documents": (_documents, lambda reason: DocumentContents(error=reason)),
}

_pool = concurrent.futures.ThreadPoolExecutor(
    max_workers=len(_PROBES), thread_name_prefix="store-contents"
)
_cache_lock = threading.Lock()
_cache: tuple[float, StoreContents] | None = None


def _collect() -> StoreContents:
    checked_at = _dt.datetime.now(_dt.UTC)
    futures = {name: _pool.submit(read) for name, (read, _) in _PROBES.items()}
    deadline = time.monotonic() + _DEADLINE_S
    groups: dict[str, BaseModel] = {}
    for name, future in futures.items():
        empty = _PROBES[name][1]
        try:
            groups[name] = future.result(timeout=max(0.0, deadline - time.monotonic()))
        except TimeoutError:
            log.warning("store contents: %s gave no answer within %s s", name, _DEADLINE_S)
            groups[name] = empty("unreachable")
        except Exception:  # a bug in one read must not take the other stores with it
            log.exception("store contents: %s raised", name)
            groups[name] = empty("error")
    return StoreContents(
        checked_at=checked_at.isoformat(timespec="seconds"),
        cache_ttl_s=CACHE_TTL_S,
        **groups,  # type: ignore[arg-type]
    )


def collect() -> StoreContents:
    """Every store, read now or at most `CACHE_TTL_S` ago. One caller reads; a caller
    that arrives meanwhile waits for that result instead of asking the stores again."""
    global _cache
    with _cache_lock:
        if _cache is not None and time.monotonic() - _cache[0] < CACHE_TTL_S:
            return _cache[1]
        contents = _collect()
        _cache = (time.monotonic(), contents)
        return contents


def reset_cache() -> None:
    """Forget the kept result and the dataset counts (tests)."""
    global _cache, _dataset
    with _cache_lock:
        _cache = None
    with _dataset_lock:
        _dataset = None
