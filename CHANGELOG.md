# CHANGELOG.md

## 0.9.0 — 2026-12-15 (competency questions · metric store · rules · ops console · schema properties)

Seven changes since 0.8.0, newest first. All of them were running in
production before this release; the release names them and syncs the
version strings. The largest is the competency question, metric store
and rule pages on one shared core (ADR-014). The others: the models on
global inference profiles, the API's Haiku tier on Haiku 5.5, three ops
console pages (infra status, architecture, data stores), the CQ figures,
and the properties and relationships on the schema page.

Tests at this release: pytest 709 + 9 skipped (CI 714 + 4 skipped), web
vitest 252, cdk Jest 63.

The README opens with the detailed architecture figure, now a plain
Markdown image instead of a `<picture>` element, and has a Screens
section with eight captures of the main pages (`docs/images/screens/`,
taken on a local run).

### Properties and relationships on /schema (2026-12-15)

「온톨로지 스키마」 (`/schema`) shows the whole schema: the properties of
every class and every relationship type, next to the graph it already
had. The api and web images change; no IAM or CDK change.

- `GET /api/ontology/schema` (`api/services/ontology_schema.py`): the 22
  classes with their 119 properties and the 27 relationship types, read
  from `ontology/registry.py` and the class models in `data/schemas.py`.
  A property carries its type, allowed values, whether it is required,
  its default, how the loader keeps it (node property, comma-joined node
  property, relationships only) and the relationships derived from it. A
  relationship type carries its classes, edge properties, TTL name and
  the field each rule reads. The graph is not asked.
- `/schema` has three tabs. 「그래프」 is the earlier page, and the class
  in view now lists its properties; a property's relationship selects the
  class at the other end. 「클래스와 속성」 is one table per class with a
  filter on class and property names. 「관계」 is one row per relationship
  type, with a line per class pair.
- The graph tab still renders from `web/lib/ontology-meta.ts`: when the
  API fails the graph and the relationships stay and the property block
  shows the reason with a retry.
- `tests/api/routers/test_ontology.py` ties the document to the registry,
  to the class models, and the storage of each property to what the
  loader writes for the generated records.
- A property whose default a factory computes shows no default, and a
  default JSON cannot hold (a date) is shown as text. Neither takes the
  endpoint down; no class model uses a factory today.
- `/chat` and Manny: 「AMZN-PLANT-001 공장의 품질 인시던트 수는?」 is the
  first sample question (Quality). The agent answers it from the metric
  store (`metric_search`, then `metric_run` on `incidents_by_severity`).

### CQ figures on /cq (2026-12-15)

The competency question page shows the two figures of its cycle. Only the
web image changes; no API, IAM or CDK change.

- Figures: `docs/images/cq-cycle-ko-*` (one CQ through define, store,
  share, the ontology stage, the data stage, regression and coverage) and
  `docs/images/cq-ontology-link-ko-*` (a suggestion request, then how a
  saved query is tied to the registry and counted in the coverage).
  Korean, dark and light, SVG and 2x PNG; drawn by the modules under
  `docs/images/src/`, every value listed with its source in `sources.md`.
- `/cq`: 「그림으로 보기」 under the introduction, closed until opened. Each
  figure is a link to the full-size PNG in a new tab; nothing is fetched
  while the section is closed.
- The web serves copies (`web/public/figures/`, dark PNG) because the
  docker context leaves `docs/` out.
  `tests/integration/test_web_figures.py` fails when a copy differs from
  its source or the page names a file that is not served.
- `/cq` copy: 「깨진 질문」 is now 「실패하는 질문」.

### Architecture page · data stores page (2026-12-15)

Two ops pages in the sidebar's pipeline section. 「아키텍처와 동작 방식」
(`/ops/architecture`), first in the section, is a map of the deployed
components on which seven flows are shown one step at a time.
「데이터 저장소」 (`/ops/stores`), after 「인프라 자원 상태」, shows what
Neptune, OpenSearch Serverless and Aurora PostgreSQL hold. No IAM or CDK
change: only the api and web images change.

- Architecture map: 17 components, 19 lines and 2 zones, declared as data
  in `web/lib/architecture-flow.ts` and drawn as SVG by
  `web/components/ArchitectureFlow.tsx`. A flow lights its components. A
  step moves dashes along its lines in the direction of the call, and back
  along the same line for an answer. Play advances one step every 3.2 s
  and stops on the last one. With `prefers-reduced-motion` the lines stay
  solid and the arrowhead gives the direction.
- Flows: request path, login, chat agent, semantic search, 8D report, saved
  queries, data load (4 to 7 steps each). A step says what the code does
  and quotes its limits; the table under the map lists what each component
  does and the files that define it.
- Nodes carry the state from `GET /api/ops/resources` (running tasks,
  cluster state and capacity, index count). A group that was not read shows
  its reason, and the map renders without the status.
- `GET /api/ops/stores` (`api/services/store_contents.py`): from Neptune,
  through the read-only gateway, nodes per class with a sample id and edges
  per relationship type; from the search index, documents per class, the
  vector field and five sample documents (id, class, name, text); from the
  document store, definitions per kind, competency questions per review
  status and the five most recently changed definitions.
- Each store answers on its own, and so does each secondary read of the
  search index. A slow index is asked only while one more request can
  still end inside the deadline; what was read by then is shown. When Neptune cannot be asked the generated dataset is
  counted in its place and the answer says so (`source: "dataset"`). A
  store that was not read shows its reason and dashes, not zero.
- Reads run in parallel under a 12 s deadline; the result is kept 30 s per
  task. No vector, endpoint, ARN, author or owner is returned.
- Checked in a browser against the local API (dataset stand-in, memory
  store) and against mocked answers of the production shape. The answers
  of the live Neptune and OpenSearch Serverless reads have not been
  observed: both are reachable only from inside the VPC.

### Infra resource status (2026-12-15)

A sixth ops page, 「인프라 자원 상태」 (`/ops/resources`), first in the
sidebar's pipeline section: what the demo runs on and the state it is in.
Deployed 2026-12-15. The page needs IAM grants in two stacks: EdgeStack,
then ComputeStack with the images (`docs/runbooks/deploy-production.md`).

- `GET /api/ops/resources` (`api/services/infra_status.py`): the two ECS
  services (running / desired tasks, rollout state, task definition, deploy
  time), the Neptune and Aurora clusters (state, engine, capacity range,
  current capacity from CloudWatch), the OpenSearch Serverless collection
  and its index count, the CloudFront distribution, the Cognito user pool,
  and the models the API is configured to call.
- Each group answers on its own. A read that failed reports
  `access_denied`, `not_configured`, `not_found`, `unreachable` or `error`
  and the page shows that reason; a figure that was not read is a dash,
  not a zero.
- One describe call per resource, in parallel under a 12 s deadline; the
  result is kept 30 s per task. Status clients time out at 2 s / 4 s and do
  not retry.
- Only names and states are returned: no ARN, no endpoint. The distribution
  is read by its own id, never through a list of the account's
  distributions (their origin headers include other projects'
  `X-Origin-Verify` values).
- IAM, API task role: `ecs:DescribeServices` on the two services,
  `rds:DescribeDBClusters` on `cluster:<prefix>-*`,
  `aoss:BatchGetCollection` for the collection named `<prefix>-search`,
  `cloudwatch:GetMetricData` on `*` (the action has no resource-level
  permission) from ComputeStack; `cloudfront:GetDistribution`,
  `cognito-idp:DescribeUserPool` and `ssm:GetParameter`, each on one
  resource, from EdgeStack, which also writes the distribution id to SSM.
- New settings: `MFG_RESOURCE_PREFIX` (set by ComputeStack) and
  `MFG_CLOUDFRONT_DISTRIBUTION_ID` (optional; the SSM parameter otherwise).
- There is no S3 group: the API reads no bucket at runtime and the four
  buckets are empty.

### API Haiku tier on Haiku 5.5 (2026-12-14)

The API's Haiku tier — 8D writer, follow-up chips, CQ suggestion — moves
from Haiku 4.5 to `global.anthropic.claude-haiku-5-5`. Deployed 2026-12-15
(`e49793415013`).

- `api/config.py`: the default of `MFG_HAIKU_MODEL_ID`, and
  `HAIKU_REQUEST_FIELDS` (`thinking: disabled`), which the three callers
  send. Haiku 4.5 accepts the same request, so the variable alone rolls
  back.
- No `temperature` on the follow-up and 8D calls. Haiku 5.5 answers it
  with a `ValidationException`, which the fallbacks would have hidden (no
  chips, a template 8D).
- 8D `maxTokens` 1500 → 3000. Haiku 5.5 spends 1,540–1,980 tokens on the
  eight sections and was cut off at 1500 in 2 of 3 runs, leaving D7 / D8
  empty. A report cut off at `maxTokens` is now an error, so the page
  shows the labelled fallback instead of empty sections.
- Follow-ups read the first text block (a model that thinks answers with a
  reasoning block first) and keep a question that starts with a number:
  "1차 협력사 …" used to lose its "1".
