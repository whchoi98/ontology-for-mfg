# api/CLAUDE.md

FastAPI backend for the 12 manufacturing scenarios + ops console + auth.

## Role

- One router per scenario (A–L), each backed by Neptune (openCypher) and/or
  OpenSearch (BM25 + KNN), with Bedrock Converse for the agentic flows
- SSE streaming for long-running flows (chat, 8D) so the UI can render live
  phase chips
- Synthetic-fallback pattern everywhere: when Neptune / OpenSearch / Bedrock
  is unreachable, deterministic templates keep the demo from blanking

## Layout

```
api/
├── main.py                  FastAPI app + middleware wiring
├── config.py                Settings (env-driven, validated at import)
├── aws_clients.py           Cached boto3 client factories (locked creation, Bedrock botocore Config; status clients 2 s / 4 s, no retry)
├── middleware_auth.py       CognitoJwtVerifier (PyJWT) + CognitoBearerAuth middleware
├── requirements.txt         Exact pins the image installs (root requirements.txt includes it)
├── Dockerfile               linux/arm64 python:3.12-slim (no gcc); runs as uid 10001 `app` (the API writes no files)
├── routers/
│   ├── chat.py              B — AgentRunner SSE + 7 tools (incl. metric_search / metric_run) + history + suggested_followups
│   ├── search.py            A — hybrid BM25+KNN (RRF); Cohere reranker only when `settings.rerank_model` is set
│   ├── insights.py          C — Neptune aggregates + templated summary (JSON, no LLM)
│   ├── spec_match.py        D — req → candidates + standards subgraph
│   ├── compliance.py        E — REACH-SVHC / RoHS substance check (compliant | non_compliant | insufficient_data)
│   ├── substitute.py        F — same-fn + shared-standard alternatives
│   ├── price.py             G — multi-supplier price/lead-time matrix (SUPPLIED_BY edge props)
│   ├── scm_lane.py          H — TradeLane + IRA/USMCA/CBAM reroute
│   ├── supplier_rfm.py      I — RFM scoring with tier weighting
│   ├── eight_d.py           J — SSE: Neptune→KB→Bedrock 8D writer (Haiku)
│   ├── esg_cbam.py          K — Scope 1/2/3 + CBAM 환산
│   ├── pdm.py               L — Telemetry sensors + per-metric threshold alarms (readings simulated, flagged)
│   ├── objects.py           Knowledge graph object explorer (22 classes, registry-derived synthetic subgraphs)
│   ├── ontology.py          Ontology schema — every class with its properties, every relationship type (`/api/ontology/schema`)
│   ├── ops.py               Ops console (resources/stores/ingest/guardrail/memory/eval/trace)
│   ├── cq.py                Competency questions — CRUD, status, comments, verify, coverage, ontology suggestion
│   ├── metrics.py           Metric store — CRUD, validate, run
│   ├── rules.py             Ontology rules — list (Cypher / SPARQL / SHACL) and run
│   └── auth.py              Cognito login (OAuth state) / callback / logout / whoami
├── schemas/
│   ├── __init__.py         Per-router Pydantic response_model union (v0.5.0)
│   └── sse.py              SSE event Pydantic discriminator — phase/delta/tool_*/guardrail/suggested_followups/stop
└── services/
    ├── agent.py             AgentRunner (Sonnet 5.5 converse_stream + tool loop + guardrail checks, trace ring buffer)
    ├── guardrails.py        ApplyGuardrail wrapper — check() → GuardrailVerdict (long text checked in chunks)
    ├── followups.py         Haiku 5.5 follow-up question generator (persona KPI tones, 5s budget)
    ├── neptune.py           openCypher client (SigV4, pooled session) + list_prop() / flatten helpers
    ├── cypher_guard.py      Read-only gateway: deny-list, registry check (analyze), row cap, run_readonly — ADR-002
    ├── store.py             Document store — Aurora PostgreSQL jsonb table, in-process fallback (ADR-014)
    ├── cq.py                Competency questions: define → share → verify (ontology stage, data stage), coverage
    ├── cq_suggest.py        Question → classes / relationships / gaps / draft query (Haiku forced tool call; rule-based fallback)
    ├── metrics.py           Metric definitions: validate, bind params, search, run
    ├── rule_check.py        Runs ontology/rules.py on Neptune, or on the generated dataset when it cannot be asked
    ├── search.py            OpenSearch hybrid_search (BM25+KNN+RRF, AWSV4SignerAuth)
    ├── kb.py                Bedrock Knowledge Base retrieve
    ├── eight_d_writer.py    Haiku 5.5 tool-use 8D draft
    ├── compliance_engine.py REACH-SVHC / RoHS rule evaluator (AEC-Q / JEDEC only echoed, not verified)
    ├── lane_router.py       Reroute simulation
    ├── rfm_scorer.py        Recency × Frequency × Monetary
    ├── carbon_calc.py       Scope sum + CBAM conversion
    ├── reranker.py          Bedrock Cohere reranker (when configured)
    ├── memory.py            DynamoDB-backed AgentCore Memory facts
    ├── infra_status.py      State of the ECS services, both database clusters, the search collection, the distribution and the user pool (`/api/ops/resources`)
    ├── store_contents.py    What the three data stores hold: nodes per class, edges per relationship type, index documents, definitions (`/api/ops/stores`)
    ├── ontology_schema.py   The registry joined with the class models: properties, storage, the relationship a field becomes (`/api/ontology/schema`)
    └── embedding.py         Titan Embed text v2 (query side)
```

