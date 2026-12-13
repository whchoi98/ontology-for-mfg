# api/services/memory.py
"""Facts the chat `memory_save` tool stores, in DynamoDB keyed by (session_id, key).

Not provisioned yet: the table `ontology-mfg-dev-memory` does not exist and the API task
role has no DynamoDB grant (api/CLAUDE.md, Gotchas), so both calls raise and the tool
reports the error to the model. Conversation context does not depend on this (ADR-012)."""

from __future__ import annotations

from datetime import UTC, datetime

from api.aws_clients import dynamodb


def save_fact(session_id: str, key: str, value: str) -> None:
    client = dynamodb()  # cached factory — client creation is not thread-safe
    client.put_item(
        TableName="ontology-mfg-dev-memory",
        Item={
            "session_id": {"S": session_id},
            "key": {"S": key},
            "value": {"S": value},
            "ts": {"S": datetime.now(UTC).isoformat()},
        },
    )


def recall_facts(session_id: str, top_k: int = 10) -> list[dict]:
    client = dynamodb()
    res = client.query(
        TableName="ontology-mfg-dev-memory",
        KeyConditionExpression="session_id = :s",
        ExpressionAttributeValues={":s": {"S": session_id}},
        Limit=top_k,
        ScanIndexForward=False,
    )
    return [{"key": i["key"]["S"], "value": i["value"]["S"]} for i in res.get("Items", [])]
