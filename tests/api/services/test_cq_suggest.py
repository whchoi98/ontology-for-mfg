"""`api/services/cq_suggest.py` — mapping a competency question onto the ontology.
The model is never called here: one route is mocked, the other is deterministic."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from api.services import cq_suggest as cs
from ontology import registry


def _model_says(payload: dict):
    client = MagicMock()
    client.converse.return_value = {
        "stopReason": "tool_use",
        "output": {
            "message": {"content": [{"toolUse": {"name": "emit_mapping", "input": payload}}]}
        },
    }
    return patch("api.services.cq_suggest.bedrock_runtime", return_value=client), client


def _model_down():
    return patch("api.services.cq_suggest.bedrock_runtime", side_effect=RuntimeError("no creds"))


# ─── rule-based route ──────────────────────────────────────────────────────


def test_terms_are_found_in_order_and_the_longest_one_wins():
    table = {"SubSupplier": ("2차 협력사",), "Supplier": ("협력사", "supplier"), "Plant": ("공장",)}
    assert cs._find_terms("공장에 납품하는 2차 협력사", table) == ["Plant", "SubSupplier"]
    # A Latin term has to start a word: "po" is not in "component".
    assert cs._find_terms("component", {"PurchaseOrder": ("po",)}) == []
    assert cs._find_terms("AEC-Q100 표준", {"Standard": ("aec-q",)}) == ["Standard"]


def test_connect_joins_classes_along_registry_relationships():
    triples = cs.connect(["Component", "Region"])
    assert triples, "Component and Region are connected in the registry"
    declared = {(e.src, e.rel, e.dst) for e in registry.EDGES}
    assert set(triples) <= declared
    ends = {end for s, _, d in triples for end in (s, d)}
    assert {"Component", "Region"} <= ends
    assert cs.connect([]) == [] and cs.connect(["Component"]) == []


def test_the_draft_query_is_a_read_the_ontology_can_answer():
    labels = ["Component", "Supplier", "Region"]
    cypher = cs.draft_cypher(labels, cs.connect(labels))
    report = cs.cypher_guard.analyze(cypher)
    assert report["ok"], report
    assert set(labels) <= set(report["labels"])
    assert cypher.rstrip().endswith("LIMIT 20")
    assert cs.draft_cypher([], []) == ""


def test_without_the_model_the_suggestion_comes_from_the_rules():
    with _model_down():
        out = cs.suggest("이 부품을 공급하는 협력사는 어느 지역에 있는가?", "buyer")
    assert out["source"] == "rules"
    labels = [c["label"] for c in out["classes"]]
    assert {"Component", "Supplier", "Region"} <= set(labels)
    assert all(c["ko"] and c["group"] for c in out["classes"])
    assert out["entry_class"] in registry.entry_labels()
    assert {"src": "Component", "rel": "SUPPLIED_BY", "dst": "Supplier"} in out["relations"]
    assert out["check"]["ok"] and out["cypher"]


def test_a_concept_the_ontology_lacks_is_reported_as_a_gap():
    with _model_down():
        out = cs.suggest("창고별 재고 수량은 얼마인가?")
    assert out["source"] == "rules"
    assert {"재고", "창고"} & set(out["gaps"])


# ─── model route ───────────────────────────────────────────────────────────


def test_the_model_answer_is_checked_against_the_registry():
    patcher, client = _model_says(
        {
            "classes": [
                {"label": "Component", "reason": "질문의 대상"},
                {"label": "Supplier", "reason": "공급 주체"},
                {"label": "Warehouse", "reason": "재고 위치"},  # not in the ontology
            ],
            "relations": ["SUPPLIED_BY", "STORED_IN"],
            "entry_class": "Component",
            "gaps": ["재고"],
            "cypher": "MATCH (c:Component {id: $component_id})-[:SUPPLIED_BY]->(s:Supplier) RETURN s.id",
            "params": {"component_id": "AMZN-CMP-IC-00001", "unused": "x"},
        }
    )
    with patcher:
        out = cs.suggest("이 부품의 협력사와 창고 재고는?", "buyer")
    assert out["source"] == "model"
    assert [c["label"] for c in out["classes"]] == ["Component", "Supplier"]
    assert out["classes"][0]["reason"] == "질문의 대상"
    assert out["gaps"] == ["재고", "Warehouse", "STORED_IN"]
    assert out["relations"] == [{"src": "Component", "rel": "SUPPLIED_BY", "dst": "Supplier"}]
    assert out["entry_class"] == "Component"
    assert out["params"] == {"component_id": "AMZN-CMP-IC-00001"}  # only what the query uses
    assert out["check"]["ok"]
    # Forced tool call on the Haiku tier, and no sampling parameters.
    kwargs = client.converse.call_args.kwargs
    assert kwargs["modelId"] == cs.settings.haiku_model
    assert kwargs["toolConfig"]["toolChoice"] == {"tool": {"name": "emit_mapping"}}
    assert set(kwargs["inferenceConfig"]) == {"maxTokens"}
    assert kwargs["additionalModelRequestFields"] == {"thinking": {"type": "disabled"}}


def test_a_write_is_never_offered_as_a_draft():
    patcher, _ = _model_says(
        {
            "classes": [{"label": "Component", "reason": ""}],
            "cypher": "MATCH (c:Component) SET c.reviewed = true RETURN c",
        }
    )
    with patcher:
        out = cs.suggest("부품을 검토 완료로 표시하려면?")
    assert out["cypher"] == "" and out["check"]["empty"]
    assert [c["label"] for c in out["classes"]] == ["Component"]


def test_classes_the_draft_query_names_join_the_suggestion():
    patcher, _ = _model_says(
        {
            "classes": [{"label": "Plant", "reason": ""}],
            "entry_class": "Telemetry",  # not an entry class: replaced
            "cypher": "MATCH (t:Telemetry)-[:FROM]->(p:Plant {id: $plant_id}) RETURN t.sensor_id",
            "params": {"plant_id": "AMZN-PLANT-001"},
        }
    )
    with patcher:
        out = cs.suggest("이 공장의 센서는?")
    assert [c["label"] for c in out["classes"]] == ["Plant", "Telemetry"]
    assert out["entry_class"] == "Plant"
    assert out["relations"] == [{"src": "Telemetry", "rel": "FROM", "dst": "Plant"}]


def test_an_empty_model_answer_falls_back_to_the_rules():
    patcher, _ = _model_says({"classes": [], "gaps": []})
    with patcher:
        out = cs.suggest("부품을 공급하는 협력사는?")
    assert out["source"] == "rules" and out["classes"]


# ─── guardrail (ADR-011) ───────────────────────────────────────────────────


def test_a_question_the_guardrail_blocks_never_reaches_the_model():
    from api.services.guardrails import GuardrailVerdict

    patcher, client = _model_says({"classes": [{"label": "Supplier", "reason": "x"}]})
    blocked = GuardrailVerdict(blocked=True, hits=("CompetitorIntel",))
    with patcher, patch("api.services.cq_suggest.check_guardrail", return_value=blocked) as check:
        out = cs.suggest("부품을 공급하는 협력사는?")
    check.assert_called_once_with("부품을 공급하는 협력사는?", "INPUT")
    client.converse.assert_not_called()
    assert out["source"] == "rules" and out["guardrail_blocked"] is True
    assert out["classes"], "the rule-based route still answers"


def test_a_guardrail_that_cannot_be_asked_fails_open():
    patcher, client = _model_says(
        {
            "classes": [{"label": "Supplier", "reason": "x"}],
            "relations": [],
            "entry_class": "Supplier",
            "gaps": [],
            "cypher": "",
            "params": {},
        }
    )
    with (
        patcher,
        patch("api.services.cq_suggest.check_guardrail", side_effect=RuntimeError("throttled")),
    ):
        out = cs.suggest("협력사 목록")
    client.converse.assert_called_once()
    assert out["source"] == "model" and out["guardrail_blocked"] is False