## Key conventions

- **Synchronous routers** — most are FastAPI `def` (sync). Bedrock-heavy
  ones (chat, eight_d) run via `concurrent.futures.ThreadPoolExecutor`
  with a 25s timeout budget (`_BEDROCK_BUDGET_S`). Bedrock clients carry a
  botocore `Config` (connect 5s / read 30s / standard retries ×2) — always
  get clients from `aws_clients.py`, never `boto3.client(...)` inline
- **SSE event vocabulary** — `phase / phase_done / delta / tool_call /
  tool_result / guardrail / log / result / suggested_followups / stop /
  error`. Canonical Pydantic discriminator in `api/schemas/sse.py` (v0.5.0
  contract); the `as_event(...)` helper there is the only place that
  serializes events. Emitter lives in `services/agent.py` (token-level
  streaming via `bedrock_runtime().converse_stream(...)` — ADR-009). Every
  stream ends with exactly one `stop` (`guardrail_intervened`,
  `bedrock_error`, `stream_error`, … on failure)
- **Chat model (Sonnet 5.5)** — `settings.sonnet_model`
  (`MFG_SONNET_MODEL_ID`, default `global.anthropic.claude-sonnet-5-5`) +
  `settings.sonnet_effort` (`MFG_SONNET_EFFORT`, default `low`, sent as
  `additionalModelRequestFields.output_config.effort`). No `temperature`
  (rejected); `maxTokens=8192` because thinking counts. Reasoning blocks are
  replayed unchanged in the tool loop. Any new chat-tier model must support
  `converse_stream`
- **Haiku tier (Haiku 5.5)** — the 8D writer, the follow-up generator and
  the CQ suggestion use `settings.haiku_model` (`MFG_HAIKU_MODEL_ID`,
  default `global.anthropic.claude-haiku-5-5`) and send
  `config.HAIKU_REQUEST_FIELDS` (`thinking: disabled`) with no
  `temperature`. Haiku 5.5 rejects `temperature`, and with thinking on its
  answer starts with a `reasoningContent` block and thinking counts toward
  `maxTokens`. Haiku 4.5 accepts the same request, so the variable alone
  rolls back. A new caller on this tier sends the same fields and reads
  the first `text` / `toolUse` block, not `content[0]`