- Measured on bedrock-runtime, 2026-12-14: follow-ups ~1.1 s (5 s budget),
  8D 9.0–10.4 s with 8 of 8 sections (25 s budget), CQ suggestion ~2.3 s
  (20 s budget).

### Competency questions · metric store · rules · entry classes (2026-12-14)

Five questions a customer asked about running an ontology, answered in the
demo (ADR-014). Not deployed. The rollout has an order: the API first, then
the search index reload (`docs/runbooks/deploy-production.md`, step 6).

#### One core: a named, registry-checked, read-only query
- `ontology/cypher_refs.py` reads the labels, relationship types, directed
  triples, properties and `$params` a query names and checks them against
  the registry. The graph contract test uses the same reader.
- `api/services/cypher_guard.py` holds the read-only gateway that lived in
  `routers/chat.py` (deny-list, `LIMIT` clamp, 100 rows / 32 KB) plus
  `analyze()` and `run_readonly()`. The deny-list is the same one,
  tightened in one place (Read-only gateway, below); ADR-002 is amended
  with the new location only.

#### Competency questions (`/cq`, `/api/cq`)
- Define, share, verify. Status `draft → review → approved → retired` with
  comments and a version on every edit: a stale save is a 409, and editing
  an approved question sends it back to review.
- Verification has two stages. The ontology stage is static (does the
  registry declare everything the query names); the data stage runs the
  query read-only against an expectation (`min_rows`, `max_rows`,
  `contains`). Without a graph the data stage is `skipped`, never a pass.
  The verdict stays inside the gateway's bounds: rows are counted as the
  graph returned them, a text search that misses on a result cut at 32 KB
  is `skipped`, and "at most 100 rows" is refused at save. A run belongs
  to the query it ran: editing the Cypher, the params or the expectation
  drops the earlier runs, so an old verdict is never shown for, or counted
  towards approving, a query it did not run.
- `POST /api/cq/suggest`: a question → classes, relationships, gaps (what
  the ontology does not have) and a draft query. Haiku 4.5 with a forced
  tool call and a 20 s budget; a rule-based route answers when the model
  does not (`source: "rules"`). The question passes the INPUT guardrail
  first; a blocked one never reaches the model.
- `GET /api/cq/coverage`: the classes and relationships the questions
  exercise. The 8 seeded questions cover 15 / 22 classes and 15 / 27
  relationships.

#### Who may change a definition
- No role model exists in this API, so the rule is ownership: a metric or
  CQ a user created is updated and deleted only by that user (403 for
  anyone else); a seeded one is never deleted (the seed is written once
  and would not come back) but may be edited by anyone signed in, with
  the edit versioned and attributed. Reviewing a CQ stays open to
  everyone. Found by the automated security review of the first push.

#### Metric store (`/metrics`, `/api/metrics`)
- A metric is a stored definition, not a stored value: Cypher, declared
  typed parameters, a unit. Create, edit, delete, validate, run; 8 seeded.
  A trailing `LIMIT $param` is bound to the caller's value, never above
  the gateway's 100.
- The chat agent gains `metric_search` (contracts only, no Cypher) and
  `metric_run` (runs the stored definition; Cypher the model passes is
  ignored). The system prompt puts the metric store first and
  `neptune_query` second. The agent now has 7 tools.

#### Rules (`/rules`, `/api/rules`)
- `ontology/rules.py`: 48 rules (27 range, 19 cardinality, 2 hand-written)
  declared once and rendered three ways: openCypher (the one executed),
  SPARQL (for a virtual graph, where SHACL validation is not available)
  and SHACL (`ontology/shapes.ttl`, 46 shapes, generated by
  `ontology/build_shacl.py`; pytest fails when it is stale).
- With no graph the rules are evaluated in memory on the generated dataset
  (`graph: "synthetic"`): 45 pass, 1 warning, 2 skipped (the hand-written
  rules have no in-memory evaluator). Only the first rule, the probe,
  decides that. A later rule the graph does not answer (a timeout, a 5xx)
  is that rule's `error`; the live results of the others stand.

#### Entry classes
- `NodeSpec.entry` marks the 15 classes a traversal starts from;
  `NodeSpec.ko` is the Korean class name, contract-tested against
  `web/lib/ontology-meta.ts`.
- The search index holds one document per node of each entry class: 4,370
  (was 2,958 components). `hybrid_search(labels=…)` filters the BM25 and
  the k-NN query; `/search` and `/spec-match` pin `Component`; the chat
  `search_semantic` tool takes an optional `label`.
- The chat prompt names the entry and the leaf classes and asks for every
  traversal to start from a node it has an id for.

#### Loader
- `loader/run.sh` takes step names (`schema`, `graph`, `search`) from the
  task's command override and runs only those; `search` alone rebuilds the
  index and leaves the graph as it is. Until now the script read no
  arguments, so a command override was ignored and the task always emptied
  and reloaded the graph. An argument that is not a step name stops the
  task before anything runs.
- `data.load_search --labels Component` (or `MFG_SEARCH_LABELS`) rebuilds
  a component-only index: what an API build from before the entry classes
  expects, and the step to take before rolling the API back past them
  (`docs/runbooks/deploy-production.md` → Rollback).

#### Read-only gateway
- The deny-list also refuses a procedure call written with whitespace
  around the namespace dot (`CALL apoc . cypher.run(…)`,
  `CALL db . labels()`), which it let through before. `apoc.cypher.*` and
  `apoc.periodic.*` were already refused (the `apoc` lookahead is an
  allow-list of six read-only namespaces); tests now pin both.
- `run_readonly()` answers "graph unavailable" when the graph could not be
  asked for a reason that is not the query's: no credentials (the client
  signs inside the call, so this surfaced as a 500 on a metric or CQ run
  and as `error` on every rule) and HTTP 401 / 403 / 429 (which read as a
  refused query).

#### Document store
- `api/services/store.py`: one jsonb table (`mfg_docs`) on the Aurora
  PostgreSQL cluster, which nothing used until now. In-process fallback
  when it cannot be reached; every response says which one answered
  (`store: "postgres" | "memory"`). Once on PostgreSQL the API does not
  fall back: an outage is a 503. `statement_timeout` and `lock_timeout`
  are 5 s; the Secrets Manager client is bounded (connect 3 s, read 5 s).
- No infrastructure change: the security group rule, the
  `AURORA_SECRET_ARN` task variable and the task role's
  `secretsmanager:GetSecretValue` on the project's secrets were already
  deployed.
- The API connects with the cluster's master secret. A dedicated
  least-privilege database role is a follow-up (ADR-014).
- A cluster secret without `host`, `username` or `password` is logged as
  `SecretIncomplete` with the names of the missing fields, never a value.
  Any other connection failure is still logged by its type only.
- A task that started on memory moves to the database when a probe
  succeeds, and what was written to memory is discarded, with a count in
  the log; the web notice now says a reconnect discards those changes, not
  only a restart. Callers wait for the first probe only; a later one runs
  outside the lock, so an unreachable database no longer stalls every
  definition request once a minute.
- Both backends drop U+0000 from strings. jsonb cannot hold it, and a
  save containing one was a 500 on PostgreSQL only.
- New pin: `psycopg[binary]==3.3.10` (`pip-audit`: no known
  vulnerabilities).

#### Web
- Three pages under 온톨로지 in the sidebar: `/cq` (register, definition
  editor with the ontology suggestion, verification, review and comments,
  coverage), `/metrics` (definition editor with declared parameters,
  check, save / delete, run panel) and `/rules` (run, counts, register;
  each rule as openCypher / SPARQL / SHACL with sample violations).
- `lib/api-client.ts`: `cqApi`, `metricsApi`, `rulesApi`; a failure is an
  `ApiError` carrying the API's own reasons (a 422's `problems`, a 409's
  `current_version`), rendered next to the control that caused them.
- States that are not a result stay their own state: a metric run
  `graph_unavailable`, a CQ run `skipped`, a rule run on the generated
  dataset. `StoreNotice` says when the API answered from memory and a
  save will not be kept.
- Checked in a real browser against the API on PostgreSQL 15 and on the
  memory store, at 1440 and 1024 px.

#### CI
- The api job starts a `postgres:15` service container and sets
  `MFG_TEST_PG_DSN`, so the store tests run against a real PostgreSQL
  (they are skipped without it).

#### Not built, not verified
- No Ontop service, and no write-type actions: the graph stays read-only
  (ADR-002).
- Not checked from the dev host: the seed Cypher on the deployed Neptune,
  the Aurora connection with the task role, search quality on the reloaded
  index, Ontop accepting the generated SPARQL.

The loader, gateway, rule-run, CQ-run and store fixes above came out of the
automated reviews of the pull request, each checked against the code first.

Tests: pytest 610 + 9 skipped without PostgreSQL (the store tests that
need it); CI runs those on its service container and skips the 4
full-dataset tests, which need `make data` output: 615 + 4 skipped. Web
vitest 191 (+56); cdk Jest 53.

### Global inference profiles (2026-12-13)

Model ids and request shapes of the two dev-side Bedrock callers. Not part
of v0.8.0; nothing here runs in the deployed services, so it needs no
deploy.

