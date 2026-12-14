# ADR-002 — Read-only Cypher gateway via deterministic deny-list

- **Status**: Accepted — amended 2026-10-24 (v0.6.0: IAM read-only role,
  normalised matching, row caps) and 2026-12-14 (the gateway moved to
  `api/services/cypher_guard.py`; saved queries go through it too — ADR-014)
- **Date**: 2026-05-09
- **Related commit**: `49a7a9c`
- **Triggered by**: Kiro review-gate (Stop hook) flagging Cypher injection

## Context

The chat agent (`api/routers/chat.py:_tool_neptune`) exposes
`neptune_query(cypher, params)` as a tool to the Bedrock LLM. The LLM is
instructed to emit read-only Cypher in the system prompt, but
prompt-injection in user input can subvert that — e.g. a malicious user
message could instruct the model to emit `MATCH (n) DETACH DELETE n`
against the live demo graph.

Bedrock Guardrails (4 mfg topics) and the system prompt are
**probabilistic** defenses; they reduce risk but don't eliminate it.
Kiro's review-gate flagged this as **high severity** because no
deterministic guard existed.

## Decision

Add a **deterministic read-only Cypher gateway** at
`api/routers/chat.py:_tool_neptune` that runs a regex deny-list on the
LLM-emitted query before forwarding to `Neptune.run_cypher()`.

```python
_CYPHER_WRITE_PATTERN = re.compile(
    r"\b(CREATE|DELETE|DETACH\s+DELETE|SET|REMOVE|MERGE|DROP|FOREACH|"
    r"LOAD\s+CSV|USING\s+PERIODIC\s+COMMIT|"
    r"CALL\s+db\.|CALL\s+dbms\.|CALL\s+apoc\.(?!coll|convert|map|meta|text|util))\b",
    re.IGNORECASE,
)
```

On match, the tool returns a structured error
(`{"error": "read-only mode...", "blocked_clause": ...}`) so the agent
can course-correct without touching the graph. System prompt also
strengthened to say "READ-ONLY ONLY".

### Amendment — v0.6.0 (2026-10-24)

Three layers were added on top of the deny-list:

1. **Normalised matching** — `_strip_cypher_comments()` turns `//` and
   `/* */` comments into whitespace (string literals preserved) and drops
   backticks, and the deny-list runs on both the raw text and that copy.
   `LOAD/**/CSV` and `` CALL `db`.labels() `` no longer slip through. The
   query that executes is the comment-stripped form (semantically
   identical).
2. **Cost caps on accepted reads** — `_cap_rows()` appends `LIMIT 100` or
   clamps a larger / parameterised trailing `LIMIT`; `_truncate_rows()`
   bounds the tool result to 100 rows / 32 KB and adds `truncated`,
   `rows_returned_by_db` and a Korean hint so the model narrows the query.
   `agent._bound_tool_result()` backstops every tool result at 40 KB.
   Without this, `MATCH (t:Telemetry) RETURN t` pulled thousands of nodes
   into the next `converse_stream` toolResult.
3. **IAM read-only role (the "belt")** — the API task role's
   `neptune-db:*` was narrowed to `neptune-db:ReadDataViaQuery` +
   `neptune-db:GetQueryStatus` (`infra-cdk/lib/compute-stack.ts`, locked by
   `compute-stack.test.ts`). The loader task writes with its own role, so
   even a deny-list bypass cannot mutate the graph.

## Alternatives Considered

| Option | Pros | Cons | Why not |
|--------|------|------|---------|
| Stronger system prompt only | Simple | Probabilistic — model can still emit bad Cypher | Insufficient |
| Bedrock Guardrails topic for Cypher | Native | Topic config is brittle, doesn't compose with deny-list confidence | Not deterministic |
| Cypher AST parser + write-clause check | Bulletproof | Adds runtime dependency, parse cost | Overkill for PoC |
| Read-only Neptune database role | Belt-and-braces best | Requires task-role refactor + IaC change | Deny-list shipped first; IAM role added in v0.6.0 |

## Consequences

- **Positive**:
  - 8 destructive samples blocked by tests (DETACH DELETE, CREATE,
    MERGE …on create set, LOAD CSV, SET, REMOVE, CALL db.constraints,
    DELETE)
  - 3 read-only samples pass (MATCH, OPTIONAL MATCH, UNWIND)
  - Independent of Bedrock model rotation / prompt tweaks
- **Trade-offs**:
  - Regex is still not a parser — splitting a keyword itself (e.g.
    `DEL/* */ETE`) normalises to `DEL ETE` (not executable Cypher either),
    and a keyword inside a string literal is a false positive. Since
    v0.6.0 the IAM policy is the hard guarantee; the deny-list is the fast,
    explainable first wall
  - Forbidden APOC procedures whitelisted (read-only set:
    coll/convert/map/meta/text/util)
  - Row caps mean the model sees partial answers for broad queries; the
    `truncated` marker tells it to aggregate or narrow
- **Follow-ups**:
  - ~~Add Neptune IAM read-only role for the API task~~ — done in v0.6.0
  - Consider GitHub Action that runs the deny-list against a corpus of
    LLM samples on every PR to detect regressions (the bypass corpus in
    `tests/api/routers/test_chat_tools.py` covers the known cases)

## References

- Code: `api/services/cypher_guard.py` — `WRITE_PATTERN`, `strip_comments`,
  `blocked_clause`, `cap_rows`, `truncate_rows`, `run_readonly` (the names in
  the text above are the pre-2026-12 ones, when these lived in
  `api/routers/chat.py`); `api/routers/chat.py` — `_tool_neptune`, which
  calls them. Competency questions, metrics and ontology rules run their
  stored Cypher through `run_readonly` (ADR-014), so a query a user saved
  meets the same deny-list and caps as one the model wrote;
  `api/services/agent.py` — `MAX_TOOL_RESULT_BYTES` / `_bound_tool_result`;
  `infra-cdk/lib/compute-stack.ts` — API task role Neptune statement
- Tests: `tests/api/routers/test_chat_tools.py`,
  `infra-cdk/test/compute-stack.test.ts`
- Stop hook: `[node "${CLAUDE_PLUGIN_ROOT}/scripts/stop-review-gate-hook.mjs"]`
- CHANGELOG: `0.3.0 — 2026-05-09 § Fixes — fix(security)`,
  `0.6.0 — 2026-10-24 § Auth / security`