- **Guardrails** — `agent._run_guardrail` (used by `AgentRunner`) calls
  `guardrails.check(text, "INPUT"|"OUTPUT")` directly (not Converse
  `guardrailConfig`, which would also screen tool results). Input: user
  question only; blocked → model never called. Output: full answer after
  streaming; blocked → warning delta + `stop(guardrail_intervened)`.
  `detected` (detect-mode topics) → "탐지(모니터링)" + `guardrail detected`
  log line for `/ops/guardrail`. Exceptions fail open with a `log` event —
  never emit "passed" without a real check. `guardrails.check` screens the
  whole text in 20K-char chunks (200 overlap): blocked on the first blocked
  chunk, `detected` is the union — nothing is truncated. ADR-011
- **Read-only Cypher gateway** — `services/cypher_guard.py` (used by
  `_tool_neptune` in `routers/chat.py` and by every saved query)
  applies a regex deny-list (CREATE / DELETE / DETACH DELETE / SET / REMOVE
  / MERGE / DROP / FOREACH / LOAD CSV / CALL db. / dbms. / apoc. outside six
  read-only namespaces, with or without whitespace around the dot) to the raw
  text **and** a comment-/backtick-stripped copy, appends or clamps
  `LIMIT 100`, and truncates results to 100 rows / 32 KB with a
  `truncated` marker. `agent._bound_tool_result` backstops every tool at
  40 KB. IAM is the second wall: the task role has only
  `neptune-db:ReadDataViaQuery` + `GetQueryStatus`. ADR-002
- **Saved queries** (ADR-014) — a competency question, a metric and a rule
  are each a stored read. `cypher_guard.analyze()` reports what a query
  names and whether the registry declares it (no graph needed);
  `run_readonly()` raises `ReadOnlyViolation` before anything is sent,
  `QueryError` when Neptune refuses the query (HTTP 4xx) and
  `GraphUnavailable` when it could not be asked: no endpoint, no
  credentials (the client signs inside the call), a timeout, a 5xx, or an
  answer about the caller rather than the query (401 / 403 / 429). Callers
  turn the last one into `skipped` / `graph_unavailable` — never into a
  pass or an empty result. Seed Cypher in `services/metrics.py` and `services/cq.py` is
  covered by the graph contract test like any other API Cypher
- **Metric tools** — `metric_search` returns contracts (id, name, unit,
  params) without the Cypher; `metric_run` executes the stored definition
  and ignores any Cypher the model passes. Parameters are bound and
  type-checked against the declaration (`metrics.bind`). A trailing
  `LIMIT $param` becomes the bound whole number, never above 100
  (`cypher_guard.cap_rows`); without a value it is the cap
- **CQ verdicts stay inside the gateway's bounds** — `cq._judge` counts the
  rows the graph returned (not the ones left after the 32 KB cut), answers
  `skipped` when a `contains` search misses on a cut result, and
  `cq.problems` refuses `max_rows` ≥ 100 (100 rows read cannot tell 100 from
  more). A run belongs to the query it ran: `update_cq` drops `runs` when
  the Cypher, params or expectation change
- **Document store** — `store.get_store()` is PostgreSQL when
  `MFG_STORE_DSN` or `AURORA_SECRET_ARN` leads to a reachable database,
  else memory (probed again every 60 s; callers wait only for the first
  probe, a later one runs outside the lock). When the database answers the
  task moves to it and the changes made in memory are discarded, with a
  count in the log. Both backends drop U+0000 from strings (jsonb cannot
  hold it). Once on PostgreSQL it never falls
  back: an outage raises `StoreUnavailable` → 503. Routers map
  `InvalidDefinition` / `InvalidCq` → 422 `{problems}`, `NotFound` → 404,
  `VersionConflict` → 409 `{current_version}`, `Forbidden` → 403
  `{message}`. One connection behind a lock — these are admin screens and
  two chat tools, not a hot path
