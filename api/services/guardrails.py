# api/services/guardrails.py
"""Bedrock Guardrails — apply to LLM input or output."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from api.aws_clients import bedrock_runtime
from api.config import settings

# ApplyGuardrail bills per 1k-char text unit. Text longer than one call's worth is
# checked chunk by chunk — never truncated, or everything past the cut would reach the
# model (or the user) unscreened. Chunks overlap so a phrase on a boundary is seen whole.
_CHUNK_CHARS = 20_000
_CHUNK_OVERLAP = 200


@dataclass(frozen=True)
class GuardrailVerdict:
    blocked: bool
    hits: tuple[str, ...] = ()  # blocking topic names / content-filter types
    message: str = ""  # the guardrail's configured blocked-messaging text
    detected: tuple[str, ...] = ()  # 'detect'-mode policies that matched (action NONE)


def apply_guardrail(
    text: str,
    guardrail_id: str | None = None,
    source: Literal["INPUT", "OUTPUT"] = "OUTPUT",
    guardrail_version: str = "DRAFT",
) -> dict:
    gid = guardrail_id or settings.bedrock_guardrail_id
    resp = bedrock_runtime().apply_guardrail(
        guardrailIdentifier=gid,
        guardrailVersion=guardrail_version,
        source=source,
        content=[{"text": {"text": text}}],
    )
    return resp


def _chunks(text: str) -> list[str]:
    if len(text) <= _CHUNK_CHARS:
        return [text]
    step = _CHUNK_CHARS - _CHUNK_OVERLAP
    return [text[i : i + _CHUNK_CHARS] for i in range(0, len(text) - _CHUNK_OVERLAP, step)]


def _assess(text: str, source: Literal["INPUT", "OUTPUT"]) -> GuardrailVerdict:
    resp = apply_guardrail(
        text, source=source, guardrail_version=settings.bedrock_guardrail_version
    )
    hits: list[str] = []
    detected: list[str] = []
    for a in resp.get("assessments", []):
        policies = [
            (t["name"], t.get("action", "BLOCKED"))
            for t in a.get("topicPolicy", {}).get("topics", [])
        ]
        policies += [
            (f["type"], f.get("action", "BLOCKED"))
            for f in a.get("contentPolicy", {}).get("filters", [])
        ]
        for name, action in policies:
            (hits if action == "BLOCKED" else detected).append(name)
    if resp.get("action") != "GUARDRAIL_INTERVENED":
        return GuardrailVerdict(blocked=False, detected=tuple(dict.fromkeys(detected)))
    message = next((o["text"] for o in resp.get("outputs", []) if o.get("text")), "")
    return GuardrailVerdict(
        blocked=True,
        hits=tuple(dict.fromkeys(hits)),
        message=message,
        detected=tuple(dict.fromkeys(detected)),
    )


def check(text: str, source: Literal["INPUT", "OUTPUT"]) -> GuardrailVerdict:
    """Run the configured guardrail on all of `text`; raises on API failure (caller decides).

    Blocked as soon as one chunk is blocked; `detected` is the union over the chunks seen."""
    detected: list[str] = []
    for chunk in _chunks(text):
        verdict = _assess(chunk, source)
        detected.extend(verdict.detected)
        if verdict.blocked:
            return GuardrailVerdict(
                blocked=True,
                hits=verdict.hits,
                message=verdict.message,
                detected=tuple(dict.fromkeys(detected)),
            )
    return GuardrailVerdict(blocked=False, detected=tuple(dict.fromkeys(detected)))
