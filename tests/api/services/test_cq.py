"""`api/services/cq.py` — competency questions: define, share, verify."""

from __future__ import annotations

from typing import get_args
from unittest.mock import MagicMock, patch

import pytest

from api.services import cq
from api.services.store import Forbidden, NotFound

QUESTION = {
    "question": "이 공장에서 발생한 품질 인시던트는 무엇인가?",
    "persona": "quality",
    "cypher": "MATCH (i:QualityIncident)-[:AT_PLANT]->(p:Plant {id: $plant_id}) RETURN i.id",
    "params": {"plant_id": "AMZN-PLANT-001"},
}


def _graph(rows):
    client = MagicMock()
    client.run_cypher.return_value = rows
    return patch("api.services.cypher_guard.get_neptune", return_value=client)


def _no_graph():
    return patch("api.services.cypher_guard.get_neptune", side_effect=RuntimeError("no endpoint"))


def test_personas_are_the_ones_the_chat_accepts():
    from api.routers import chat

    assert get_args(cq.Persona) == get_args(chat.Persona)


def test_built_in_questions_cover_every_state_of_the_cycle():
    listed = cq.list_cqs()
    assert [d["id"] for d in listed] == [f"CQ-{n:04d}" for n in range(1, 9)]
    assert {d["status"] for d in listed} == {"approved", "review", "draft"}
    # An approved CQ is one the ontology can answer.
    assert all(d["check"]["ok"] for d in listed if d["status"] == "approved")
    # CQ-0008 is a requirement the ontology cannot answer yet.
    last = listed[-1]
    assert last["cypher"] == "" and last["gaps"] and not last["check"]["ok"]


def test_create_assigns_the_next_id_and_starts_as_a_draft():
    created = cq.create_cq(cq.CqInput(**QUESTION), "amy")
    assert created["id"] == "CQ-0009" and created["status"] == "draft"
    assert created["author"] == "amy" and created["version"] == 1
    assert created["check"]["labels"] == ["Plant", "QualityIncident"]
    assert cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"] == "CQ-0010"


def test_a_question_may_run_ahead_of_the_ontology_but_never_write():
    ahead = cq.create_cq(
        cq.CqInput(
            question="창고별 재고는?",
            cypher="MATCH (w:Warehouse)-[:STORES]->(c:Component) RETURN w",
        ),
        "amy",
    )
    assert ahead["check"]["unknown_labels"] == ["Warehouse"]

    with pytest.raises(cq.InvalidCq, match="쓰기 구문"):
        cq.create_cq(cq.CqInput(question="x", cypher="MATCH (c:Component) DETACH DELETE c"), "amy")
    with pytest.raises(cq.InvalidCq, match=r"\$plant_id의 값이 없습니다"):
        cq.create_cq(cq.CqInput(**{**QUESTION, "params": {}}), "amy")
    with pytest.raises(cq.InvalidCq, match="쓰지 않습니다"):
        cq.create_cq(cq.CqInput(**{**QUESTION, "params": {"plant_id": "P", "x": 1}}), "amy")
    with pytest.raises(cq.InvalidCq, match="찾을 문자열"):
        cq.create_cq(cq.CqInput(**QUESTION, expectation={"kind": "contains"}), "amy")


def test_the_review_cycle_follows_the_allowed_transitions():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    with pytest.raises(cq.InvalidCq, match="바꿀 수 없습니다"):
        cq.set_status(cq_id, "approved", "bo")  # a draft is reviewed first

    in_review = cq.set_status(cq_id, "review", "amy", "검토 부탁드립니다")
    assert in_review["status"] == "review"
    assert in_review["comments"][-1] == {
        "by": "amy",
        "at": in_review["comments"][-1]["at"],
        "text": "검토 부탁드립니다",
        "kind": "status",
        "to": "review",
    }

    approved = cq.set_status(cq_id, "approved", "bo")
    assert approved["status"] == "approved" and approved["approved_by"] == "bo"
    assert cq.set_status(cq_id, "retired", "bo")["status"] == "retired"
    assert cq.set_status(cq_id, "draft", "amy")["status"] == "draft"


def test_a_question_without_a_query_cannot_be_reviewed():
    cq_id = cq.create_cq(cq.CqInput(question="재고 회전율은?"), "amy")["id"]
    with pytest.raises(cq.InvalidCq, match="검증 질의가 없는"):
        cq.set_status(cq_id, "review", "amy")


def test_approval_needs_a_passing_ontology_check_and_no_failed_run():
    ahead = cq.create_cq(
        cq.CqInput(question="창고는?", cypher="MATCH (w:Warehouse) RETURN w.id"), "amy"
    )["id"]
    cq.set_status(ahead, "review", "amy")
    with pytest.raises(cq.InvalidCq, match="온톨로지 검사"):
        cq.set_status(ahead, "approved", "bo")

    failing = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    cq.set_status(failing, "review", "amy")
    with _graph([]):
        assert cq.run_cq(failing, "amy")["last_run"]["status"] == "fail"
    with pytest.raises(cq.InvalidCq, match="마지막 검증이 실패"):
        cq.set_status(failing, "approved", "bo")


