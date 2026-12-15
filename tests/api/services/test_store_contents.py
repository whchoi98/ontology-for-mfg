"""Store contents: what each store reports, why a read has no answer, what stands in for
a graph that cannot be asked, and what never leaves the module. No AWS — the gateway,
the search client and the document services are replaced with stubs."""

from __future__ import annotations

import datetime as dt
import inspect
import json
import threading
from unittest.mock import MagicMock

import pytest
import requests

from api.services import cypher_guard
from api.services import store_contents as sc
from api.services.store import StoreUnavailable
from data.load_search import build_index_mapping
from ontology import registry

INDEX = "mfg-search"
_VECTOR = [0.123456]  # what a hit's `embedding` holds; its digits must not come back
# Stands in for the address a definition's writer is stored under. A placeholder, not a
# value: the test only needs to see that the field is not copied.
_WRITER = "<writer-address>"


@pytest.fixture(autouse=True)
def _fresh(monkeypatch):
    monkeypatch.setattr(sc.settings, "opensearch_index", INDEX)
    sc.reset_cache()
    yield
    sc.reset_cache()


# ─── graph ──────────────────────────────────────────────────────────────────


def _gateway(monkeypatch, *, classes, rels, samples=None, truncated=False):
    """`run_readonly` answering from these rows; returns the statements it was sent."""
    asked: list[str] = []

    def run_readonly(cypher, params=None, **_kwargs):
        asked.append(cypher)
        if cypher == sc._CLASS_COUNTS:
            rows = [{"label": label, "c": c} for label, c in classes.items()]
        elif cypher == sc._REL_COUNTS:
            rows = [{"rel": rel, "c": c} for rel, c in rels.items()]
        else:
            if isinstance(samples, Exception):
                raise samples
            rows = [{"label": label, "sample_id": i} for label, i in (samples or {}).items()]
        out = {"results": rows, "row_count": len(rows), "latency_ms": 1}
        return {**out, "truncated": True} if truncated else out

    monkeypatch.setattr(sc.cypher_guard, "run_readonly", run_readonly)
    return asked


def _unavailable(status: int | None = None) -> cypher_guard.GraphUnavailable:
    exc = cypher_guard.GraphUnavailable("not asked")
    if status is not None:
        response = requests.Response()
        response.status_code = status
        exc.__cause__ = requests.HTTPError(response=response)
    return exc


def _graph_down(monkeypatch, exc: Exception, endpoint: str = "") -> None:
    def run_readonly(*_args, **_kwargs):
        raise exc

    monkeypatch.setattr(sc.cypher_guard, "run_readonly", run_readonly)
    monkeypatch.setattr(sc.settings, "neptune_endpoint", endpoint)


def test_graph_counts_every_registry_class_and_relationship(monkeypatch):
    asked = _gateway(
        monkeypatch,
        classes={"Component": 2958, "Supplier": 100, "Legacy": 3},
        rels={"SUPPLIED_BY": 5000, "OLD_LINK": 7},
        samples={"Component": "AMZN-CMP-MLCC-0001", "Supplier": "SUP-0001"},
    )

    graph = sc._graph()

    assert (graph.source, graph.source_reason, graph.error) == ("neptune", None, None)
    assert (graph.nodes, graph.edges) == (2958 + 100 + 3, 5000 + 7)
    assert asked == [sc._CLASS_COUNTS, sc._REL_COUNTS, sc._CLASS_SAMPLES]

    by_label = {c.label: c for c in graph.classes}
    assert list(by_label)[: len(registry.NODES)] == registry.labels()
    component = by_label["Component"]
    assert (component.ko, component.entry, component.count) == ("부품", True, 2958)
    assert component.sample_id == "AMZN-CMP-MLCC-0001"
    # The graph was asked and has none of this class: a real zero, with no sample.
    assert (by_label["Plant"].count, by_label["Plant"].sample_id) == (0, None)
    # A label the registry does not declare is listed as what it is.
    assert (by_label["Legacy"].ko, by_label["Legacy"].entry, by_label["Legacy"].count) == (
        None,
        False,
        3,
    )

    by_rel = {r.rel: r for r in graph.relationships}
    assert list(by_rel)[: len(registry.rel_types())] == registry.rel_types()
    sources, targets = registry.endpoints("SUPPLIED_BY")
    assert (by_rel["SUPPLIED_BY"].sources, by_rel["SUPPLIED_BY"].targets) == (sources, targets)
    assert by_rel["SUPPLIED_BY"].count == 5000
    assert (by_rel["OLD_LINK"].sources, by_rel["OLD_LINK"].count) == ([], 7)


