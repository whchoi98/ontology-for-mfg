"""Mock-only tests — no generator calls the helper today, so nothing else exercises its request."""

import json
from unittest.mock import MagicMock, patch

from api.config import settings
from data.synthetic import _bedrock
from data.synthetic._bedrock import array_tool_schema, call_with_tool

TOOL = array_tool_schema("emit_x", "x", {"type": "object"})
TOOL_USE = {"type": "tool_use", "name": "emit_x", "input": {"items": [{"id": "X1"}]}}


def _call(mock_boto, content: list[dict], **kwargs) -> tuple[list[dict], dict]:
    """Run call_with_tool against a canned response; returns (items, request body sent)."""
    client = MagicMock()
    mock_boto.return_value = client
    raw = json.dumps({"content": content}).encode()
    client.invoke_model.return_value = {"body": MagicMock(read=lambda: raw)}
    items = call_with_tool(
        model_id=_bedrock.DEFAULT_SONNET, system="You make data.", user="y", tool=TOOL, **kwargs
    )
    return items, json.loads(client.invoke_model.call_args.kwargs["body"])


def test_array_tool_schema_shape():
    schema = array_tool_schema(
        name="emit_products",
        description="Emit list of products",
        item_schema={"type": "object", "properties": {"id": {"type": "string"}}},
    )
    assert schema["name"] == "emit_products"
    assert schema["input_schema"]["type"] == "object"
    assert "items" in schema["input_schema"]["properties"]


@patch("data.synthetic._bedrock.boto3.client")
def test_call_with_tool_parses_response(mock_boto):
    items, _ = _call(mock_boto, [TOOL_USE])

    assert items == [{"id": "X1"}]


@patch("data.synthetic._bedrock.boto3.client")
def test_request_is_one_sonnet_5_5_accepts(mock_boto):
    """Sonnet 5.5 answers a forced tool or a sampling parameter with a 400."""
    _, body = _call(mock_boto, [TOOL_USE])

    assert body["tool_choice"] == {"type": "auto"}
    assert not {"temperature", "top_p", "top_k"} & set(body)
    # `auto` does not force the call, so the prompt has to ask for it by name.
    assert body["system"].startswith("You make data.")
    assert "emit_x" in body["system"]


@patch("data.synthetic._bedrock.boto3.client")
def test_effort_is_sent_only_when_given(mock_boto):
    """Haiku 4.5 rejects the effort parameter, so the default request leaves it out."""
    _, default_body = _call(mock_boto, [TOOL_USE])
    _, low_body = _call(mock_boto, [TOOL_USE], effort="low")

    assert "output_config" not in default_body
    assert low_body["output_config"] == {"effort": "low"}


@patch("data.synthetic._bedrock.boto3.client")
def test_tool_call_is_found_after_a_thinking_block(mock_boto):
    thinking = {"type": "thinking", "thinking": "", "signature": "sig"}

    items, _ = _call(mock_boto, [thinking, TOOL_USE])

    assert items == [{"id": "X1"}]


@patch("data.synthetic._bedrock.boto3.client")
def test_answer_in_text_returns_no_items(mock_boto):
    items, _ = _call(mock_boto, [{"type": "text", "text": "Here are the items: ..."}])

    assert items == []


def test_default_models_are_the_ones_the_api_runs_on():
    """Both read MFG_SONNET_MODEL_ID / MFG_HAIKU_MODEL_ID; the fallbacks drifted apart once."""
    assert _bedrock.DEFAULT_SONNET == settings.sonnet_model
    assert _bedrock.DEFAULT_HAIKU == settings.haiku_model
    assert _bedrock.DEFAULT_HAIKU == "global.anthropic.claude-haiku-5-5"