#### Models
- Every Claude model id the code uses is a `global.*` cross-region inference
  profile. `scripts/label_communities.py` moves from Haiku 4.5 to
  `global.anthropic.claude-haiku-5-5`; `data/synthetic/_bedrock.py` defaults
  to `global.anthropic.claude-sonnet-5-5` (was the bare Sonnet 4.6 id) and to
  the global Haiku 4.5 profile — the `api/config.py` fallbacks, now compared
  by a test. The chat agent was already on Sonnet 5.5 global; the API's Haiku
  tier (8D writer, follow-ups) stays on Haiku 4.5 global.
- Request shapes follow the models (each rejection measured against Bedrock):
  the labeller drops `temperature`, sends effort `low` and `maxTokens` 1024
  (thinking counts toward it); `call_with_tool` drops `temperature` and the
  forced `tool_choice`, asks for the tool in the system prompt, and sends
  `effort` only on request (Haiku 4.5 rejects it). With the id alone changed
  the labeller would have ended normally with 188 `Community N` labels.
- Live check: 188 / 188 communities labelled in 13.8 s with no fallback;
  `call_with_tool` returns items on Sonnet 5.5 and on Haiku 4.5. The shipped
  `web/public/codegraph/*` labels were not regenerated.

Tests: pytest 428 (+9 since 0.8.0).

## 0.8.0 — 2026-12-13 (UI redesign · readable graphs · maintenance review)