def test_graph_reads_are_read_only_and_go_through_the_gateway():
    for cypher in (sc._CLASS_COUNTS, sc._CLASS_SAMPLES, sc._REL_COUNTS):
        assert cypher_guard.blocked_clause(cypher) is None
    source = inspect.getsource(sc)
    assert "get_neptune" not in source and "run_cypher" not in source


def test_graph_sample_ids_are_a_read_of_their_own(monkeypatch):
    _gateway(
        monkeypatch,
        classes={"Component": 5},
        rels={"SUPPLIED_BY": 9},
        samples=cypher_guard.QueryError("min() over strings"),
    )

    graph = sc._graph()

    assert (graph.source, graph.nodes, graph.edges, graph.error) == ("neptune", 5, 9, None)
    assert all(c.sample_id is None for c in graph.classes)


def test_graph_answer_that_was_cut_has_no_total_and_no_zero_rows(monkeypatch):
    _gateway(monkeypatch, classes={"Component": 5}, rels={"SUPPLIED_BY": 9}, truncated=True)

    graph = sc._graph()

    assert (graph.nodes, graph.edges, graph.error) == (None, None, None)
    assert [(c.label, c.count) for c in graph.classes] == [("Component", 5)]
    assert [(r.rel, r.count) for r in graph.relationships] == [("SUPPLIED_BY", 9)]


@pytest.mark.parametrize(
    ("endpoint", "status", "reason"),
    [
        ("", None, "not_configured"),
        ("graph.internal.test", None, "unreachable"),
        ("graph.internal.test", 403, "access_denied"),
        ("graph.internal.test", 503, "unreachable"),
    ],
)
def test_graph_that_cannot_be_asked_is_counted_from_the_dataset(
    monkeypatch, endpoint, status, reason
):
    _graph_down(monkeypatch, _unavailable(status), endpoint)
    monkeypatch.setattr(
        sc,
        "_dataset_counts",
        lambda: ({"Component": 4, "Plant": 1}, {"Component": "C-1"}, {"MADE_AT": 4}),
    )

    graph = sc._graph()

    assert (graph.source, graph.source_reason, graph.error) == ("dataset", reason, None)
    assert (graph.nodes, graph.edges) == (5, 4)
    assert {c.label: c.count for c in graph.classes}["Component"] == 4


def test_generated_dataset_has_every_class_and_relationship_type(monkeypatch):
    _graph_down(monkeypatch, _unavailable())

    graph = sc._graph()

    assert graph.source == "dataset"
    assert [c.label for c in graph.classes] == registry.labels()
    assert [r.rel for r in graph.relationships] == registry.rel_types()
    assert all(c.count > 0 and c.sample_id for c in graph.classes)
    assert all(r.count > 0 for r in graph.relationships)
    assert graph.nodes == sum(c.count for c in graph.classes)
    assert graph.edges == sum(r.count for r in graph.relationships)
    assert sum(c.entry for c in graph.classes) == len(registry.entry_labels())


def test_graph_with_no_dataset_either_reports_the_graphs_reason(monkeypatch):
    _graph_down(monkeypatch, _unavailable(), "graph.internal.test")

    def no_dataset():
        raise ImportError("data package not in this image")

    monkeypatch.setattr(sc, "_dataset_counts", no_dataset)

    graph = sc._graph()

    assert (graph.source, graph.error) == (None, "unreachable")
    assert (graph.nodes, graph.edges, graph.classes) == (None, None, [])


