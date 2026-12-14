"""`api/services/rule_check.py` — running the ontology rules against Neptune, or
against the generated dataset when the graph cannot be asked."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from api.services import rule_check as rc
from ontology import rules as rl


@pytest.fixture(autouse=True)
def _no_cached_run():
    rc._cache.update(at=0.0, result=None)
    yield
    rc._cache.update(at=0.0, result=None)


def test_every_rule_is_listed_with_its_three_renderings():
    listed = rc.list_rules()
    assert len(listed) == 48
    range_rule = next(r for r in listed if r["id"] == "RANGE-SUPPLIED_BY")
    assert range_rule["cypher"] and range_rule["sparql"] and range_rule["shacl"]
    custom = next(r for r in listed if r["kind"] == "custom")
    assert custom["cypher"] and custom["sparql"] is None and custom["shacl"] is None


def test_without_a_graph_the_rules_run_on_the_generated_dataset_and_say_so():
    with patch("api.services.cypher_guard.get_neptune", side_effect=RuntimeError("no endpoint")):
        out = rc.run_rules()
    assert out["graph"] == "synthetic" and out["_synthetic"] is True
    assert (out["total"], out["pass"], out["fail"], out["warn"], out["skipped"], out["error"]) == (
        48,
        45,
        0,
        1,
        2,
        0,
    )
    warn = next(r for r in out["results"] if r["status"] == "warn")
    assert warn["rule_id"] == "CARD-Component-SUPPLIED_BY-out-MIN2"
    assert warn["violations"] == rl.VIOLATION_LIMIT and warn["more"] is True
    assert len(warn["sample"]) == rc.SAMPLE_ROWS
    # A hand-written rule has no in-memory evaluator: skipped, never passed.
    assert {r["rule_id"] for r in out["results"] if r["status"] == "skipped"} == {
        "BIZ-CRITICAL-INCIDENT-8D",
        "BIZ-ROHS-DECLARED",
    }
    assert rc.last_run() is out


def test_on_neptune_a_rule_with_rows_fails_and_one_bad_query_does_not_stop_the_run():
    import requests

    def run_cypher(cypher, params):
        if "MANUFACTURED_BY" in cypher and "found" in cypher:
            return [{"id": "AMZN-HA-REF-001", "found": 0}]
        if "CRITICAL" in cypher:
            raise requests.HTTPError(response=MagicMock(status_code=400, text="syntax"))
        return []

    client = MagicMock()
    client.run_cypher.side_effect = run_cypher
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        out = rc.run_rules()
    assert out["graph"] == "neptune" and out["_synthetic"] is False
    by_id = {r["rule_id"]: r for r in out["results"]}
    failed = by_id["CARD-Product-MANUFACTURED_BY-out-MIN1"]
    assert failed["status"] == "fail" and failed["violations"] == 1 and failed["more"] is False
    assert failed["sample"] == [{"id": "AMZN-HA-REF-001", "found": 0}]
    assert by_id["BIZ-CRITICAL-INCIDENT-8D"]["status"] == "error"
    assert out["fail"] == 1 and out["error"] == 1 and out["pass"] == 46
    # Every rule was sent as a capped read.
    assert client.run_cypher.call_count == 48
    assert all("LIMIT 51" in call.args[0] for call in client.run_cypher.call_args_list)


def test_a_rule_the_graph_does_not_answer_is_its_own_error_not_a_synthetic_run():
    """After the probe, one timeout or 5xx must not discard the live results."""
    import requests

    def run_cypher(cypher, params):
        if "CRITICAL" in cypher:
            raise requests.HTTPError(response=MagicMock(status_code=500, text="timed out"))
        return []

    client = MagicMock()
    client.run_cypher.side_effect = run_cypher
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        out = rc.run_rules()
    assert out["graph"] == "neptune" and out["_synthetic"] is False
    by_id = {r["rule_id"]: r for r in out["results"]}
    unanswered = by_id["BIZ-CRITICAL-INCIDENT-8D"]
    assert unanswered["status"] == "error" and "neptune 500" in unanswered["detail"]
    assert out["error"] == 1 and out["pass"] == 47
    assert client.run_cypher.call_count == 48


def test_a_probe_the_graph_does_not_answer_moves_the_whole_run_to_the_dataset():
    import requests

    client = MagicMock()
    client.run_cypher.side_effect = requests.ConnectionError("down")
    with patch("api.services.cypher_guard.get_neptune", return_value=client):
        out = rc.run_rules()
    assert out["graph"] == "synthetic" and out["_synthetic"] is True
    assert client.run_cypher.call_count == 1  # the probe only


def test_a_warning_rule_with_rows_warns_instead_of_failing():
    rule = rl.rule("CARD-Component-SUPPLIED_BY-out-MIN2")
    out = rc._outcome(rule, [{"id": "c", "found": 1}] * (rl.VIOLATION_LIMIT + 1), 12)
    assert out["status"] == "warn" and out["violations"] == rl.VIOLATION_LIMIT and out["more"]
    assert out["latency_ms"] == 12
    assert rc._outcome(rule, [])["status"] == "pass"


def test_last_run_expires():
    assert rc.last_run() is None
    rc._cache.update(at=1.0, result={"total": 48})  # long ago
    assert rc.last_run() is None