Two passes since 0.7.1. The web UI is rebuilt on one set of tokens and the
graphs are laid out so they can be read; that pass follows the "unslop"
method by Damir Sokolovsky (@heydamir, CC BY 4.0). Before it, a review of
the API, the web app, the CDK stacks and CI (PR #1), listed under
"Review" below.
The review was rolled out on 2026-12-13 before the version bump (api
`aa5b8c83ff21`, web `9b6dbbc3b678`, Edge / Compute / Observability stacks).

### Design system
- `app/globals.css`: one graphite ramp (`ink-*`), one accent (selection,
  links, focus ring — never a surface or a button fill), three status
  colours, radius by role, one easing; component classes `btn`, `field`,
  `card`, `label`, `tag`, `badge`, `chip`, `notice`. IBM Plex Sans KR and
  IBM Plex Mono via `next/font`.
- Removed across all pages: Tailwind palette hues per persona / scenario,
  gradients, glows, coloured shadows, emoji, uppercase tracked labels,
  italic, bold headings, `transition-all`, hover scaling, the pulsing
  "live" dot on things that are not live.
- `PageHeader`: one 56px header row per page; the guide button and the
  persona switch float over its right end (the separate global top bar is
  gone). In-page duplicate titles removed.
- The part tag (`part-tag`, a mono chip with a punched hole) marks entity
  ids and standard codes, and nothing else.

### Graphs
- Colour and shape of a node are its domain (5 domains) from
  `lib/ontology-meta.ts`; the palette is validated for colour-vision
  deficiency and never carries the class alone (labels always on, legend
  with counts, shape separates magenta / aqua).
- Instance graphs are no longer drawn on a ring. `lib/graph-layout.ts`
  puts the object in the middle, what points at it on the left and what it
  points at on the right, one hop per layer; a long layer wraps (its far
  lines are reached by right-angled edges, so no edge crosses a node). In a
  narrow pane a tree becomes an indented list (price) and any other graph
  gets its labels under the nodes (substitute). Labels render at 10–14px
  instead of ~6px. The layout follows the canvas size until the user moves
  the view.
- Legend is a strip under the canvas (it used to cover nodes, and sat
  outside the canvas on `/search` and `/spec`); picking an entry fades the
  rest. Hover / tap emphasises a node's neighbourhood and names its
  relationships level, next to their outer ends; the emphasis clears when
  the pointer leaves the canvas. Zoom and fit buttons sit with the legend
  under the canvas, so nothing covers the drawing. An empty state, a
  readable message when cytoscape throws.
- `SchemaGraph`: the 22 classes and the registry's 34 class-level
  relationships as a graph on the home page and `/schema` (with a class
  panel and a filterable class register).
- `/objects/[type]`: list, graph and inspector as three panes that fill the
  viewport; the inspector lists connected objects by class.
- `/search` and `/spec`: the graph stays in view while the list scrolls;
  `/search` roots the graph at the hits.
- `/codegraph`: the stats row never rendered (it read counts from
  `manifest.json`, which has none) — now read from `graph.json`.

### Pages
- Home: scenario register + ontology graph + classes by domain, with the
  real counts (10,844 nodes / 31,119 relationships; the old tiles were
  hard-coded and wrong).
- `/price`, `/substitute`: three panes that scroll on their own instead of
  one page growing with the part list.
- `KpiStrip`: one column per figure (four KPIs left an empty fifth); a long
  value takes two columns instead of wrapping.
- Chat / Manny, 8D, RFM, ESG, PdM, insights, compliance, lane, standards,
  validation, ops, guided tour: same tokens; tables as hairline rows.

### Fixes found on the way
- `/spec` showed "-" for every score and standard: the page read `score` /
  `standards`, the API sends `rerank_score` and `shared_standards` (or
  `standards` from OpenSearch). The API's spec subgraph also linked no
  standards for real OpenSearch candidates.
- `/validation` always reported `/api/healthz` as failed: the API only had
  `/healthz`, which CloudFront does not route. `/api/healthz` now answers
  the same status (behind auth).
- `/lane`: the "PLAIN" regulation chip matched no lane.
- `/ops/eval`: the text said p95, the figure is the average.
- Guided tour: two steps described controls that do not exist.
- No tab icon: every page asked for `/favicon.ico` and got a 404.
  `app/icon.svg` is the sidebar mark.

### Tests added with the redesign
- `tests/integration/test_web_ontology_meta.py` ties `ontology-meta.ts`
  (labels, domains, node counts, relationships) to the registry and the
  generated dataset.
- vitest: `graph-layout` (placement, wrapping and its corridor, stacked,
  outline and columns by fit, no overlap), `cytoscape-view` (legend, focus,
  fit, detail card, empty state), spec fields. pytest: spec subgraph
  standards, `/api/healthz`.

### Review — CI was failing on two jobs
- web `npm audit --omit=dev --audit-level=high` (dompurify high, next
  moderate) → Next 16.5.1, Tailwind 4.3.5 and patch bumps; audit now 0.
- cdk `npm audit --audit-level=high` (cross-spawn critical) → aws-cdk-lib
  2.279, aws-cdk 2.1150, ts-jest 29.4.15; no high / critical left.
- Workflow: `permissions: contents: read`, checkout / setup-python /
  setup-node v7, `npm run lint` added to the web job.

### Review — API
- `/api/chat`: `persona` is validated (it is formatted into the system
  prompt), `msg` ≤ 4,000 chars; follow-up questions only after `end_turn`;
  the stream generator closes cleanly when the client disconnects.
- Guardrail check covers the whole text in 20K-char chunks — long input was
  truncated before, so its tail was never screened.
- Chat `compliance_check` tool answers `not_found` / `lookup_failed` for a
  component it cannot read, instead of a verdict on a synthesized part.
- Auth: a failed JWKS refresh keeps the cached keys, a rotated `kid` is
  picked up (refetch at most once per 60 s), no keys at all is `503` +
  `Retry-After`, and verification no longer runs on the event loop.
  The JWKS download no longer runs under a lock every request takes: a
  request whose key is cached is verified while another thread refreshes;
  one whose key is not cached waits for that download.
- `/healthz` answers 503 with the list when a router failed to import.
- Input bounds (→ 422) on search, spec match, substitute, insights and RFM.
- PdM alarms use per-metric thresholds and are marked as simulated
  (`alerts_simulated`, `simulated`); `/api/ops/ingest` reports `synthetic`.
- Search: `_source` excludes the embedding; the reranker is skipped without
  a Bedrock call when no model is configured. Swallowed Neptune failures in
  RFM / ESG / PdM are logged.
- Pins: FastAPI 0.168, Starlette 1.10, uvicorn 0.56, sse-starlette 3.7.2,
  pydantic 2.14.4, boto3 1.44.23 (verified with a local uvicorn run of
  `/api/chat` and `/api/eight-d`). Held: rdflib 7.6.0 (breaks
  `Dataset.update` in `tests/ontology/test_upload.py`), httpx 0.29,
  opensearch-py 3.

### Review — web
- 「중단」 on `/chat`, Manny and `/eight-d`: cancels the stream, keeps what
  arrived, marks the turn as stopped (never replayed as context).
- `/pdm` and `/esg` read the fields the API returns — they rendered "-" for
  every sensor and KPI before. Plant selectors use real plant ids.
- `KpiStrip` uses the dark theme tokens (values were near-invisible on
  `/insights`, `/rfm`, `/esg`).
- Eight sample ids that match no node in the graph (price, substitute,
  compliance, guided tour) replaced with real ones whose data fits the label.
- Page copy matches the implementation: Sonnet 5.5 / Haiku 4.5, Titan v2
  KNN + RRF (no reranker), template summary on `/insights`, REACH-SVHC +
  RoHS on `/compliance`, no AgentCore.
- `sseStream` delivers exactly one `stop`; a body that closes early shows a
  notice. Form pages keep only the latest response. Markdown links open in a
  new tab. The persona follows changes made in another tab. `/ops` views can
  retry after an error. Dead code removed; ESLint warnings 32 → 20.
- A persona switch made in another document (the page behind the Manny
  modal, Manny's chips, another tab) no longer clears a `/chat` or Manny
  conversation or cancels an answer still streaming; only a switch made in
  that document starts a new conversation (`ownSwitches`).
- Free-text inputs carry the API's `max_length` (`lib/input-limits.ts`,
  contract-tested) and `/spec` does not submit an empty requirement, so the
  new input bounds no longer surface as a raw 422.

### Review — infra and scripts
- Observability: task-count alarms read `ECS/ContainerInsights` (the web
  alarm had no data in `AWS/ECS`), new API task-count alarm, guardrail-block
  metric from a log metric filter.
- Edge: Cognito logout URLs match the live client (root + `/api/auth/logout`).
- `infra-cdk/test/app.test.ts` synthesizes the real `bin/app.ts`; deprecated
  `addDependency` calls replaced.
- `scripts/deploy.sh` restores the SSM tags when a tag write fails half-way.
- API and web images run as an unprivileged user; `.git`, `infra-cdk/`,
  `docs/`, `tests/` are out of the Docker build context.
- `docs/runbooks/deploy-production.md`: origin-verify prerequisites.

Tests since 0.7.1: pytest 419 (+39), vitest 135 (+57), cdk Jest 53 (+5).

## 0.7.1 — 2026-10-26 (chat progress streaming)

The chatbot no longer looks frozen while it works: it says what it is about
to look up before each tool call, and `/chat` and Manny draw the turn as it
streams — note, tool card, answer.

### Measured first (ADR-013)
- Bedrock, the API middleware stack and CloudFront all stream (deltas spread
  evenly; `Compress: false`). In-VPC with real tools the first visible text
  came at **17.1 s**: Sonnet 5.5 wrote no text between tool calls.
- With one prompt line the first note arrives at **2.1 s**, then one per tool
  round. `between_tools` and `thinking.display` variants were measured and
  not adopted (slower overall / English reasoning summaries).
- The final answer after tool results is still held ~8 s upstream and then
  bursts; the UI shows "결과를 정리하고 있습니다…" for that wait.

### Changes
- `api/routers/chat.py` — system prompt: one short Korean sentence before each
  tool call; the final answer must stand on its own. No SSE contract change.
- `web/lib/agent-steps.ts` (new) — folds `delta` / `tool_call` / `tool_result`
  / `stop` into ordered text / tool steps; tool cards get a row-count hint
  (`42행`, `3건`, `오류: …`); a stream that stops mid-tool closes the card as
  "중단됨".
- `web/components/AgentSteps.tsx` (new) — renders the steps on `/chat` and
  Manny: muted progress notes, tool cards (spinner while running, Cypher on
  click), the answer as Markdown, and a waiting line between steps. Replaces
  Manny's `…` placeholder and `tool:` footer.
- History / MD / PDF use every text step joined by blank lines.
- Tests: pytest 380 (+1), vitest 78 (+7).

## 0.7.0 — 2026-10-26 (multi-turn chat · immutable image tags · Tailwind CSS 4)

The chat agent now keeps the conversation, releases are immutable
`:<git sha>` images rolled out through CloudFormation, and the web moves to
Tailwind CSS 4 with the v3 look preserved.

### Highlights
- `/chat` and Manny answer follow-ups in context ("두 번째 협력사는?") —
  client-held history, replayed as text, guardrail-screened (ADR-012)
- ECR tags are immutable; the running tag per service lives in SSM and is
  resolved by ComputeStack on every deploy; `scripts/deploy.sh` builds,
  pushes, rolls out and restores SSM on failure; circuit-breaker rollback
- Tailwind 3.4 → 4.3.3: `npm audit --omit=dev` 3 moderate → **0**

### Chat context (`api/services/agent.py`, `web/lib/chat-history.ts`)
- `ChatRequest.history` (earlier turns, oldest first). The web sends only
  answers that stopped with `end_turn` — blocked, failed, cancelled or
  truncated turns are never replayed — at most 6 pairs.
- `agent.history_messages` keeps complete user→assistant pairs (Converse
  needs strict alternation), clips each side to 4K / 6K chars, keeps the
  newest 6 pairs within 24K chars. No reasoning blocks across turns: a
  thinking block is bound to the prefix that produced it, and a persona
  switch changes the system prompt.
- The replayed questions get their own INPUT guardrail check, concurrent with
  the current question's — a forged history is dropped (log event), the clean
  question is still answered; the current question's verdict is unchanged.
- System prompt: earlier answers came from tool results that are not
  replayed. Without it Sonnet 5.5 disowned its own previous answer as
  ungrounded (measured live); with it, it resolves references from them.
- UI: 「새 대화」 on `/chat` (Manny's 「새로」 already existed), a context hint
  under the input, and the model labels now say Sonnet 5.5 (8D: Haiku 4.5).

### Deploy / infra (`infra-cdk/lib/compute-stack.ts`, `scripts/deploy.sh`)
- ECR `IMMUTABLE` + lifecycle (untagged after 14 days, newest 30 kept).
- Task definitions read `/ontology-mfg-dev/image-tag/{api,web}` via
  `valueForStringParameter`; no `:latest` anywhere (Jest).
- ECS deployment circuit breaker with rollback, set on the L1 — the L2 prop
  adds `DeploymentController`, which would replace the fixed-name services.
  `minHealthyPercent 100`: no capacity dip during rollouts.
- `scripts/deploy.sh [--only api|web] [--tag <tag>]`: tag = 12-char git SHA
  (dirty tree refused), builds only missing tags, `cdk deploy compute
  --exclusively --force`, restores SSM on failure, prints tag vs running
  digests. Rollback = `--tag <previous sha>`.

### Web (Tailwind CSS 4)
- `tailwindcss` 4.3.3 + `@tailwindcss/postcss`; autoprefixer removed;
  `tailwind.config.ts` → `@theme` in `app/globals.css` with explicit
  `@source` (app / components / lib).
- `app/tailwind-v3-compat.css` keeps the v3 palette, text line-heights and
  Preflight defaults; gradients use `bg-linear-to-*/srgb`; two `space-y`
  children lost a margin that v4 would now honour.
- Before/after screenshots (Chromium, 1440 px) match up to ≤ 2/255 alpha
  rounding; computed styles of every element on 24 routes, incl. forced
  hover / focus: 0 differences.

### Fixes
- CI: unit suites run with dummy AWS credentials (autouse fixture) —
  `test_upload` signed with real credentials, passing on the dev EC2 and
  failing in CI.

### Known issues
- `memory_save` writes to a DynamoDB table that does not exist and the API
  role has no DynamoDB permission (pre-existing; see `api/CLAUDE.md`).
- `/insights` copy still advertises "Sonnet 4.6 스트리밍", but the endpoint
  is a templated JSON API without an LLM.

### Tests
- pytest 372 → **379**, web vitest 63 → **71**, cdk Jest 38 → **41**.

## 0.6.0 — 2026-10-24 (Sonnet 5.5 · real guardrails · PyJWT auth · registry-driven graph)

Hardening and modernisation release. The chat agent moves to Claude Sonnet
5.5, Bedrock Guardrails are actually applied (the old "passed" SSE events
were unconditional), Cognito verification is rebuilt on PyJWT with full
claim checks + OAuth `state`, the knowledge graph is loaded from a single
ontology registry (all 22 labels, 27 relationship types), and the whole
dependency stack is bumped (FastAPI 0.162, Next.js 16 / React 19, CDK 2.274).

### Highlights
- Chat agent on `global.anthropic.claude-sonnet-5-5` with an `effort` knob
  (`MFG_SONNET_EFFORT`, default `low`); Haiku 4.5 tier unchanged
- Guardrails enforced: input pre-check + output check via `ApplyGuardrail`,
  STANDARD tier (Korean-capable), probe-measured 0/43 benign prompts blocked
  (ADR-011)
- ID-token verification checks signature + `exp` + `iss` + `aud` +
  `token_use=id`; login carries an OAuth `state`; Lambda@Edge hands
  unauthenticated viewers to `/api/auth/login`
- API task role can only *read* Neptune (`neptune-db:ReadDataViaQuery` +
  `GetQueryStatus`) — ADR-002 follow-up closed
- `ontology/registry.py` drives loader, TTL, chat schema prompt and a new
  graph contract test: 10,844 nodes / 31,119 edges from the synthetic
  dataset (the old loader wrote 17 labels + BOM edges only)

### LLM / agent (`api/services/agent.py`)
- **Sonnet 5.5** — `MFG_SONNET_MODEL_ID` default is now
  `global.anthropic.claude-sonnet-5-5` (global profile only, no `apac.*`).
  New `MFG_SONNET_EFFORT` (`low|medium|high|xhigh|max`, default `low`) is
  sent as `additionalModelRequestFields.output_config.effort`.
- **No `temperature`** — Sonnet 5.5 rejects sampling parameters; the chat
  request sends only `maxTokens`, raised 2048 → **8192** because thinking
  counts toward the budget.
- **Reasoning blocks** — content blocks (reasoning / text / toolUse) are
  rebuilt in stream order and replayed unchanged (signature / redacted
  content included) in the tool loop.
- **Tool-result backstop** — any tool result over 40 KB is replaced by a
  truncated preview with an explicit marker (`MAX_TOOL_RESULT_BYTES`).
- **botocore `Config` on Bedrock clients** — connect 5s, read 30s, standard
  retry mode × 2 attempts (was botocore defaults: 60s read, legacy retries).
  Client creation in `api/aws_clients.py` is serialised with a lock.
- **Follow-ups bounded to 5s** (`followups._BUDGET_S`); past the budget the
  chips are skipped. Haiku tier (8D writer, follow-ups, community labeller)
  stays on Haiku 4.5.
- **Chat system prompt** embeds `registry.schema_hint()` — the only labels /
  relationship types that exist, with direction — plus the comma-joined
  list-property convention.

### Guardrails (`api/services/guardrails.py`, `infra-cdk/lib/ai-stack.ts`)
- **Real checks** — `check()` returns a `GuardrailVerdict`
  (`blocked / hits / message / detected`). Input check runs `ApplyGuardrail`
  on the user question only (not on tool results — a Neptune row listing
  SVHC substances must not trip HazardousChemical); a blocked question never
  reaches the model and the stream stops with `guardrail_intervened`. Output
  check runs on the full answer after streaming, so token-level deltas stay
  live. Detect-mode hits surface as "탐지(모니터링)" plus a log line that
  `/ops/guardrail` picks up. An ApplyGuardrail failure fails open with a
  `log` event — it never claims a pass.
- **STANDARD tier** via the `apac.guardrail.v1:0` cross-Region guardrail
  profile. CLASSIC supports English / French / Spanish only and misjudged
  Korean (blocked 5/31 demo samples).
- **Topic modes** — IPConfidential + CompetitorDisparagement **BLOCK**;
  RegulationViolation + HazardousChemical **detect-only** (in BLOCK mode they
  stopped 7/12 ordinary compliance questions). Topic definitions rewritten
  around prohibited *intent* rather than regulation / chemical names.
  Content filter MISCONDUCT: input LOW / output HIGH.
- **`BEDROCK_GUARDRAIL_VERSION`** setting (default `DRAFT`).
- **`scripts/guardrail_probe.py`** — runs the demo samples + 12 ordinary
  compliance questions (must not block) and 10 held-out violations through
  the deployed guardrail; exits 1 on any benign block.

### Auth / security
- **python-jose → PyJWT** — `CognitoJwtVerifier` (`api/middleware_auth.py`),
  shared by the middleware and `/api/auth/whoami` (one JWKS cache, 1h TTL).
  Verifies RS256 signature + `exp` + `iss` + `aud` (= `settings.cognito_client_id`,
  env `COGNITO_CLIENT_ID`) + `token_use=id`, 30s leeway. Invalid tokens get a
  generic `401 {"error": "invalid token"}`.
- **OAuth `state` (login CSRF)** — `/api/auth/login` sets an HttpOnly
  `mfg_oauth_state` cookie (10 min, `path=/api/auth`); `/api/auth/callback`
  returns `400 invalid_oauth_state` on mismatch.
- **Lambda@Edge** — redirects unauthenticated viewers to `/api/auth/login`
  (no more Cognito URL baked in at synth time), bypasses all `/api/auth/*`,
  runtime `nodejs20.x` → `nodejs22.x`.
- **Demo password custom resources removed** from EdgeStack — the repo copy
  of the password is a placeholder, so every redeploy would have reset both
  demo logins. Passwords are managed out-of-band (1Password).
- **Neptune IAM read-only** — API task role `neptune-db:*` →
  `neptune-db:ReadDataViaQuery` + `neptune-db:GetQueryStatus`.
- **Cypher gateway hardening** (`api/routers/chat.py`) — deny-list also runs
  on a comment- and backtick-normalised copy (`LOAD/**/CSV`,
  `` CALL `db`.x() ``); trailing `LIMIT` appended / clamped to 100; results
  truncated at 100 rows / 32 KB with an explicit `truncated` marker.
- **`memory_save` session binding** — `session_id` is injected server-side
  per request; the model can no longer choose (or collide) the partition.

### Infra (CDK)
- **Neptune engine 1.4.7.0 → 1.4.8.1** (in-place minor upgrade, deployed
  2026-10-24; pre-upgrade snapshot `ontology-mfg-dev-neptune-pre-1-4-8-1-20261024`).
  Cluster now has `DeletionPolicy` / `UpdateReplacePolicy: Snapshot`.
- **AOSS data access policy** principals (KB role, loader task role, API task
  role) declared in IaC — the loader and API roles had been hand-added and
  would have been dropped by any CloudFormation update of the policy.
- `aws-cdk-lib` 2.274 · `aws-cdk` CLI 2.1146 · `constructs` 10.8.1.
- Fixed the AIStack Jest test that had failed since `878bbe0` (it still
  expected a `CfnKnowledgeBase`; the KB is intentionally created post-deploy).
- **Loader task role** (hand-made, imported by name) gets a CDK-managed
  `LoaderEmbeddingPolicy`: `bedrock:InvokeModel` on Titan Embed v2 only, so
  `data/load_search.py` can write KNN embeddings.
- **Images** — API image drops `gcc`; web runtime stage removes the base
  image's bundled npm/npx (they carried its fixable HIGH findings). ECR
  enhanced scan: api Critical 17 / High 93 → 0 / 4, web Critical 14 / High 91
  → 0 / 7 — the rest are Debian packages with no fixed version yet.

### Graph / data
- **Chat schema hint carries edge properties** — `registry.schema_hint()`
  renders `(Component)-[:SUPPLIED_BY {leadtime, moq, otd, unit_price_usd}]->(Supplier)`
  (`EdgeSpec.data_props`, contract-tested against loader output). Before, the
  agent read price from the nodes and concluded it didn't exist; verified in-VPC
  that it now binds `r` and answers from the edge.
- **Demo hero part now exists** — every sample (/chat, /compliance, /substitute,
  /price, Manny) starts from `AMZN-CMP-IC-00001`, but the global component
  counter numbered the first IC `00012`, so those demos always fell back to
  synthetic. `boms.py` now assigns the id to the first IC (3 SUPPLIED_BY offers,
  AEC-Q100 + JESD22, benign substances).
- **`ontology/registry.py`** — single source of truth: 22 `NodeSpec`s and the
  edge derivation rules (27 relationship types), Cypher UPPER_SNAKE ↔ TTL
  camelCase. `ontology/schema.ttl` is now generated
  (`python -m ontology.build_ttl`, `--check` for staleness);
  `ontology/upload.py` replaces the schema in its own named graph.
- **`data/load_graph.py`** rewritten — loads all 22 labels (incl. reference
  Region / Standard / Regulation / Substance nodes from `data/reference.py`)
  plus FK-derived edges via batched `UNWIND … MERGE`. Flags: `--reset`
  (DETACH DELETE registry labels first), `--dry-run` (offline counts),
  `--nodes-only`, `--allow-dangling`, `--batch-size`; `--bom-edges` is a
  deprecated no-op. List properties the API reads (standards, substances,
  regulations) are stored comma-joined; read them with
  `api.services.neptune.list_prop()`.
- **`data/load_search.py`** — generates document embeddings (Titan Text
  Embeddings v2, 1024-d, `data/embedding.py`) and recreates the index on
  every full load (AOSS VECTORSEARCH auto-assigns `_id`, so re-runs no longer
  duplicate documents). `--no-embed`, `--keep-index` flags.
- **Synthetic data** — `data/synthetic/sourcing.py` adds SUPPLIED_BY offers
  (lead time / OTD / unit price / MOQ) and MADE_OF sources;
  `data/public/materials.py` adds benign constituent substances;
  `data/synthetic/pipeline.py` generates the full dataset in memory for tests.
- Object-explorer synthetic subgraphs derive from the registry (only real
  relationship types, in their real direction).

### Backend fixes
- **8D model chip** — `_short_model_label` reads family + version from the
  model id (it still said "Sonnet 4.6" while Haiku ran).
- AOSS SigV4 uses `opensearch-py`'s `AWSV4SignerAuth` with refreshable
  credentials (hourly ECS task-role key rotation no longer 403s search
  until the task restarts).
- Synthetic fallbacks no longer 500 when `NEPTUNE_ENDPOINT` is unset.
- `/api/compliance` returns `status: compliant | non_compliant |
  insufficient_data | invalid_input`; no substance declaration ≠ compliant.
  The chat `compliance_check` tool uses the same lookup.
- `/api/eight-d` stream always ends with exactly one `stop`.
- `/api/price` robust to missing offer fields (`price_available` /
  `leadtime_available` flags).
- Pooled Neptune `requests.Session` with one refreshable credential provider.
- `search_semantic` tool returns the application id (`_source.id`), not the
  AOSS `_id`.

### Web
- **Next.js 14 → 16.4.3**, React 19.3.1 (async route `params` unwrapped with
  `use()`), Turbopack builds, jspdf 4.2.1, ESLint 9 flat config, vitest
  4.1.12. Plain `npm ci` works (no `--legacy-peer-deps`); image base
  `node:24-slim`.
- SSE stop contract (`error:<status>`, `fetch_error:…`, `aborted`), stream
  tokens drop late events, unmount cancels, `error` events render.
- `apiUrl()` (`lib/api-base.ts`) builds every API URL; Cytoscape stable
  deps; objects page aborts stale fetches; PDF export rasterizes block-wise
  (no more blank pages on long chats); Manny ESC via a same-origin
  `postMessage` bridge (`lib/manny-bridge.ts`).
- Compliance `insufficient_data` renders as "판정 불가"; price page
  null-guards.

### Dependencies
- Single source of truth: `api/requirements.txt` + new
  `loader/requirements.txt` are the exact pins the images install; root
  `requirements.txt` includes both, so CI tests and `pip-audit`s what ships.
- FastAPI 0.162 · Starlette 1.9 · sse-starlette 3.5 · uvicorn 0.54 ·
  pydantic 2.14 · boto3 1.43 · PyJWT 2.15. Removed unused `gremlinpython`,
  `psycopg` and `requests-aws4auth` from the API (`requests-aws4auth` stays
  in the loader).
- Dev tools: pytest 9.1 · pytest-asyncio 1.4 · ruff 0.17 · black 26 ·
  mypy 2.4 · pip-audit 2.10.
- `api/Dockerfile` no longer installs `gcc`.

### CI / tooling
- `ruff check` and `black --check` are now **blocking**; `pip-audit` on the
  shipped pins; `npm audit --audit-level=high` for web (`--omit=dev`) and
  cdk; web job runs vitest; Node 24.
- Makefile: `PYTHON` defaults to `.venv/bin/python` (falls back to
  `python3`); `make load-graph` runs `--reset`.

### Tests
- pytest 175 → **372**; web vitest **63**; cdk Jest **38**. New:
  `tests/integration/test_graph_contract.py` (every label / relationship /
  property the API's Cypher reads ⊆ loader output), `test_chat_tools.py`,
  `test_registry.py`, `test_list_props.py`, `test_aws_clients.py`, ops tests.

### Deploy notes
- **Deploy EdgeStack before the new API image** — the new `/callback`
  rejects a login without `state`, and the old Lambda@Edge sends viewers
  straight to Cognito without one. See `docs/runbooks/deploy-production.md`.
- Never cross a Neptune *major* version through CloudFormation — snapshot
  and upgrade with the CLI first, then align `engineVersion`.
- `make load-graph` (`--reset`) must run at least once so edges from the old
  loader don't linger.

## 0.5.6 — 2026-05-15 (token-level streaming)

Chat responses now paint incrementally token-by-token instead of arriving
as one block when the model finishes. The previous implementation buffered
the full Bedrock response and emitted a single delta — even short answers
felt slow. gcc has always done this right; we now match.

### Performance / UX
- **`api/services/agent.py` switched from `converse(...)` to
  `converse_stream(...)`** — every `contentBlockDelta` event is forwarded
  to the SSE client as its own `delta` event the moment it arrives.
  Time-to-first-byte goes from ~2-5s (whole-answer wait) to ~300-600ms
  (first token).
- **Tool input streaming** — `toolUse.input` arrives as partial JSON
  chunks across multiple `contentBlockDelta` events; accumulated and
  parsed at `messageStop`. Malformed streams fall back to `{}` with a
  warning instead of crashing the agent loop.

### Tests
- 172 → **175** passing. Updated `test_agent_service.py` to mock the
  streaming event shape (`{"stream": [...]}`); added explicit tests for
  per-chunk delta emission and malformed-JSON tool-input fallback.

### Notes
- The mfg edge stack already excludes `ORIGIN_RESPONSE` Lambda@Edge from
  `/api/*` paths, so CloudFront does NOT buffer the chunked SSE body. No
  edge changes required for this to work end-to-end.

## 0.5.5 — 2026-05-15 (Manny popup + SSE stream hardening)

Manny launcher now opens a dedicated chat surface (popup window or
in-page modal) and the chat SSE generator guarantees a terminal event
even on mid-stream failure.

### Features
- **`/manny` route** — chat-only popup page (no sidebar / top bar /
  floating button). LayoutShell branches on pathname to suppress chrome.
  Full chat surface with persona switcher, sample queries, follow-up
  chips, and same `/api/chat` backend.
- **UA-branching launcher** — `FloatingChat.tsx` rewritten:
  - Chromium (Chrome / Edge / Brave / Opera) → in-page iframe modal
    targeting `/manny`. Same-origin → Cognito + SSE both work.
  - Firefox / Safari → `window.open` with popup features (480×760).
  - Popup blocked or downgraded to tab → in-page modal fallback.
  - ESC closes modal.
- **`LayoutShell.tsx`** — client-side chrome dispatcher. New file; moves
  the sidebar/top-bar/FloatingChat rendering out of `app/layout.tsx`
  (which is a server component) so we can `usePathname()` to skip
  chrome on `/manny`.

### Reliability
- **`/api/chat` mid-stream exception hardening** — `chat.py`'s SSE
  generator now wraps the `runner.run_stream()` loop in
  `try/except/finally`. Any unexpected exception (e.g. `as_event`
  serializer failure, follow-up call corner case) emits a synthetic
  `error` + `stop` event so the client never sees a silent connection
  drop. Stack trace logged to CloudWatch via `log.exception(...)`.
- **`stop` event always reaches the client** — even if the inner loop
  exits without emitting one (`stream_end` reason), the `finally` block
  guarantees it. Mirrors the `final` event pattern from gcc.

### Notes
- **CloudFront SSE invariants already in place** — mfg's edge stack
  attaches Lambda@Edge only at `VIEWER_REQUEST` (auth), never at
  `ORIGIN_RESPONSE`, so CloudFront does not buffer the chunked SSE
  body. SSE compression disabled on `/api/*` paths (commit `d480108`).
- **maxTokens per scenario** — chat uses `2048` (`agent.py:92`);
  separate from 8D writer (`1500`) and insights. Stop-reason
  `max_tokens` is therefore a real truncation signal, not a default.

## 0.5.4 — 2026-05-15 (Manny floating chatbot + top bar fix)

Port of the global floating chatbot pattern from `ontology-for-gcc` and
fix for the layout top bar overlap.

### Features
- **`web/components/FloatingChat.tsx`** — Manny (매니), the manufacturing
  mascot chatbot. Bottom-right fixed button on every page → slide-in
  right drawer with persona-aware welcome prompts (5 sample queries per
  buyer/engineer/quality/scm/plant), multi-turn chat against `/api/chat`,
  tool-call footer, and v0.5.3 follow-up chips. ESC closes; persona
  switch resets the session.
- Naming: "Manny" mirrors the gcc/mfg sister-project mascot pattern
  (Cally ↔ Manny). Branded with the existing mfg accent-blue gradient +
  wow-orange AI badge.

### Fixes
- **Top bar no longer overlaps content** — `web/app/layout.tsx` was using
  `absolute top-3 right-6` for the GuidedTour + PersonaSwitch chip row,
  which overlapped every page's ScenarioHeader. Switched to gcc's flex
  pattern: a fixed-height (`h-12`) sibling above `{children}` inside a
  `flex h-screen overflow-hidden` shell.

### Not ported (from gcc)
- Popup-window / Chrome iframe-modal fallback for `/cally` — gcc needs
  this because the chat surface IS a separate popup; mfg's primary chat
  surface is the full `/chat` page, so the drawer alone is enough.
- `StationChatPanel` — gas-station-domain specific, no mfg analogue.

## 0.5.3 — 2026-05-15 (follow-up chips on /chat)

Port of the headline UX feature from `ontology-for-gcc`: after every chat
turn, the agent suggests 3 short Korean follow-up questions tuned to the
active persona's domain KPIs. Click → sent as the next user turn.

### Features
- **`api/services/followups.py`** — Bedrock Haiku 4.5 generator (300
  tokens, temperature 0.7, ~600ms p50). Persona tone table maps each of
  the 5 mfg personas (buyer / engineer / quality / scm / plant) to its
  domain KPIs from the 22-class ontology. Empty / failed calls degrade to
  `[]` — never propagated into the SSE stream.
- **`suggested_followups` SSE event** — emitted by `/api/chat` immediately
  before `stop`, with `items: string[]`. Added to the Pydantic
  discriminator union in `api/schemas/sse.py` so the wire contract stays
  typed.
- **Chat UI chips** (`web/app/chat/page.tsx`) — clickable rounded buttons
  below the last assistant response, only visible when not streaming and
  the model returned 1–3 items. Click → `sendMessage(q)`. Cleared on
  persona switch, new turn, and empty results.

### Tests
- 163 → **172** passing. New: `tests/api/services/test_followups.py` (7
  cases — persona coverage, parser bullet/length filters, empty-input
  short-circuit, Bedrock failure isolation, unknown-persona fallback) +
  2 new SSE integration tests in `tests/api/routers/test_chat.py`.

### Not ported (from gcc)
- `ChatThread` / `ToolCallPanel` component extraction — current chat
  inlines these and the existing layout works.
- `AgentCore Memory write_event` — mfg's `services/memory.py` already
  covers session-scoped facts; full short/long namespace split deferred.
- `services/persona.py` KPI registry — followup tones serve as the SSOT
  for now; if a second router needs them, promote to a registry then.

## 0.5.2 — 2026-05-15 (cleanup + env alignment)

Project-analysis pass: removed dead routes, aligned Python toolchain to the
declared 3.12, added cross-cutting integration coverage, and wired CI.

### Removed
- **5 legacy persona route groups** — `web/app/(buyer|engineer|quality|scm|plant)/`
  were dead and unlinked (sidebar drives to canonical `/search`, `/insights`,
  etc.); `tsc --noEmit` confirms zero external references. Cuts ~30 stale
  `page.tsx` files. CLAUDE.md previously flagged these as "dead and unlinked".

### Environment
- **`pyproject.toml`** — declares `requires-python = ">=3.12"` and centralizes
  ruff/black/mypy/pytest config (was scattered or missing). Locks the
  toolchain that CLAUDE.md mandates.
- **`requirements.txt`** — adds `python-jose[cryptography]`, `sse-starlette`,
  pins `starlette<0.42`. These were de-facto dependencies of `api/main.py`
  but missing from the manifest; fresh 3.12 envs broke without them.
- **`make venv`** target — one-shot Python 3.12 venv bootstrap.

### Tests
- **`tests/integration/test_scenario_contracts_e2e.py`** — locks v0.5.0
  contract work: every sync scenario endpoint must declare a Pydantic
  `response_model`, all 12 routes must be wired, OpenAPI metadata must be
  non-empty. Fails fast on contract regressions.
- 159 → **163** passing under Python 3.12.

### CI
- **`.github/workflows/ci.yml`** — three parallel jobs on push/PR to main:
  api (pytest 3.12 + ruff + black), web (tsc + Next build), cdk (Jest
  invariants). Closes the gap CLAUDE.md never had to fill while the demo
  was hand-deployed.

### Harness-eval
- Re-scored against the standard checklist: 5/16 → 7/16 PASS. The unchanged
  overall (1.6/F) is expected — the standard rubric measures Claude Code
  plugin adoption (hooks/skills/agents/deny-list), which is orthogonal to
  the manufacturing PoC scope. Full multi-agent eval (the rubric that
  produced the v0.4.0 7.8/B) needs separate re-run.

## 0.5.1 — 2026-05-09 (patch)

`/simplify` review pass on 0.5.0 — three review agents (reuse / quality
/ efficiency) found 11 actionable items, 9 are fixed here. Test suite
stays at 159/159 green; pure runtime improvements + tightening.

### Performance
- **`/api/ops/eval` parallelization** — 30 wow queries now run via
  `ThreadPoolExecutor(max_workers=8)` instead of serial. Wall time drops
  from ~6–15s to ~1.5–3s. The "라이브 실행 (30 쿼리)" button on the
  ops console feels comparable to the SSE flows now.
- **`/api/ops/eval` history cache (30s)** — separate cache for the
  durable history trend. Previously the 10-min cached fast path was
  burning a DynamoDB query on every poll; now both paths consult an
  in-memory cache that busts when a fresh run lands.
- **Cached AWS client factories** — `api/aws_clients.py` gains
  `dynamodb()` and `cloudwatch_logs()` (existing factories: bedrock-
  runtime, bedrock-agent-runtime, secretsmanager, s3). `ops.py` now
  uses these instead of constructing fresh `boto3.client(...)` per
  call.

### Correctness
- **`/api/ops/eval` concurrency lock** — `threading.Lock` around the
  fresh-run branch prevents two concurrent `run=true` requests from
  both executing the 30 queries and double-writing the same run id to
  DynamoDB.
- **DynamoDB TTL attribute** — eval-history items now carry a `ttl`
  numeric attribute (90 days) so the table self-prunes when DynamoDB
  TTL is enabled on it. Prevents unbounded growth.

### Quality
- **`GuardrailEvent.result`** — `Literal["passed", "blocked"]` (was
  raw `str`). Matches the rest of `api/schemas/sse.py` discriminator
  pattern.
- **`_MODEL_LABELS` constants** — Haiku/Sonnet/Opus chip labels pulled
  out of `_short_model_label`'s function body into a single table at
  module top. Future model renames touch one line.
- **Single SSE serializer** — both `chat.py` and `eight_d.py` now
  call `api.schemas.sse.as_event()` instead of inline `{event:..., data:
  json.dumps(...)}` (chat) or a 7-line shim (eight_d). The shim is
  deleted.
- **`Candidate` shared type** — `SubstituteCandidate` and `SpecCandidate`
  unified into one model in `api/schemas/__init__.py` with both names
  preserved as aliases for call-site clarity.

### Skipped (review notes)
- `_LooseModel` (response shapes) vs `_LooseEvent` (SSE discriminators)
  — different conceptual roles, kept separate.
- `_InlineExecutor` test helper — single use, will promote to conftest
  when a second SSE test needs it.
- DynamoDB helper extraction across `memory.py` + `ops.py` — valid but
  out of scope; deferred to ADR-009 + `api/services/ddb.py`.

## 0.5.0 — 2026-05-09

Closes the four broader recommendations from the harness-eval Full
report (0.4.0 / 7.8 → expected ~9.0+). Coverage strengthening across
contracts (Pydantic), CDK invariants (IAM + SSE compression), SSE
event vocabulary unification, and durable eval history.

### Highlights
- Typed `response_model` on all 7 sync scenario routers — OpenAPI
  spec is now machine-usable, not `{}` blobs
- CDK Jest tests now lock the IAM-scope and CloudFront-SSE-compression
  invariants — regressions fail-fast in CI
- SSE event vocabulary centralized — single Pydantic source of truth
  + matching TypeScript discriminated union
- `/api/ops/eval` runs persisted to DynamoDB → cross-deploy trend
  visibility

### Features
- **feat(api/schemas)** — New `api/schemas/__init__.py` with Pydantic
  response models for `SearchResponse`, `SubstituteResponse`,
  `ComplianceResponse`, `PriceResponse`, `SpecMatchResponse`,
  `SupplierRfmResponse`, `PdmResponse`. All routers now declare
  `response_model=` so FastAPI auto-validates outbound shape and the
  OpenAPI spec carries field descriptions.
- **feat(api/schemas/sse)** — Single source of truth for the 9-event
  SSE vocabulary (`PhaseEvent`, `PhaseDoneEvent`, `DeltaEvent`,
  `ToolCallEvent`, `ToolResultEvent`, `GuardrailEvent`, `LogEvent`,
  `ErrorEvent`, `ResultEvent`, `StopEvent`). `as_event()` helper
  formats any model into sse-starlette's `{event, data}` shape.
- **feat(web/lib/sse-events.ts)** — Mirroring TypeScript discriminated
  union with `isEvent<T>()` type-narrowing helper. Producer and
  consumer now reference the same contract.
- **feat(infra-cdk)** — Two new CDK Jest assertions:
  - `compute-stack.test.ts` rejects any IAM policy granting
    `Action: "*"` on `Resource: "*"` (allow effect) on task roles.
  - `edge-stack.test.ts` requires at least one CloudFront cache
    behavior with `Compress: false` (locks ADR-007 invariant).
- **feat(api/ops/eval)** — Each eval run is now persisted to
  DynamoDB table `ontology-mfg-dev-eval-history` (PK `partition`,
  SK `run_id` ISO timestamp). Endpoint response now carries
  `history: List[...]` with the most recent 30 runs so the UI can
  plot trends without a second call. Best-effort write — DynamoDB
  failures fall back silently to in-memory.

### Internal
- Same `_LooseModel` base (`extra="allow"`) used across both schema
  modules so router-side enrichment fields (`_synthetic`,
  `model_label`, `total_s`, etc.) survive validation.
- `eight_d.py` `_sse_event` now thin-shims over `api.schemas.sse.as_event`
  so future emit sites can use typed Pydantic models without
  rewriting all 9 yield points at once.

## 0.4.1 — 2026-05-09 (patch)

Top-3 fixes from the harness-eval Full report (7.8/B → expected ~8.5+
on next run). Pure config + test changes; no application surface modified.

- **fix(safety)** — Add `permissions.deny` block to `.claude/settings.local.json`
  with 53 entries covering destructive `git`/`aws`/`docker`/`curl|sh`/`npm`
  patterns (rm -rf, push --force, iam delete-*, kms schedule-key-deletion,
  pipe-to-shell egress, system prune, npm publish, eval/exec). Closes the
  single highest-leverage harness-safety gap surfaced by the safety
  evaluator.
- **fix(test)** — Add `tests/api/routers/test_objects.py` (45 tests)
  covering `_validate_label` allowlist (incl. Cypher-injection rejection),
  `_flatten_node` for all 3 Neptune wire formats, `_to_list_item` rank
  scoring per label, the 3 `/api/objects/*` endpoints, and the ADR-006
  no-dangling-edge invariant on synthesized subgraphs.
- **fix(test)** — `test_insights::test_insights` previously failed with
  `KeyError: 'region'`; mock now includes the `region` field. `make test`
  exits 0 cleanly for the first time. Removed the "ignore this failure"
  notes from root and `api/CLAUDE.md`.
- **fix(test)** — `test_price` mock was missing `unit_price_usd`; added.
- **fix(test)** — `test_eight_d` rewritten for the SSE pipeline (v0.3.0
  introduced SSE; the test was still asserting against pre-SSE JSON
  shape). Now drains the async body_iterator via `asyncio.run()` and
  asserts `phase`/`result`/`stop` events arrive with the markdown +
  8 sections in the result event. Module-level `_BEDROCK_POOL` is
  swapped for an inline executor in the test to avoid event-loop
  cross-pollution between tests.
- **fix(test)** — `test_draft_returns_8_sections` (eight_d_writer)
  switched from `invoke_model` mock to `converse` mock matching the
  actual writer pathway (introduced in v0.3.0).

Test suite: **159 / 159 passing** (was 156 / 158 with 2 pre-existing
mocked-API failures + 1 pollution failure).

## 0.4.0 — 2026-05-09

### Highlights
- 8D writer flipped to Haiku 4.5 + maxTokens 1500 — fallback no longer fires on every call
- 8D PDF export added; underlying renderer extracted to a reusable `lib/pdf-export.ts`
- Validation report now reads live Neptune counts via `/api/ops/ingest`
- Hero title rephrased to "온톨로지/Agentic AI" to reflect the agentic layer
- 8D Bedrock phase chip now shows the actual runtime model name (Haiku 4.5 / Sonnet 4.6)

### Features
- **perf(8d)** — Switch the 8D writer from Sonnet 4.6 to Haiku 4.5 (`settings.haiku_model`,
  CRIP `global.anthropic.claude-haiku-4-5-20251001-v1:0`). Cap `maxTokens` 3000→1500 since
  each D-section is 1–3 Korean sentences. Average pipeline drops from ~36s (timeout +
  fallback) to ~6–10s (real LLM result). The 25s budget + deterministic fallback stay as
  a safety net.
- **feat(8d)** — PDF download button (jsPDF + html2canvas) on `/eight-d` next to
  MD copy / MD download. White A4 with title bar, incident metadata strip,
  and 8 D-section cards with orange left-border accent. Falls back to splitting
  markdown headings if the SSE result didn't carry `sections`.
- **feat(web)** — `web/lib/pdf-export.ts` — reusable export pipeline shared by chat
  and 8D pages. Configurable per-section `accentColor` lets each scenario keep its
  visual identity (sky/emerald for chat, orange for 8D) while sharing the
  off-screen-DOM → html2canvas → jsPDF pipeline.
- **feat(8d)** — Bedrock phase chip label is now derived from the actual model id
  passed in the SSE phase event. Backend `_short_model_label()` maps CRIP ids to
  user-friendly names (Haiku 4.5 / Sonnet 4.6 / Opus). UI prefers the server-emitted
  label over the static fallback.
- **ux(home)** — Hero title "온톨로지 그래프" → "온톨로지/Agentic AI" so the agentic
  layer (Bedrock Converse, tool-use, AgentCore Memory) is visible in the lead message.

### Fixes
- **fix(validation)** — `/validation` page now calls `/api/ops/ingest` on mount and
  on the refresh button instead of leaving 6 of 8 rows as a static
  "Neptune 직접 쿼리 필요" placeholder. Pass/fail rendered with actual counts vs
  spec § 8.4 minimums; auto-runs at page load. Layout aligned with the rest of the
  project (`max-w-4xl mx-auto` + ScenarioHeader).
- **fix(home)** — Forced `<br/>` removed from hero `<h1>`. Title now flows on a
  single line on wide screens, wraps naturally on narrow ones — matching the
  description paragraph behaviour.

### Internal
- v0.3.0 annotated git tag attached to commit `2c2ab56`.
- Chat scenario log PDF refactored onto the shared helper — chat code shed
  ~80 lines of duplicate canvas/PDF setup.

## 0.3.0 — 2026-05-09

### Highlights
- Operations console rewritten end-to-end (5 areas: ingest / guardrail / memory / eval / trace)
- Code knowledge graph (graphify) integrated as same-origin viewer with LLM-labelled communities
- 8D pipeline now SSE-streamed with live phase chips + markdown rendering
- Deterministic read-only guard on the chat tool's Neptune gateway (Kiro-flagged Cypher injection)
- UI alignment unified across all 12 scenario pages and the home hero

### Features
- **feat(ops)** — `/api/ops/{ingest,guardrail,memory,eval,trace}` rebuilt to mirror retail's contract:
  Neptune label/edge counts (with 22-class fallback), CW guardrail event window plus 4 mfg topic
  cards (IP / Competitor / Regulation / Hazardous), DynamoDB memory snapshot, 30 mfg-domain wow
  query scoreboard with live re-run, agent-service trace ring buffer.
- **feat(codegraph)** — graphify AST extraction integrated as a same-origin `/codegraph` page:
  iframe + manifest stats + report/json links, fullscreen mode, MD copy/download. 188 communities
  labelled with intuitive Korean names via Bedrock Haiku 4.5 (e.g. "인사이트 분석 라우터",
  "Cytoscape 그래프 뷰", "8D 리포트 생성기"). Both node tooltips and the left legend reflect
  the labels.
- **feat(8d)** — `/eight-d` converted from sync JSON to SSE EventSourceResponse. Live phase chips
  for Neptune / KB / Bedrock stages, markdown report assembled server-side, copy + download
  buttons. 25s in-process timeout preserves the deterministic fallback so 504s never surface.
- **feat(sidebar)** — AWS logo button on the right of the header, click-cycles through 4 presets
  (AWS / Demo Blue / Hi-Tech MFG Demo / Auto Electronics) with localStorage persistence; designed
  for live-demo brand swap without a redeploy.

### Fixes
- **fix(security)** — `_tool_neptune` in chat now applies a regex deny-list for write/destructive
  Cypher (CREATE / DELETE / DETACH DELETE / SET / REMOVE / MERGE / DROP / FOREACH / LOAD CSV /
  CALL db./dbms./apoc.write). Prompt-injection through the agent can no longer mutate the graph;
  blocked queries return a structured error so the LLM can course-correct.
- **fix(api+web)** — `/eight-d` 504 (Bedrock > 30s gateway timeout) eliminated by 25s
  ThreadPoolExecutor budget; client-side Cytoscape exception on Product/Module/Component fixed
  by Neptune-internal-id → app-id mapping in subgraph builder + frontend dangling-edge filter.
- **fix(auth)** — Cognito logout matched the registered LogoutURL by appending the missing
  trailing slash, eliminating the "Required String parameter 'redirect_uri' is not present"
  error on sidebar logout.
- **fix(web)** — main-page hero description no longer wraps at the third scenario card; all 12
  main pages now use a consistent two-tier width system (`max-w-4xl mx-auto` form-narrow,
  `max-w-7xl mx-auto` wide-grid) so `/insights`, `/rfm`, `/esg`, `/pdm`, `/compliance`,
  `/search`, `/spec` no longer left-align against the sidebar.
- **fix(web/docker)** — Next.js standalone runtime now explicitly copies `public/`, fixing 404s
  on `/codegraph/*` and any future static asset.
- **fix(build)** — `.dockerignore` excludes `web/.next/`, `web/node_modules/`, `tsconfig.tsbuildinfo`
  so stale local build artefacts can no longer enter the docker context (previously caused
  pre-edit JSX class names to ship in apparently fresh builds).
- **fix(web)** — CytoscapeView hardened against malformed graph data: node-id dedupe, dangling
  edge filtering, try/catch around `cytoscape()` with readable error UI, stable `onNodeTap` ref
  to stop unnecessary remounts.

### Internal
- agent service now records each tool_call in a 200-deep in-process ring buffer
  (`recent_traces(limit, session_id)`) consumed by `/api/ops/trace`.
- 4 SVG logo presets shipped under `web/public/logos/`.
- graphify post-processor `scripts/label_communities.py` regenerates community labels via
  Bedrock when graph.json changes.

## 0.2.0 — Plan 1/2 baseline
- 12 retail-style scenario pages, 22 ontology-class object explorer
- 5-persona context, dark theme design system
- Cognito auth gate + custom domain (mfg-ontology.whchoi.net)

## 0.1.0-foundation
- Project skeleton + standards mapping (Phase 0)
- Synthetic data generators (Phase 1)
- 6 CDK stacks (Phase 2)