def test_graph_that_refuses_the_query_is_an_error_not_the_dataset(monkeypatch):
    _graph_down(monkeypatch, cypher_guard.QueryError("syntax"), "graph.internal.test")
    monkeypatch.setattr(sc, "_dataset_counts", lambda: pytest.fail("the dataset stood in"))

    graph = sc._graph()

    assert (graph.source, graph.error, graph.nodes, graph.classes) == (None, "error", None, [])


# ─── search ─────────────────────────────────────────────────────────────────

_DOCS = [
    {"id": "AMZN-CMP-MLCC-0001", "label": "Component", "name": "MLCC 10uF", "text": "가 " * 200},
    {"id": "AMZN-CMP-MLCC-0002", "label": "Component", "name": "MLCC 22uF", "text": "짧은 글"},
    {"id": "SUP-0001", "label": "Supplier", "name": "한빛전자", "text": "1차 협력사"},
    {"id": "AMZN-PLANT-001", "label": "Plant", "name": "창원 1공장", "text": "KR"},
]


def _client(docs=_DOCS):
    """An opensearch-py client over `docs`. Every hit carries the vector, as if the
    `_source` filter had been ignored — the module must drop it on its own."""
    client = MagicMock()
    client.count.return_value = {"count": len(docs)}
    client.indices.get_mapping.return_value = {
        INDEX: {"mappings": build_index_mapping()["mappings"]}
    }

    def search(index, body, request_timeout):
        assert index == INDEX and request_timeout
        if "aggs" in body:
            labels = [d["label"] for d in docs]
            buckets = [{"key": lb, "doc_count": labels.count(lb)} for lb in dict.fromkeys(labels)]
            buckets.sort(key=lambda b: -b["doc_count"])
            return {"aggregations": {"by_label": {"buckets": buckets}}}
        query = body["query"]
        wanted = None if "match_all" in query else query["bool"]["filter"][0]["terms"]["label"]
        found = [d for d in docs if wanted is None or d["label"] in wanted][: body["size"]]
        return {
            "hits": {
                "hits": [{"_id": "auto", "_source": {**d, "embedding": _VECTOR}} for d in found]
            }
        }

    client.search.side_effect = search
    return client


def _use_index(monkeypatch, client) -> None:
    monkeypatch.setattr(sc.settings, "opensearch_host", "search.internal.test")
    monkeypatch.setattr(sc, "get_search", lambda: MagicMock(client=client))


def _denied() -> Exception:
    return type("AuthorizationException", (Exception,), {})("403")


def test_search_reports_documents_classes_vector_and_samples(monkeypatch):
    client = _client()
    _use_index(monkeypatch, client)

    search = sc._search()

    assert (search.index, search.documents, search.error) == (INDEX, 4, None)
    assert [(c.label, c.ko, c.count) for c in search.classes] == [
        ("Component", "부품", 2),
        ("Supplier", "1차 협력사", 1),
        ("Plant", "공장", 1),
    ]
    # The field the loader declares (data/load_search.py): Titan v2, HNSW, cosine.
    assert search.vector is not None
    assert (search.vector.field, search.vector.dimension) == ("embedding", 1024)
    assert (search.vector.method, search.vector.space_type) == ("hnsw", "cosinesimil")
    # One document of each class, largest first.
    assert [(s.id, s.label) for s in search.samples] == [
        ("AMZN-CMP-MLCC-0001", "Component"),
        ("SUP-0001", "Supplier"),
        ("AMZN-PLANT-001", "Plant"),
    ]
    assert search.samples[0].text is not None and len(search.samples[0].text) == sc.TEXT_CHARS
    assert search.samples[0].text.endswith("…") and search.samples[1].text == "1차 협력사"
    assert (search.classes_error, search.vector_error, search.samples_error) == (None, None, None)