- **Who may change a definition** — there is no role model, so the rule is
  ownership: a metric / CQ a user created is updated and deleted only by
  that user (`owner` / `author` vs `request.state.user_email`), a seeded
  one (`builtin`) is never deleted but may be edited by anyone signed in
  (versioned, attributed). Reviewing a CQ — comments, status, verification
  — is open to everyone. The update check runs inside the store's
  `mutate` callback, so it and the write are one step; delete reads,
  checks, then deletes
- **CQ suggestion model call** — `settings.haiku_model` with a forced tool
  choice, 20 s budget, no sampling parameters. Sonnet 5.5 rejects a forced
  tool choice, so there is no fallback to the chat model; the fallback is
  the rule-based route (`source: "rules"`). The question is INPUT-checked
  by the guardrail before the model sees it (blocked → rules route,
  `guardrail_blocked: true`; check failure → fail open, logged)
- **Graph schema comes from `ontology/registry.py`** — the chat system
  prompt embeds `registry.schema_hint()` (labels, rel types and edge
  properties such as `SUPPLIED_BY {unit_price_usd, leadtime, …}`); new Cypher must only use labels /
  rels / properties the loader writes (`tests/integration/test_graph_contract.py`
  enforces this statically). List props are comma-joined strings — use
  `neptune.list_prop()` (or `split(x, ',')` in Cypher)
- **Ontology schema** (`GET /api/ontology/schema`,
  `services/ontology_schema.py`) — what is declared, not what is loaded:
  the graph is never asked, so there is no fallback and no `error` state,
  and the document is built once per task. A class's properties are the
  fields of the model of the same name in `data/schemas.py`; `storage`
  restates `data.load_graph.node_properties` (a scalar is a node
  property, a `serialized_lists` field is comma-joined, any other list or
  object exists as edges only) and `refs` are the registry rules derived
  from that field. `tests/api/routers/test_ontology.py` checks the storage
  claim against the properties the loader builds for the generated
  records, so change the loader and this module together
- **Label allowlist** — `routers/objects.py` validates Neptune label against
  `_ALLOWED_LABELS` (the 22-class set) before string-interpolating into
  Cypher (Cypher doesn't parameterize labels)
- **Auth** — `middleware_auth.verifier` (one instance, JWKS cached 1h) is
  shared by the middleware and `/api/auth/whoami`. It checks RS256
  signature + `exp` + `iss` + `aud` (= `settings.cognito_client_id`, env
  `COGNITO_CLIENT_ID`) + `token_use == "id"`; failures return a generic
  `401 {"error": "invalid token"}`. `/api/auth/login` issues the OAuth
  `state` cookie (`mfg_oauth_state`); `/callback` 400s on mismatch.
  `/api/auth/*` is exempt from the middleware. JWKS: a failed refresh keeps
  the cached keys; an unknown `kid` refetches at most once per 60 s; with
  no keys at all the middleware answers `503` + `Retry-After`
  (`JwksUnavailable`), not 401. `verify` runs in the threadpool (it can
  block on the JWKS fetch). Only the download holds `_fetch_lock`: a request
  whose `kid` is cached never waits for another thread's refresh, one whose
  `kid` is not cached waits for the download in flight
- **Conversation history** — `ChatRequest.history` (earlier turns, oldest
  first) → `AgentRunner.run_stream(..., history=)` → `history_messages()`
  (complete pairs only, clipped, ≤ `HISTORY_MAX_PAIRS` / `HISTORY_MAX_CHARS`,
  text only). `_screen_history` INPUT-checks the replayed questions in a
  worker thread alongside the current question; blocked → history dropped +
  `log` event. The system prompt tells the model earlier answers were
  tool-grounded (otherwise Sonnet 5.5 disowns them). ADR-012
- **Progress notes** — `_SYSTEM_PROMPT_TEMPLATE` asks for one short Korean
  sentence before each tool call; it streams as normal `delta` text. Sonnet
  5.5 otherwise writes nothing until the final answer (measured ~17 s
  in-VPC), and notes longer than a sentence or two come back as empty
  thinking blocks under the default `display: "omitted"`. ADR-013
- **Session-scoped tools** — `chat._build_tools(session_id)` builds the tool
  list per request; `memory_save` is bound to the request's session (the
  model never supplies `session_id`)