def test_editing_an_approved_question_sends_it_back_to_review():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    cq.set_status(cq_id, "review", "amy")
    cq.set_status(cq_id, "approved", "bo")

    same = cq.update_cq(cq_id, cq.CqUpdate(**QUESTION, gaps=["교대조"], version=1), "amy")
    assert same["status"] == "approved" and same["version"] == 2  # only a note changed

    changed = cq.update_cq(
        cq_id, cq.CqUpdate(**{**QUESTION, "question": "이 공장의 인시던트 수는?"}, version=2), "amy"
    )
    assert changed["status"] == "review" and changed["comments"][-1]["kind"] == "status"

    with pytest.raises(cq.VersionConflict):
        cq.update_cq(cq_id, cq.CqUpdate(**QUESTION, version=1), "amy")


def test_a_run_belongs_to_the_query_it_ran():
    """An edited query starts unverified: the earlier verdict was about another query."""
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    with _graph([]):
        assert cq.run_cq(cq_id, "amy")["last_run"]["status"] == "fail"

    reworded = cq.update_cq(
        cq_id, cq.CqUpdate(**{**QUESTION, "question": "이 공장의 인시던트는?"}, version=1), "amy"
    )
    assert reworded["last_run"]["status"] == "fail"  # same query, the verdict stands

    fixed = {**QUESTION, "cypher": QUESTION["cypher"].replace("RETURN i.id", "RETURN i.id, p.id")}
    edited = cq.update_cq(cq_id, cq.CqUpdate(**fixed, version=2), "amy")
    assert edited["last_run"] is None and edited["runs"] == []

    # The old failure no longer blocks approval of a query it never ran.
    cq.set_status(cq_id, "review", "amy")
    assert cq.set_status(cq_id, "approved", "bo")["status"] == "approved"


def test_comments_are_kept_in_order():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    cq.add_comment(cq_id, "기대 조건을 1행 이상으로 두면 됩니다.", "bo")
    out = cq.add_comment(cq_id, "반영했습니다.", "amy")
    assert [c["by"] for c in out["comments"]] == ["bo", "amy"]
    assert out["comments"][0]["kind"] == "comment"
    with pytest.raises(NotFound):
        cq.add_comment("CQ-9999", "x", "amy")


@pytest.mark.parametrize(
    ("expectation", "rows", "status"),
    [
        ({"kind": "min_rows", "value": 1}, [{"i.id": "INC-1"}], "pass"),
        ({"kind": "min_rows", "value": 2}, [{"i.id": "INC-1"}], "fail"),
        ({"kind": "max_rows", "value": 0}, [], "pass"),  # "must not exist"
        ({"kind": "max_rows", "value": 0}, [{"i.id": "INC-1"}], "fail"),
        ({"kind": "contains", "text": "inc-2026"}, [{"i.id": "INC-2026-0412"}], "pass"),
        ({"kind": "contains", "text": "RC-"}, [{"i.id": "INC-2026-0412"}], "fail"),
    ],
)
def test_the_data_stage_holds_the_result_against_the_expectation(expectation, rows, status):
    cq_id = cq.create_cq(cq.CqInput(**QUESTION, expectation=expectation), "amy")["id"]
    with _graph(rows):
        run = cq.run_cq(cq_id, "bo")["last_run"]
    assert run["status"] == status and run["stage"] == "data" and run["by"] == "bo"
    assert run["row_count"] == len(rows) and run["sample"] == rows[:3]


def test_a_result_cut_at_the_size_cap_is_judged_on_what_the_graph_returned():
    # 60 rows of ~1 KB: the gateway keeps about half of them (32 KB).
    rows = [{"i.id": f"INC-{n:04d}", "note": "x" * 1000} for n in range(60)]

    def run(expectation):
        cq_id = cq.create_cq(cq.CqInput(**QUESTION, expectation=expectation), "amy")["id"]
        with _graph(rows):
            return cq.run_cq(cq_id, "bo")["last_run"]

    at_least = run({"kind": "min_rows", "value": 50})
    assert at_least["status"] == "pass" and at_least["row_count"] == 60
    assert run({"kind": "max_rows", "value": 40})["status"] == "fail"
    # The last row is past the cut: not finding it proves nothing.
    missed = run({"kind": "contains", "text": "INC-0059"})
    assert missed["status"] == "skipped" and "60행 중" in missed["detail"]
    assert run({"kind": "contains", "text": "INC-0001"})["status"] == "pass"


def test_a_row_bound_the_gateway_cannot_decide_is_not_stored():
    with pytest.raises(cq.InvalidCq) as e:
        cq.create_cq(cq.CqInput(**QUESTION, expectation={"kind": "max_rows", "value": 100}), "amy")
    assert "99" in e.value.problems[0]
    # … also for a requirement saved before it has a query.
    with pytest.raises(cq.InvalidCq):
        cq.create_cq(
            cq.CqInput(question="창고는?", expectation={"kind": "max_rows", "value": 100}), "amy"
        )
    assert cq.create_cq(
        cq.CqInput(**QUESTION, expectation={"kind": "max_rows", "value": 99}), "amy"
    )["id"]
    # "At least 100" is decidable: 100 rows read means 100 or more.
    assert cq.create_cq(
        cq.CqInput(**QUESTION, expectation={"kind": "min_rows", "value": 100}), "amy"
    )["id"]