def test_search_never_asks_for_or_returns_the_vector(monkeypatch):
    client = _client()
    _use_index(monkeypatch, client)

    dumped = sc._search().model_dump_json()

    assert str(_VECTOR[0]) not in dumped
    sample_bodies = [
        c.kwargs["body"] for c in client.search.call_args_list if c.kwargs["body"]["size"]
    ]
    assert sample_bodies
    assert all(b["_source"] == {"includes": ["id", "label", "name", "text"]} for b in sample_bodies)


def test_search_not_configured_asks_nothing(monkeypatch):
    monkeypatch.setattr(sc.settings, "opensearch_host", "")
    monkeypatch.setattr(sc, "get_search", lambda: pytest.fail("a client was built"))

    search = sc._search()

    assert (search.index, search.error) == (INDEX, "not_configured")
    assert (search.documents, search.classes, search.vector, search.samples) == (None, [], None, [])


def test_search_count_that_fails_is_the_groups_reason(monkeypatch):
    client = _client()
    client.count.side_effect = _denied()
    _use_index(monkeypatch, client)

    search = sc._search()

    assert (search.error, search.documents) == ("access_denied", None)
    client.search.assert_not_called()
    client.indices.get_mapping.assert_not_called()


def test_search_secondary_reads_fail_on_their_own(monkeypatch):
    client = _client()
    answer = client.search.side_effect

    def search(index, body, request_timeout):
        if "aggs" in body:
            raise _denied()
        return answer(index, body, request_timeout)

    client.search.side_effect = search
    client.indices.get_mapping.return_value = {
        INDEX: {"mappings": {"properties": {"id": {"type": "keyword"}}}}
    }
    _use_index(monkeypatch, client)

    search_ = sc._search()

    assert (search_.error, search_.documents) == (None, 4)
    assert (search_.classes, search_.classes_error) == ([], "access_denied")
    assert (search_.vector, search_.vector_error) == (None, "not_found")
    # Without the class counts the samples are the first few documents.
    assert search_.samples_error is None
    assert [s.id for s in search_.samples] == [d["id"] for d in _DOCS]


class _Clock:
    """`time.monotonic` for the module: every request to the index takes `per_call` s."""

    def __init__(self, client, per_call: float):
        self.now = 0.0
        for ask in (client.count, client.search, client.indices.get_mapping):
            ask.side_effect = self._slow(ask, per_call)

    def _slow(self, ask, per_call: float):
        answer, value = ask.side_effect, ask.return_value

        def call(*args, **kwargs):
            self.now += per_call
            return answer(*args, **kwargs) if answer else value

        return call

    def monotonic(self) -> float:
        return self.now


def test_a_slow_index_keeps_what_it_read_inside_the_deadline(monkeypatch):
    # Up to eight requests of up to 4 s each do not fit the 12 s the page waits. The
    # group must not be cut there as a whole: it would lose the count it had read.
    client = _client()
    clock = _Clock(client, per_call=3.9)
    monkeypatch.setattr(sc, "time", clock)
    _use_index(monkeypatch, client)

    search_ = sc._search()

    assert clock.now < sc._DEADLINE_S
    assert (search_.error, search_.documents) == (None, 4)
    assert len(search_.classes) == 3 and search_.classes_error is None
    # Not asked: one more request could have ended past the deadline.
    assert (search_.vector, search_.vector_error) == (None, "unreachable")
    assert (search_.samples, search_.samples_error) == ([], "unreachable")
    client.indices.get_mapping.assert_not_called()


def test_samples_stop_where_the_time_runs_out(monkeypatch):
    client = _client()
    clock = _Clock(client, per_call=1.6)
    monkeypatch.setattr(sc, "time", clock)
    _use_index(monkeypatch, client)

    search_ = sc._search()

    # count, classes, mapping, then as many samples as still end in time.
    assert clock.now < sc._DEADLINE_S
    assert search_.vector is not None and search_.samples_error is None
    assert [s.label for s in search_.samples] == ["Component", "Supplier"]


