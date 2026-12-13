"""The labeller's Bedrock request must be one Claude Haiku 5.5 accepts.

`label_all` turns a failed call into the default "Community N" label, so a request the
model rejects would not fail the run — it would quietly relabel every community.
"""

from unittest.mock import MagicMock

from scripts import label_communities as lc

PAYLOAD = {
    "cid": 7,
    "node_count": 14,
    "labels": ["AgentRunner", "run_stream"],
    "files": ["api/services/agent.py"],
}
REASONING = {"reasoningContent": {"reasoningText": {"text": "", "signature": "sig"}}}


def _client(content: list[dict]) -> MagicMock:
    client = MagicMock()
    client.converse.return_value = {"output": {"message": {"content": content}}}
    return client


def test_model_is_the_global_haiku_5_5_profile():
    assert lc.MODEL_ID == "global.anthropic.claude-haiku-5-5"


def test_request_has_no_sampling_parameters_and_leaves_room_for_thinking():
    client = _client([{"text": "에이전트 실행기"}])

    lc.call_bedrock(client, PAYLOAD)

    kwargs = client.converse.call_args.kwargs
    assert kwargs["modelId"] == lc.MODEL_ID
    # Haiku 5.5 answers `temperature` / `topP` with a ValidationException.
    assert set(kwargs["inferenceConfig"]) == {"maxTokens"}
    # Thinking is on by default and counts toward maxTokens.
    assert kwargs["inferenceConfig"]["maxTokens"] >= 1024
    assert kwargs["additionalModelRequestFields"] == {"output_config": {"effort": "low"}}


def test_label_is_read_from_the_text_block_after_a_reasoning_block():
    client = _client([REASONING, {"text": '"에이전트 실행기".'}])

    assert lc.call_bedrock(client, PAYLOAD) == "에이전트 실행기"


def test_answer_without_text_falls_back_to_the_community_id():
    client = _client([REASONING])

    assert lc.call_bedrock(client, PAYLOAD) == "Community 7"