def test_a_query_the_ontology_cannot_answer_fails_at_the_ontology_stage():
    cq_id = cq.create_cq(
        cq.CqInput(question="창고는?", cypher="MATCH (w:Warehouse) RETURN w.id"), "amy"
    )["id"]
    with patch("api.services.cypher_guard.get_neptune") as neptune:
        run = cq.run_cq(cq_id, "amy")["last_run"]
    assert run["status"] == "fail" and run["stage"] == "ontology" and "Warehouse" in run["detail"]
    neptune.assert_not_called()  # nothing is sent for a query that cannot be answered


def test_without_a_graph_the_data_stage_is_skipped_not_passed():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    with _no_graph():
        run = cq.run_cq(cq_id, "amy")["last_run"]
    assert run["status"] == "skipped" and run["stage"] == "data"
    # A skipped run does not block approval; a failed one does (tested above).
    cq.set_status(cq_id, "review", "amy")
    assert cq.set_status(cq_id, "approved", "bo")["status"] == "approved"


def test_runs_are_kept_newest_first_and_bounded():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    with _graph([{"i.id": "INC-1"}]):
        for _ in range(cq.RUNS_KEPT + 3):
            out = cq.run_cq(cq_id, "amy")
    assert len(out["runs"]) == cq.RUNS_KEPT and out["last_run"] == out["runs"][0]


def test_run_all_verifies_everything_that_is_not_retired():
    cq.set_status("CQ-0007", "retired", "amy")
    with _graph([{"x": "AEC-Q100"}]):
        out = cq.run_all("amy")
    assert out["total"] == 7 and "CQ-0007" not in [d["id"] for d in out["cqs"]]
    assert out["pass"] + out["fail"] + out["skipped"] + out["error"] == 7
    assert out["skipped"] == 1  # CQ-0008 has no query yet


def test_coverage_links_questions_to_classes_relationships_and_gaps():
    cov = cq.coverage()
    assert cov["cq_count"] == 8
    assert cov["classes_total"] == 22 and cov["relations_total"] == 27
    component = next(c for c in cov["classes"] if c["label"] == "Component")
    assert "CQ-0001" in component["cqs"] and component["entry"] and component["ko"] == "부품"
    supplied = next(r for r in cov["relations"] if r["rel"] == "SUPPLIED_BY")
    assert "CQ-0001" in supplied["cqs"] and supplied["src"] and supplied["dst"]
    assert {g["name"] for g in cov["gaps"]} == {"재고", "창고"}
    assert cov["classes_covered"] == sum(1 for c in cov["classes"] if c["cqs"])

    # A class a new question names shows up as a gap until the ontology has it.
    cq.create_cq(cq.CqInput(question="창고는?", cypher="MATCH (w:Warehouse) RETURN w.id"), "amy")
    assert "Warehouse" in {g["name"] for g in cq.coverage()["gaps"]}


def test_delete_removes_a_question_its_author_wrote():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    assert cq.delete_cq(cq_id, "amy") is True
    assert cq.delete_cq(cq_id, "amy") is False
    with pytest.raises(NotFound):
        cq.get_cq(cq_id)


def test_the_definition_belongs_to_its_author_and_review_to_everyone():
    cq_id = cq.create_cq(cq.CqInput(**QUESTION), "amy")["id"]
    with pytest.raises(Forbidden):
        cq.update_cq(cq_id, cq.CqUpdate(**QUESTION, gaps=["교대조"], version=1), "bo")
    with pytest.raises(Forbidden):
        cq.delete_cq(cq_id, "bo")
    assert cq.get_cq(cq_id)["version"] == 1  # nothing was written
    # Reviewing is not editing: anyone signed in may comment, move the status, verify.
    cq.add_comment(cq_id, "기대 조건을 확인해 주세요.", "bo")
    assert cq.set_status(cq_id, "review", "bo")["status"] == "review"
    with _no_graph():
        assert cq.run_cq(cq_id, "bo")["last_run"]["by"] == "bo"


def test_a_seeded_question_is_shared_and_never_deleted():
    # The seed is written once: a deleted one would be gone for everyone.
    with pytest.raises(Forbidden):
        cq.delete_cq("CQ-0008", "amy")
    assert cq.get_cq("CQ-0008")["builtin"]
    # … but anyone may complete it, which is what a requirement waits for.
    seeded = cq.get_cq("CQ-0008")
    edited = cq.update_cq(
        "CQ-0008",
        cq.CqUpdate(question=seeded["question"], gaps=["재고"], version=seeded["version"]),
        "bo",
    )
    assert edited["gaps"] == ["재고"] and edited["updated_by"] == "bo"