def test_an_index_that_answers_quickly_is_asked_everything(monkeypatch):
    client = _client()
    clock = _Clock(client, per_call=0.2)
    monkeypatch.setattr(sc, "time", clock)
    _use_index(monkeypatch, client)

    search_ = sc._search()

    assert search_.vector is not None and len(search_.samples) == 3
    assert (search_.classes_error, search_.vector_error, search_.samples_error) == (None,) * 3


def test_search_samples_that_fail_leave_the_counts(monkeypatch):
    client = _client()
    answer = client.search.side_effect

    def search(index, body, request_timeout):
        if body["size"]:
            raise type("ConnectionTimeout", (Exception,), {})("slow")
        return answer(index, body, request_timeout)

    client.search.side_effect = search
    _use_index(monkeypatch, client)

    search_ = sc._search()

    assert (search_.samples, search_.samples_error) == ([], "unreachable")
    assert search_.documents == 4 and len(search_.classes) == 3 and search_.error is None


# ─── documents ──────────────────────────────────────────────────────────────


def test_documents_counts_what_the_definition_pages_show():
    documents = sc._documents()

    cqs, metrics = sc.cq_svc.list_cqs(), sc.metric_svc.list_metrics()
    assert (documents.store, documents.error) == ("memory", None)
    assert documents.total == len(cqs) + len(metrics)
    assert [(k.kind, k.count) for k in documents.kinds] == [
        ("cq", len(cqs)),
        ("metric", len(metrics)),
    ]
    assert list(documents.cq_status) == ["draft", "review", "approved", "retired"]
    assert sum(documents.cq_status.values()) == len(cqs)
    assert documents.cq_status["approved"] == sum(c["status"] == "approved" for c in cqs)
    assert len(documents.recent) == sc.SAMPLES
    assert all(r.id and r.name and r.version and r.updated_at for r in documents.recent)


def _doc(doc_id: str, updated_at: str, **fields) -> dict:
    return {"id": doc_id, "version": 2, "updated_at": updated_at, **fields}


def test_documents_lists_the_latest_changes_without_their_writers(monkeypatch):
    monkeypatch.setattr(
        sc.cq_svc,
        "list_cqs",
        lambda: [
            _doc("CQ-0001", "2026-12-14T00:00:00Z", question="오래된 질문", status="approved"),
            _doc(
                "CQ-0009",
                "2026-12-15T03:00:00Z",
                question="질 " * 100,
                status="draft",
                author=_WRITER,
                comments=[{"by": _WRITER, "text": "검토 의견"}],
            ),
        ],
    )
    monkeypatch.setattr(
        sc.metric_svc,
        "list_metrics",
        lambda: [
            _doc("otd_rate", "2026-12-15T01:00:00Z", name="납기 준수율", owner=_WRITER),
            _doc("no_time", "", name="시각 없음"),
        ],
    )

    documents = sc._documents()

    assert [(r.kind, r.id) for r in documents.recent] == [
        ("cq", "CQ-0009"),
        ("metric", "otd_rate"),
        ("cq", "CQ-0001"),
        ("metric", "no_time"),
    ]
    assert documents.recent[0].name.endswith("…") and len(documents.recent[0].name) == sc.NAME_CHARS
    assert documents.recent[1].name == "납기 준수율" and documents.recent[1].version == 2
    assert documents.recent[3].updated_at is None
    assert documents.cq_status == {"draft": 1, "review": 0, "approved": 1, "retired": 0}
    dumped = documents.model_dump_json()
    assert _WRITER not in dumped and "검토 의견" not in dumped


def test_documents_store_outage_is_unreachable(monkeypatch):
    def down():
        raise StoreUnavailable("no connection")

    monkeypatch.setattr(sc.cq_svc, "list_cqs", down)

    documents = sc._documents()

    assert (documents.error, documents.store, documents.total) == ("unreachable", None, None)
    assert documents.kinds == [] and documents.recent == []


