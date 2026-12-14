"""`api/services/cypher_guard.py` — the read-only path every saved or model-written
query takes (ADR-002). The deny-list cases themselves are in
tests/api/routers/test_chat_tools.py; these cover the report and the runner."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest
import requests
from botocore.exceptions import NoCredentialsError

from api.services import cypher_guard as cg

READ = "MATCH (c:Component {id: $id})-[:SUPPLIED_BY]->(s:Supplier) RETURN s.id"


def test_analyze_reports_a_read_the_registry_can_answer():
    report = cg.analyze(READ)
    assert report["ok"] and report["read_only"] and not report["empty"]
    assert report["labels"] == ["Component", "Supplier"]
    assert report["rels"] == ["SUPPLIED_BY"]
    assert report["params"] == ["id"]


def test_analyze_flags_a_write_and_unknown_names_separately():
    write = cg.analyze("MATCH (c:Component) SET c.x = 1 RETURN c")
    assert not write["ok"] and not write["read_only"] and write["blocked_clause"] == "SET"

    unknown = cg.analyze("MATCH (w:Warehouse) RETURN w")
    assert not unknown["ok"] and unknown["read_only"]
    assert unknown["unknown_labels"] == ["Warehouse"]


def test_analyze_of_nothing_is_empty_not_ok():
    report = cg.analyze("   ")
    assert report["empty"] and not report["ok"] and report["read_only"]


def test_a_write_is_refused_before_the_graph_is_asked():
    with patch("api.services.cypher_guard.get_neptune") as neptune:
        with pytest.raises(cg.ReadOnlyViolation) as e:
            cg.run_readonly("MATCH (n) DETACH DELETE n")
    assert e.value.clause == "DETACH DELETE"
    neptune.assert_not_called()


def test_run_caps_rows_passes_params_and_times_the_query():
    client = MagicMock()
    client.run_cypher.return_value = [{"s.id": "AMZN-SUP1-001"}]
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        out = cg.run_readonly(READ, {"id": "AMZN-CMP-IC-00001"}, max_rows=7)
    sent, params = client.run_cypher.call_args.args
    assert sent.endswith("LIMIT 7")
    assert params == {"id": "AMZN-CMP-IC-00001"}
    assert out["results"] == [{"s.id": "AMZN-SUP1-001"}] and out["row_count"] == 1
    assert isinstance(out["latency_ms"], int)


@pytest.mark.parametrize(
    ("params", "expected"),
    [
        ({"top_n": 5}, "LIMIT 5"),  # a metric's "top N" is honoured
        ({"top_n": 500}, "LIMIT 100"),  # … never above the cap
        ({"top_n": -3}, "LIMIT 0"),
        ({"top_n": "5"}, "LIMIT 100"),  # not a whole number: the cap
        ({"top_n": True}, "LIMIT 100"),
        ({}, "LIMIT 100"),
        (None, "LIMIT 100"),
    ],
)
def test_a_trailing_limit_parameter_is_bound_but_never_above_the_cap(params, expected):
    query = "MATCH (s:Supplier) RETURN s.id ORDER BY s.otd_rate DESC LIMIT $top_n"
    assert cg.cap_rows(query, 100, params).endswith(expected)
    client = MagicMock()
    client.run_cypher.return_value = []
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        cg.run_readonly(query, params)
    assert client.run_cypher.call_args.args[0].endswith(expected)


def test_an_unconfigured_graph_is_unavailable_not_an_empty_result():
    with patch("api.services.cypher_guard.get_neptune", side_effect=RuntimeError("no endpoint")):
        with pytest.raises(cg.GraphUnavailable):
            cg.run_readonly(READ, {"id": "x"})


def _http_error(status: int) -> requests.HTTPError:
    response = MagicMock(status_code=status, text='{"code": "MalformedQueryException"}')
    return requests.HTTPError(response=response)


@pytest.mark.parametrize(
    ("raised", "expected"),
    [
        (_http_error(400), cg.QueryError),  # Neptune read the query and refused it
        (_http_error(500), cg.GraphUnavailable),
        (requests.ConnectionError("down"), cg.GraphUnavailable),
        (requests.Timeout("slow"), cg.GraphUnavailable),
        # About the caller, not the query: IAM said no, or the request was throttled.
        (_http_error(403), cg.GraphUnavailable),
        (_http_error(429), cg.GraphUnavailable),
        # The client signs inside the call, so missing credentials surface there.
        (RuntimeError("no AWS credentials for Neptune SigV4"), cg.GraphUnavailable),
        (NoCredentialsError(), cg.GraphUnavailable),
    ],
)
def test_neptune_failures_are_split_into_bad_query_and_unavailable(raised, expected):
    client = MagicMock()
    client.run_cypher.side_effect = raised
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        with pytest.raises(expected):
            cg.run_readonly(READ, {"id": "x"})


def test_an_empty_query_is_a_query_error():
    with pytest.raises(cg.QueryError):
        cg.run_readonly("  ")
