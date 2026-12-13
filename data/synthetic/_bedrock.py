"""Bedrock helper for LLM-assisted synthetic data generation.

Mirrors retail's `data/synthetic/_bedrock.py` pattern. Uses Anthropic's tool-use
to enforce structured array output, parsed back into pydantic models by callers.
"""

from __future__ import annotations

import json
import os

import boto3


def array_tool_schema(name: str, description: str, item_schema: dict) -> dict:
    """Build a tool schema that emits a JSON array. Caller defines `item_schema` (per-item shape)."""
    return {
        "name": name,
        "description": description,
        "input_schema": {
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "items": item_schema,
                },
            },
            "required": ["items"],
        },
    }


def call_with_tool(
    *,
    model_id: str,
    system: str,
    user: str,
    tool: dict,
    region: str = "ap-northeast-2",
    max_tokens: int = 8192,
    effort: str | None = None,
) -> list[dict]:
    """Invoke Bedrock with anthropic-style tool-use. Returns the `items` array from the tool input.

    The request is one Claude Sonnet 5.5 accepts: no sampling parameters and `tool_choice: auto`
    (a forced tool or a `temperature` is a 400 there), so the system prompt asks for the tool by
    name. `auto` does not guarantee the call — an empty list means the model answered in text.
    Thinking is on by default on the 5.5 models and counts toward `max_tokens`.

    `effort` (low | medium | high | xhigh | max) is sent only when given: Haiku 4.5 rejects it.

    Caller is responsible for validating each item with their pydantic schema and retrying on
    an empty list or a pydantic ValidationError (typically by reducing batch size).
    """
    client = boto3.client("bedrock-runtime", region_name=region)
    request: dict = {
        "anthropic_version": "bedrock-2023-05-31",
        "max_tokens": max_tokens,
        "system": (
            f"{system}\n\nReturn the result by calling the `{tool['name']}` tool exactly once. "
            "Do not answer in text."
        ),
        "messages": [{"role": "user", "content": user}],
        "tools": [tool],
        "tool_choice": {"type": "auto"},
    }
    if effort:
        request["output_config"] = {"effort": effort}
    body = json.dumps(request)
    resp = client.invoke_model(modelId=model_id, body=body)
    payload = json.loads(resp["body"].read())
    for block in payload.get("content", []):
        if block.get("type") == "tool_use":
            return block["input"]["items"]
    return []


# Global cross-region inference profiles — the same fallbacks as api/config.py, which reads the
# same two variables (tests/data/test_bedrock_helper.py compares them).
DEFAULT_SONNET = os.environ.get("MFG_SONNET_MODEL_ID", "global.anthropic.claude-sonnet-5-5")
DEFAULT_HAIKU = os.environ.get(
    "MFG_HAIKU_MODEL_ID", "global.anthropic.claude-haiku-4-5-20251001-v1:0"
)