# ─── the page ───────────────────────────────────────────────────────────────


def _stub_probes(monkeypatch, **override):
    """Every store answers at once; `override` replaces a read."""
    calls = {"n": 0}

    def counted(empty):
        def read():
            calls["n"] += 1
            return empty("error")

        return read

    for name, (_read, empty) in list(sc._PROBES.items()):
        monkeypatch.setitem(sc._PROBES, name, (override.get(name) or counted(empty), empty))
    return calls


def test_collect_reports_the_three_stores(monkeypatch):
    _graph_down(monkeypatch, _unavailable())
    monkeypatch.setattr(sc.settings, "opensearch_host", "")

    contents = sc.collect()

    assert contents.cache_ttl_s == sc.CACHE_TTL_S
    assert dt.datetime.fromisoformat(contents.checked_at).utcoffset() == dt.timedelta(0)
    assert (contents.graph.source, contents.graph.source_reason) == ("dataset", "not_configured")
    assert contents.search.error == "not_configured"
    assert contents.documents.store == "memory"


def test_collect_keeps_the_result_then_reads_again(monkeypatch):
    calls = _stub_probes(monkeypatch)

    first = sc.collect()
    assert sc.collect() is first and calls["n"] == len(sc._PROBES)

    monkeypatch.setattr(sc, "CACHE_TTL_S", 0)  # the kept result is now too old
    assert sc.collect() is not first and calls["n"] == 2 * len(sc._PROBES)


def test_a_read_that_raises_leaves_the_other_stores(monkeypatch):
    def broken():
        raise RuntimeError("bug in a read")

    _stub_probes(monkeypatch, graph=broken, documents=lambda: sc.DocumentContents(store="memory"))
    monkeypatch.setattr(sc, "_dataset_counts", lambda: pytest.fail("the dataset stood in"))

    contents = sc.collect()

    assert (contents.graph.error, contents.graph.source) == ("error", None)
    assert contents.documents.error is None and contents.documents.store == "memory"


def test_a_store_past_the_deadline_is_unreachable_and_the_dataset_stands_in(monkeypatch):
    release = threading.Event()

    def stuck_graph():
        release.wait(5)
        return sc.GraphContents()

    def stuck_search():
        release.wait(5)
        return sc.SearchContents()

    _stub_probes(
        monkeypatch,
        graph=stuck_graph,
        search=stuck_search,
        documents=lambda: sc.DocumentContents(store="memory"),
    )
    monkeypatch.setattr(sc, "_DEADLINE_S", 0.05)
    monkeypatch.setattr(sc, "_dataset_counts", lambda: ({"Plant": 2}, {}, {"MADE_AT": 1}))
    try:
        contents = sc.collect()
    finally:
        release.set()

    assert (contents.graph.source, contents.graph.source_reason) == ("dataset", "unreachable")
    assert (contents.graph.nodes, contents.graph.error) == (2, None)
    assert (contents.search.error, contents.search.index) == ("unreachable", INDEX)
    assert contents.documents.error is None


def test_only_names_counts_and_samples_leave(monkeypatch):
    _gateway(monkeypatch, classes={"Component": 2}, rels={"SUPPLIED_BY": 1})
    monkeypatch.setattr(sc.settings, "neptune_endpoint", "graph.internal.test")
    _use_index(monkeypatch, _client())
    monkeypatch.setattr(
        sc.cq_svc,
        "list_cqs",
        lambda: [_doc("CQ-0001", "2026-12-15T00:00:00Z", question="질문", author=_WRITER)],
    )

    dumped = json.dumps(sc.collect().model_dump(), ensure_ascii=False)

    for kept_inside in ("graph.internal.test", "search.internal.test", _WRITER, str(_VECTOR[0])):
        assert kept_inside not in dumped
    assert '"field": "embedding"' in dumped  # the name of the vector field, not the vector
