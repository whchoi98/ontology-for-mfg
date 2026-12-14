# tests/api/services/test_eight_d_writer.py
from unittest.mock import patch

import pytest

from api.services.eight_d_writer import draft_eight_d


@patch("api.services.eight_d_writer.bedrock_runtime")
def test_draft_returns_8_sections(mock_br):
    """Writer uses Bedrock Converse with tool-use enforcement (ADR-001).
    Mock returns a converse-shaped response carrying a `toolUse` block
    with the 8 required D-section fields."""
    mock_br.return_value.converse.return_value = {
        "output": {
            "message": {
                "content": [
                    {
                        "toolUse": {
                            "name": "emit_eight_d",
                            "input": {
                                "d1_team": "Q",
                                "d2_problem": "crack",
                                "d3_containment": "halt",
                                "d4_root_cause": "profile",
                                "d5_corrective": "AQL",
                                "d6_implemented": "plant",
                                "d7_prevention": "SPC",
                                "d8_closure": "closed",
                            },
                        }
                    }
                ]
            }
        },
        "stopReason": "tool_use",
    }
    out = draft_eight_d(
        incident_title="BGA crack",
        incident_desc="ball crack",
        similar_reports=[],
        standards=["JESD22"],
    )
    assert all(
        k in out
        for k in (
            "d1_team",
            "d2_problem",
            "d3_containment",
            "d4_root_cause",
            "d5_corrective",
            "d6_implemented",
            "d7_prevention",
            "d8_closure",
        )
    )


@patch("api.services.eight_d_writer.bedrock_runtime")
def test_request_is_one_both_haiku_generations_accept(mock_br):
    """No `temperature` (Haiku 5.5 rejects it), thinking off so `maxTokens` is all
    output, room for the eight sections as Haiku 5.5 writes them, and the forced tool
    choice the 8 required fields depend on."""
    mock_br.return_value.converse.return_value = {
        "output": {"message": {"content": [{"toolUse": {"name": "emit_eight_d", "input": {}}}]}},
        "stopReason": "tool_use",
    }
    draft_eight_d(incident_title="BGA crack", incident_desc="x", similar_reports=[], standards=[])
    kwargs = mock_br.return_value.converse.call_args.kwargs
    assert kwargs["inferenceConfig"] == {"maxTokens": 3000}
    assert kwargs["additionalModelRequestFields"] == {"thinking": {"type": "disabled"}}
    assert kwargs["toolConfig"]["toolChoice"] == {"tool": {"name": "emit_eight_d"}}


@patch("api.services.eight_d_writer.bedrock_runtime")
def test_a_report_cut_off_at_max_tokens_is_an_error(mock_br):
    """Haiku 5.5 reached the old 1500 cap mid-report and D7 / D8 came back empty. The
    router's fallback is labelled as one; a half-written report is not."""
    mock_br.return_value.converse.return_value = {
        "output": {
            "message": {
                "content": [{"toolUse": {"name": "emit_eight_d", "input": {"d1_team": "Q"}}}]
            }
        },
        "stopReason": "max_tokens",
    }
    with pytest.raises(RuntimeError, match="maxTokens"):
        draft_eight_d(
            incident_title="BGA crack", incident_desc="x", similar_reports=[], standards=[]
        )