- **Trace ring buffer** — `agent.recent_traces(limit, session_id)` exposes
  the last 200 tool_call events (per-instance, ECS task-local). Powers
  `/api/ops/trace`
- **Infra status** (`GET /api/ops/resources`, `services/infra_status.py`) —
  one describe call per resource, run in parallel under a 12 s deadline,
  kept 30 s per task. Each group answers on its own: a read that failed
  carries `error` (`access_denied | not_configured | not_found |
  unreachable | error`) and empty fields — never a zero, never the last
  good value. Only names and states leave the module: no ARN, no endpoint.
  The distribution is read with `get_distribution` on its own id (SSM
  `/<prefix>/edge/distribution-id`, written by EdgeStack, or
  `MFG_CLOUDFRONT_DISTRIBUTION_ID`), field by field and never logged — the
  response holds the `X-Origin-Verify` header value. Do not replace it with
  `list_distributions` (every distribution of the account, other projects'
  origin headers included). Resource names derive from
  `MFG_RESOURCE_PREFIX`; the Aurora cluster id comes from the store's
  secret. The Bedrock group is `settings`, not a call. A new read needs its
  IAM grant in `infra-cdk` (ComputeStack, or EdgeStack for us-east-1
  resources) with a Jest test
- **Store contents** (`GET /api/ops/stores`, `services/store_contents.py`) —
  what Neptune, the search index and the document store hold. The infra
  status rules apply: reads in parallel under a 12 s deadline, kept 30 s
  per task, and each store answers on its own, as does each secondary
  read of the index (class counts, vector field, samples): `error` /
  `*_error` and empty fields, never a zero. The index is asked up to
  eight times, one request after another (4 s each at most): a request is
  sent only while it can still end inside the deadline, and a read left
  unasked is `unreachable` — the group is never cut as a whole with the
  count it had read. Graph reads go through
  `cypher_guard.run_readonly`. When Neptune cannot be asked the generated
  dataset is counted in its place and the answer says so
  (`source: "dataset"`, `source_reason`). A sample carries id, class,
  name and text; no vector, endpoint, ARN, author or owner leaves the
  module. It uses the data access the API already has (Neptune read,
  `aoss:DescribeIndex` / `aoss:ReadDocument`): no new IAM grant
- **Follow-up questions on /chat** — after `runner.run_stream` finishes,
  `chat.py` calls `api/services/followups.py` with the accumulated assistant
  text + persona, generates 3 short Korean questions tuned to the active
  persona's KPI tone, and emits a `suggested_followups` SSE event right
  before `stop`. Only for turns that stopped with `end_turn` (a blocked,
  failed or truncated answer gets none). Failures / the 5s budget degrade
  to `[]` (never raised mid-stream)
- **Request bounds** — `ChatRequest.persona` is a `Literal` of the five
  personas (it is formatted into the system prompt), `msg` ≤ 4,000 chars,
  `session_id` ≤ 200. Search / spec / substitute / insights / RFM bound
  their text fields and `top_n`; out-of-range input is a 422, not a query
- **`/healthz` reports failed routers** — a router that fails to import is
  logged with its traceback and listed in `_failed_routers`; `/healthz` then
  answers `503 {"status": "degraded", "failed_routers": [...]}` so the ALB
  check fails and the ECS circuit breaker rolls the deploy back. The same
  handler answers `/api/healthz` (behind auth) for the web's validation
  page — CloudFront routes only `/api/*` to the API

