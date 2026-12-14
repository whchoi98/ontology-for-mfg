# ADR-001 — Bedrock model routing: Sonnet for chat (4.6 → 5.5 in v0.6.0), Haiku for structured writers (4.5 → 5.5 on 2026-12-14)

- **Status**: Accepted — amended 2026-10-24 (v0.6.0: chat tier → Sonnet 5.5), 2026-12-13 (labeller → Haiku 5.5) and 2026-12-14 (API Haiku tier → Haiku 5.5)
- **Date**: 2026-05-09
- **Related commit**: `e42810a`

> **v0.6.0 amendment** — the workload split stands, but the chat tier is
> now `global.anthropic.claude-sonnet-5-5` (global profile only) with
> `MFG_SONNET_EFFORT` (default `low`) instead of a temperature, and
> `maxTokens` 8192 because thinking counts toward it. `/api/insights` does
> not call Bedrock (template summary over Neptune aggregates). The Haiku 4.5
> tier also serves the `/chat` follow-up generator. Sections below are the
> original 2026-05-09 record.
>
> **2026-12-13 amendment** — `scripts/label_communities.py` moved to
> `global.anthropic.claude-haiku-5-5` (effort `low`, no `temperature`). The
> API's Haiku tier (8D writer, follow-ups) is unchanged on Haiku 4.5. Every
> Claude model id the code uses is a `global.*` inference profile.
>
> **2026-12-14 amendment** — the API's Haiku tier (8D writer, follow-ups,
> CQ suggestion) moved to `global.anthropic.claude-haiku-5-5`. The split
> stands; the request changed: no `temperature`, thinking off
> (`config.HAIKU_REQUEST_FIELDS`), 8D `maxTokens` 1500 → 3000. Measured on
> bedrock-runtime that day: follow-ups ~1.1 s, 8D 9.0–10.4 s with all 8
> sections, CQ suggestion ~2.3 s. Haiku 4.5 accepts the same request, so
> `MFG_HAIKU_MODEL_ID` alone rolls back.

## Context

The 8D writer (`api/services/eight_d_writer.py`) initially used
`global.anthropic.claude-sonnet-4-6` with `maxTokens=3000` and tool-use
enforcement on 8 required Korean string fields. Every call exceeded the
25s in-process budget, so the deterministic fallback fired every time.
CloudWatch logs showed the Bedrock call alone taking 30–40s consistently.

Meanwhile chat / insights need long-form Korean reasoning + multi-round
tool calls; that workload is genuinely a Sonnet workload.

## Decision

Split the Bedrock model surface by workload:

- **Sonnet 4.6** — `/api/chat` (B), `/api/insights` (C), the
  `AgentRunner` tool-use orchestrator
- **Haiku 4.5** — `/api/eight-d` writer (J), `scripts/label_communities.py`
  (graphify community labelling)

Both are CRIP ids, overridable via `MFG_SONNET_MODEL_ID` and
`MFG_HAIKU_MODEL_ID` env vars (`api/config.py`).

## Alternatives Considered

| Option | Pros | Cons | Why not |
|--------|------|------|---------|
| Sonnet everywhere + bump CloudFront origin timeout 30s→60s | Single model, no routing logic | Slow path penalty for users; 504s only shifted, not eliminated; 8D structured output doesn't need Sonnet | Wrong tool for structured output |
| Haiku everywhere | Cheap, fast | Chat / insights long-form Korean reasoning visibly degraded | Unfit for /chat |
| Provisioned-throughput Sonnet | Latency drop ~30% | Significant cost | PoC scale doesn't justify |
| Move to OpenAI (gpt-4o-mini) | Faster | Cross-cloud auth, region | Out of scope |

## Consequences

- **Positive**:
  - 8D pipeline drops from ~36s (timeout + fallback) to 6–10s (real LLM)
  - Cost per 8D drops ~85%
  - Schema-enforced output suits Haiku's strengths (low writing freedom)
- **Trade-offs**:
  - Two model surfaces to monitor / migrate when AWS rotates CRIP ids
  - Phase chip label needs to track the actual runtime model
    (resolved in commit `ab44b9b`, see ADR follow-up)
- **Follow-ups**:
  - Add `MFG_8D_MODEL` env var that toggles between haiku/sonnet for
    A/B testing without code changes (next minor release)
  - Watch Bedrock pricing announcements — Haiku 4.5 cost may move

## References

- Code: `api/services/eight_d_writer.py:48`,
  `scripts/label_communities.py:32`, `api/config.py:18-19`
- CHANGELOG: `0.4.0 — 2026-05-09 § Features`