## Gotchas

- **`memory_save` fails today** — `services/memory.py` writes to DynamoDB
  table `ontology-mfg-dev-memory`, which does not exist, and the API task
  role has no DynamoDB permission; the tool returns an error the model
  acknowledges. Conversation context does not depend on it (ADR-012).
  Fixing it needs a CDK table + an IAM grant (explicit review)
- **The answer after tool results starts ~8 s late, then bursts** — measured
  in-VPC on every `thinking` variant: `converse_stream()` returns ~8 s after
  the call and the first second carries ~1,500 chars, while `latencyMs` shows
  steady generation. Without tool results the same length streams evenly.
  It is upstream of us — not CloudFront / ALB / sse-starlette buffering
  (all measured, ADR-013); the UI covers it with a waiting line
- **Rules fall back to the generated dataset** — with no graph,
  `rule_check.run_rules()` evaluates range and cardinality rules in memory
  (`ontology.rules.violations`, ~2 s to build the dataset once, then
  cached) and answers `graph: "synthetic"`; hand-written rules have no
  in-memory evaluator and are `skipped`. Only the first rule (the probe)
  decides that: a later rule the graph does not answer is that rule's
  `error`, and the live results of the others stand. The last run is cached per task
  for 10 minutes — the two tasks can show different "last run" times
- **Deterministic fallback first** — every scenario must have a synthetic
  fallback that renders without external services (including when
  `NEPTUNE_ENDPOINT` is unset — `NeptuneClient()` raises). Don't add a
  router that 500s when Neptune is empty
- **Compliance "no data" ≠ compliant** — `status: insufficient_data`
  (`compliant: null`) when a component declares no substances; the chat
  `compliance_check` tool goes through the same `evaluate_component` lookup
  with `synthesize_missing=False`: an unknown id is `not_found`, a failed
  lookup `lookup_failed` — the model never gets a made-up verdict. The REST
  path still synthesizes a component for the demo, flagged `_synthetic`
- **PdM readings are simulated** — the graph holds Telemetry metadata
  only (sensor, metric, unit, plant). `pdm.py` draws alarm values around
  per-metric thresholds (`_THRESHOLDS`) and marks them (`alerts_simulated`,
  `simulated`); the web shows "시뮬레이션 값". Real readings need a
  generator + registry change and a graph reload
- **AOSS data plane is permission-gated** — the dev EC2 role can list
  collections but not query indices; only the API / loader task roles can
  (principals declared in `infra-cdk/lib/ai-stack.ts`). Test ingestion
  through the API, not via opensearchpy locally. Sign with
  `AWSV4SignerAuth(refreshable creds)` — frozen keys 403 after rotation
- **Cypher edge endpoints** — `~start`/`~end` are Neptune internal IDs,
  not application ids. `objects._build_subgraph_for_id` maintains a
  lookup table; replicate that pattern in any new subgraph builder
- **AOSS `_id` ≠ application id** — the application id is `_source.id`
  (VECTORSEARCH auto-assigns `_id`)
- **8D maxTokens** — Haiku 5.5 spends 1,540–1,980 output tokens on the 8
  required string fields and finishes in 8–11 s with `maxTokens=3000`
  (measured 2026-12-14). At the 1500 that was enough for Haiku 4.5 it was
  cut off in 2 of 3 runs and D7 / D8 came back empty. A report cut off at
  `maxTokens` raises in the writer, so the page shows the labelled
  fallback, never empty sections. Lower the cap only if the section count
  changes

## Test surface

```bash
pytest tests/api/                                    # full
pytest tests/api/routers/test_eight_d_esg_pdm.py -q  # one router
pytest tests/integration/test_graph_contract.py -q   # API Cypher ⊆ loader output
MFG_TEST_PG_DSN=postgresql://… pytest tests/api/services/test_store.py -q   # store on a real PostgreSQL (skipped without it)
```
