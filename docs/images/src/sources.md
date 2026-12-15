# Sources of the architecture figure

Where each value in `docs/images/architecture-detail-*` comes from. Checked on
2026-12-14. "Account" means a read-only `describe` / `list` call on the deployed
environment; nothing in the figure names an account, an ARN or a resource.

## Layout

| Claim | Value | Source |
|---|---|---|
| Stacks | 6 CDK stacks; only the edge stack is in us-east-1 | `infra-cdk/bin/app.ts` |
| CloudFront | custom domain with an ACM certificate, caching disabled, compression off, a verify header added to origin requests | `infra-cdk/lib/edge-stack.ts`, `infra-cdk/lib/origin-verify.ts`, ADR-007 |
| Lambda@Edge | viewer-request, Node.js 22; no sign-in cookie → 302 to the API's login | `infra-cdk/lib/edge-stack.ts`, `infra-cdk/lib/lambda-edge/index.js.tmpl` |
| Cognito | hosted UI, authorization code grant, 6 groups, self sign-up off; the API verifies the ID token | `infra-cdk/lib/edge-stack.ts`, `api/middleware_auth.py` |
| ALB | internet-facing, 2 Availability Zones, listener HTTP 80, security group admits the CloudFront origin-facing prefix list, forwards only with the verify header (default 403), `/api/*` to api and the rest to web | `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/network-stack.ts`, account |
| VPC | shared with the sister project, 2 Availability Zones, public and private subnets, 2 NAT gateways | `infra-cdk/lib/network-stack.ts`, account |
| VPC endpoints | interface endpoints for Bedrock runtime, ECR, CloudWatch Logs, Secrets Manager and STS (among others), a gateway endpoint for S3 | account |
| api service | 2 tasks, 1 vCPU, 2 GB, ARM64, port 8000 | `infra-cdk/lib/compute-stack.ts` |
| web service | 2 tasks, 0.5 vCPU, 1 GB, ARM64, port 3000, Next.js 16 | `infra-cdk/lib/compute-stack.ts`, `web/package.json` |
| loader task | 1 vCPU, 2 GB, ARM64; runs only the steps it is given; the graph step empties the graph first | account (task definition), `loader/run.sh` |
| Read-only Cypher | deny-list before the query is sent, 100 rows / 32 KB; the API role holds read actions only | `api/services/cypher_guard.py`, `infra-cdk/lib/compute-stack.ts`, ADR-002 |
| Aurora PostgreSQL | Serverless v2, 0.5 to 2 ACU, one jsonb table `mfg_docs`, port 5432 | `infra-cdk/lib/data-stack.ts`, `api/services/store.py`, account |
| Neptune | Serverless, 1 to 8 NCU, engine 1.4.8.1, IAM authentication, port 8182 | `infra-cdk/lib/data-stack.ts`, account |
| Ontology size | 22 classes, 27 relationship types | `ontology/registry.py` |
| Bedrock | chat on `claude-sonnet-5-5` (global inference profile) with `converse_stream` and a tool loop; Guardrails on the question and the answer; Haiku 5.5 for the 8D draft and follow-ups; Titan Embed v2, 1024 dimensions | `api/config.py`, `api/services/agent.py`, `infra-cdk/lib/ai-stack.ts`, ADR-009, ADR-011 |
| OpenSearch Serverless | VECTORSEARCH collection; BM25 and k-NN fused by RRF; one document per node of the 15 entry classes | `infra-cdk/lib/data-stack.ts`, `api/services/search.py`, `data/load_search.py` |
| CloudWatch | log retention 1 month, 6 alarms, 1 dashboard | `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/observability-stack.ts` |
| ECR, SSM | immutable image tags; the tag each service runs is an SSM parameter | `infra-cdk/lib/compute-stack.ts`, `scripts/deploy.sh` |
| Security groups | Neptune 8182 and Aurora 5432 admit the api security group only | `infra-cdk/lib/network-stack.ts` |

## Paths

| Claim | Value | Source |
|---|---|---|
| api → Bedrock | through the `bedrock-runtime` interface endpoint (private DNS on) | account |
| api → OpenSearch Serverless | inside the VPC the collection name resolves to the OpenSearch Serverless VPC endpoint (private hosted zone with a wildcard record); the collection's network policy also allows public access. Packets were not traced | account; the loader run of 2026-12-14 reached the collection from the private subnets |
| api → Cognito | token exchange and JWKS go to us-east-1 through a NAT gateway (no endpoint for Cognito in the VPC) | `api/routers/auth.py`, `api/middleware_auth.py`, account |
| Failure paths | synthetic fallback per scenario; Bedrock calls bounded to 25 s; the document store falls back to memory and says so; ECS deployment circuit breaker with rollback | `api/routers/*.py`, ADR-003, ADR-014, `infra-cdk/lib/compute-stack.ts` |

## Measured values

| Claim | Value | Source |
|---|---|---|
| First visible text of a chat turn | 2.1 s with progress notes, 17.1 s before | ADR-013, measured in the VPC on 2026-10-26 (one-off task, real Neptune) |
| Answer after tool results | starts about 8 s after the call | ADR-013, same measurement |
| Graph size | 10,844 nodes, 31,119 edges | loader run of 2026-10-25, `python -m data.load_graph --dry-run` |
| Search index | 4,370 documents, 15 entry classes | loader log of 2026-12-14 |
| Index reload | 72 s | loader log of 2026-12-14: step start 14:52:50 UTC, done 14:54:02 UTC |

No load test was run; the figure has no throughput or concurrency number.

## Prices (Seoul Region, AWS Price List API, effective 2026-12-01)

| Claim | Value | Source |
|---|---|---|
| NAT gateway | 0.059 USD per GB processed, 0.059 USD per hour | Price List API, `AmazonEC2`, usage types `APN2-NatGateway-Bytes` / `-Hours` |
| Interface endpoint | 0.01 USD per GB (first 1 PB a month), 0.013 USD per endpoint-hour | Price List API, `AmazonVPC`, usage types `APN2-VpcEndpoint-Bytes` / `-Hours` |
| ALB responses to CloudFront | no charge for data an AWS origin (such as a load balancer) sends to CloudFront. Requests CloudFront sends to the origin (POST, PUT) are billed as data transfer out to origin; the figure gives no rate for them | [Amazon CloudFront pay-as-you-go pricing](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/) |

The charge of the OpenSearch Serverless VPC endpoint was not checked, so the
figure gives none.

# Sources of the CQ cycle figure

`cq_cycle.py` draws `docs/images/cq-cycle-ko-{dark,light}.{svg,png}`: the path of
one competency question through define, share and verify. The numbers on the
figure follow the cycle, not one HTTP request. Values were read from the code on
2026-12-14; nothing on the figure is a throughput or latency number.

## Map

| Claim | Value | Source |
|---|---|---|
| Way in | browser → CloudFront (custom domain, verify header on origin requests) → Lambda@Edge viewer-request (no sign-in cookie → 302) → ALB (HTTP 80, `/api/*` to api, the rest to web) | the layout table above; `infra-cdk/lib/edge-stack.ts`, `infra-cdk/lib/compute-stack.ts` |
| Author and approver names | the `email` claim of the Cognito ID token (`request.state.user_email`) is the `author`, the comment `by` and `approved_by` | `api/middleware_auth.py`, `api/routers/cq.py` (`_actor`), `api/services/cq.py` |
| `/cq` page | define, share and verify on one page; ontology coverage; verify all; shows which store answered (Aurora PostgreSQL or memory) | `web/app/cq/page.tsx` |
| Subnets | ALB in public subnets; the Fargate tasks, Aurora and Neptune in private subnets | `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/data-stack.ts`, `infra-cdk/lib/network-stack.ts` |
| Registry in the api image | `ontology/registry.py` is copied into the image (`COPY ontology /app/ontology`); a registry change reaches the API with a new image | `api/Dockerfile`, `scripts/deploy.sh` |
| Aurora record | Serverless v2, database `mfg`, table `mfg_docs` (`(kind, id) → jsonb`), one record per CQ: question, verification query, parameters, expectation, status, comments, runs, version, author | `infra-cdk/lib/data-stack.ts`, `api/services/store.py`, `api/services/cq.py` (`create_cq`) |
| Secrets Manager | the API reads the cluster secret (`AURORA_SECRET_ARN`) to build the connection | `api/services/store.py` (`_dsn`), `infra-cdk/lib/compute-stack.ts` |
| Neptune | openCypher on 8182; the API task role has `neptune-db:ReadDataViaQuery` and `GetQueryStatus` only; a write clause is refused before anything is sent | `infra-cdk/lib/compute-stack.ts`, `api/services/cypher_guard.py`, ADR-002 |
| Bedrock | the question passes the guardrail INPUT check first (blocked → the model is not called, the rule-based route answers); Haiku 5.5 with one forced tool call; names the registry lacks become gaps; reached through the `bedrock-runtime` interface endpoint | `api/services/cq_suggest.py`, `api/config.py` (`haiku_model`), the paths table above |

## Steps of the cycle

| Step | Value | Source |
|---|---|---|
| 1 Define | `POST /api/cq` (201); starts as `draft`, version 1; id `CQ-NNNN`, sequential; a write clause or a parameter mismatch is a 422 | `api/routers/cq.py`, `api/services/cq.py` (`create_cq`, `problems`) |
| 1 Suggestion | `POST /api/cq/suggest`: classes, relationships, entry class, draft query; model budget 20 s (`_MODEL_BUDGET_S`), then the rule-based route | `api/services/cq_suggest.py` |
| 2 Store | version and author on the record; an edit that carries an older version is a 409; 20 runs kept per CQ (`RUNS_KEPT`) | `api/services/cq.py` (`update_cq`, `run_cq`), `api/routers/cq.py` |
| 3 Share | `POST /api/cq/{id}/status` and `/comments`; `draft`, `review`, `approved`, `retired`; open to everyone signed in; a status change is written to the comment history | `api/services/cq.py` (`TRANSITIONS`, `set_status`, `add_comment`) |
| 4 Ontology stage | `POST /api/cq/{id}/run`; `cypher_guard.analyze` holds the names in the query against the registry, without the graph; an unknown name is a `fail` at stage `ontology` | `api/services/cq.py` (`_verify`), `api/services/cypher_guard.py` |
| 5 Data stage | `cypher_guard.run_readonly`; `LIMIT` appended or clamped to 100 (`MAX_ROWS`), result cut at 100 rows / 32 KB (`RESULT_MAX_BYTES = 32_000`); verdict `pass`, `fail`, `skipped`, `error` | `api/services/cypher_guard.py`, `api/services/cq.py` (`_judge`) |
| 6 Regression and coverage | `POST /api/cq/run-all`: every CQ that is not retired, 4 at a time; `GET /api/cq/coverage`: classes and relationships per CQ, the ones no CQ uses, gaps | `api/services/cq.py` (`run_all`, `coverage`) |

## Panels

| Claim | Value | Source |
|---|---|---|
| Transitions | `draft → review / retired`, `review → approved / draft / retired`, `approved → review / retired`, `retired → draft` | `TRANSITIONS` in `api/services/cq.py` |
| Gates | `review` and `approved` need a verification query; `approved` also needs the ontology check to pass and a last run that is not `fail` or `error`; an edit to the question, query, parameters or expectation of an approved CQ returns it to `review` | `set_status`, `update_cq` in `api/services/cq.py` |
| Verdicts | expectation kinds `min_rows`, `max_rows`, `contains`; an unreachable graph is `skipped`, never a pass; a `contains` miss on a truncated result is `skipped`; no query is `skipped`; a write clause is `error` | `Expectation`, `_verify`, `_judge` in `api/services/cq.py` |
| Limits | no reviewer or admin role, so the author can approve; no notification and no reviewer assignment in the code; an edit overwrites the definition and only raises the version; runs are cleared when the query, parameters or expectation change | `api/services/cq.py`, ADR-014 |

## Production check of 2026-12-14 (the note under the figure)

| Claim | Value | Source |
|---|---|---|
| Store | `postgres` | one-off task on the api image with the api task role, log line `SMOKE` |
| Seeded CQs | 8; CQ-0001 to CQ-0007 `pass` at the data stage (1, 20, 1, 36, 11, 20, 17 rows); CQ-0008 `skipped` (a draft without a verification query) | same run |

Left out because the figure is about the cycle, or because the value was not
checked for it: task sizes and capacity ranges, the charge of each network
element, response times, and the OpenSearch Serverless search path.

# Sources of the CQ-to-ontology link figure

`cq_ontology_link.py` draws `docs/images/cq-ontology-link-ko-{dark,light}.{svg,png}`:
whether the system proposes classes and relationships for a competency question
(`POST /api/cq/suggest`), and how a stored CQ is tied to the ontology (the names
are read out of its verification query and held against `ontology/registry.py`).
The orange numbers 1 to 4 follow one suggestion request; 5 to 7 are what follows
it. Values were read from the code on 2026-12-14 and the counts were computed
offline on the same day (no AWS call). Nothing on the figure is a latency or
throughput number.

## Map

| Claim | Value | Source |
|---|---|---|
| Way in | browser → CloudFront (custom domain, verify header on origin requests) → Lambda@Edge viewer-request (no sign-in cookie → 302) → ALB (HTTP 80, CloudFront prefix list only, default 403 without the verify header, `/api/*` to api) | the layout table above; `infra-cdk/lib/edge-stack.ts`, `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/network-stack.ts` |
| Cognito | hosted UI sign-in; the API verifies the ID token | `infra-cdk/lib/edge-stack.ts`, `api/middleware_auth.py` |
| Region frame | 6 CDK stacks, only the edge stack in us-east-1; VPC with 2 Availability Zones; ALB in public subnets, the api tasks, Aurora and Neptune in private subnets | `infra-cdk/bin/app.ts`, `infra-cdk/lib/network-stack.ts`, `infra-cdk/lib/compute-stack.ts`, `infra-cdk/lib/data-stack.ts` |
| Screen actions | button "온톨로지 연결 제안" sends the question; "초안을 편집기에 적용" fills the editor and sends nothing; the card says the suggestion is a draft and is not stored | `web/app/cq/page.tsx` |
| api service | FastAPI, 2 tasks; `ontology/` is inside the api image (`COPY ontology /app/ontology`), so a registry change reaches the API with a new image | `infra-cdk/lib/compute-stack.ts`, `api/Dockerfile` |
| VPC endpoints | interface endpoints for Bedrock runtime and Secrets Manager (among others); api → Bedrock goes through the `bedrock-runtime` interface endpoint (private DNS on) | the layout and paths tables above (account, read-only calls made for the first figure) |
| Bedrock calls per suggestion | at most 2 API operations: one `ApplyGuardrail` (a question of up to 500 characters is one chunk; the chunk size is 20,000 characters) and one `Converse`. The SDK may repeat an operation once (`max_attempts: 2`); that is not counted | `api/services/cq_suggest.py` (`_screen`, `_ask_model`), `api/services/guardrails.py` (`check`), `api/aws_clients.py` (`_BEDROCK_CONFIG`) |
| Interface endpoint price | 0.01 USD per GB (Seoul Region) | the prices table above (Price List API, `AmazonVPC`, `APN2-VpcEndpoint-Bytes`) |
| Aurora PostgreSQL | table `mfg_docs` (jsonb); one record per CQ: question, verification query, parameters, expectation, the author's gaps | `api/services/store.py`, `api/services/cq.py` (`CqInput`, `create_cq`) |
| Link not stored | the ontology check (`check`) is not in the record; it is computed each time a CQ is read | `api/services/cq.py` (`_public`) |
| Secrets Manager | the API reads the cluster secret to build the connection | `api/services/store.py` (`_dsn`) |
| Neptune | openCypher; the API role is read-only; among the flows on the figure only the data stage of a verification run queries the graph | `infra-cdk/lib/compute-stack.ts`, `api/services/cypher_guard.py`, `api/services/cq.py` (`_verify`), ADR-002 |
| CloudWatch Logs | the api container logs through the `awslogs` driver; the suggestion writes a warning for a guardrail block, a failed guardrail check, a model failure and a model over the budget | `infra-cdk/lib/compute-stack.ts`, `api/services/cq_suggest.py` (`_screen`, `suggest`) |

## One suggestion request (steps 1 to 4)

| Step | Value | Source |
|---|---|---|
| 2 Request | `POST /api/cq/suggest`; body `question` (1 to 500 characters) and an optional `persona`; nothing is stored | `api/routers/cq.py` (`SuggestRequest`, `suggest_mapping`) |
| 2 Input check | the question passes the guardrail INPUT check first; blocked → the model is not called and the rule-based route answers with `guardrail_blocked: true`; a check that cannot be made fails open; no guardrail id → no check | `api/services/cq_suggest.py` (`_screen`, `suggest`), ADR-011, ADR-014 |
| Guardrails value | 11 questions (the 8 seeded ones and 3 regulation-flavoured ones) sent to the deployed guardrail's INPUT check: 0 blocked, 2 detected in monitor mode | ADR-014, Verification |
| 3 Model route | `converse` on `settings.haiku_model` (default: the global inference profile of Claude Haiku 5.5), one forced tool call `emit_mapping`, `maxTokens` 1200, no sampling parameter, thinking off; the prompt holds the 22 classes (entry classes marked) and `registry.schema_hint()` (relationships with their direction) | `api/services/cq_suggest.py` (`_ask_model`, `_class_list`, `_SYSTEM`, `_TOOL_SCHEMA`), `api/config.py` |
| 3 Budget | 20 s (`_MODEL_BUDGET_S`); over the budget, on any error, on a block, or on an empty answer the rule-based route answers | `api/services/cq_suggest.py` (`suggest`) |
| 3 Rule-based route | 102 alias terms for the 22 classes (Korean and English, the longest term wins); the classes found are joined by the shortest path through the registry's relationships (breadth-first, either direction); 8 known concepts the ontology lacks are reported as gaps | `api/services/cq_suggest.py` (`_ALIASES`, `_find_terms`, `connect`, `_KNOWN_GAPS`, `_from_rules`); counted on 2026-12-14 |
| 4 Held against the registry | class and relationship names the registry lacks move to `gaps`; a draft query with a write clause is dropped; the draft query is read by `cypher_guard.analyze` and the result is returned as `check`; `source` is `model` or `rules` | `api/services/cq_suggest.py` (`_from_model`, `suggest`), `api/services/cypher_guard.py` (`blocked_clause`, `analyze`) |

## After a suggestion (steps 5 to 7) and the registry bar

| Step | Value | Source |
|---|---|---|
| 5 Save | `POST /api/cq`; a write clause is refused (so are a parameter mismatch and an expectation that cannot be judged); a name the ontology lacks is not a reason to refuse | `api/routers/cq.py`, `api/services/cq.py` (`problems`) |
| 6 Link read out of the query | `ontology/cypher_refs.py` reads the query with regular expressions: labels, relationship types, directed patterns, relationship properties, `$parameters`; computed on every read, not stored | `ontology/cypher_refs.py` (`parse`, `params`, `check`), `api/services/cq.py` (`_public`) |
| 7 Coverage | `GET /api/cq/coverage`: classes and relationships used by the CQs that are not retired, the ones no CQ uses, and gaps (the authors' gaps plus the unknown names of the queries) | `api/services/cq.py` (`coverage`) |
| 7 Coverage value | 8 seeded CQs: 15 of 22 classes, 15 of 27 relationship types; 2 gaps (재고, 창고), both from CQ-0008 | computed on 2026-12-14 from the seeds with the in-process store; not read from the deployed API |
| Registry bar | 22 classes, 27 relationship types, 34 declared directed patterns (35 edge rules), 15 entry classes | `ontology/registry.py`, `ontology/cypher_refs.py` (`declared_triples`); counted on 2026-12-14 |

## Panels

| Claim | Value | Source |
|---|---|---|
| Response fields | `classes`, `relations`, `entry_class`, `gaps`, `cypher`, `params`, `check`, plus `question`, `source`, `guardrail_blocked` | `api/services/cq_suggest.py` (`_from_rules`, `_from_model`, `suggest`) |
| Worked example | the question of CQ-0001 through the rule-based route: classes Component, Supplier, Region; entry class Component; `(Component)-[:SUPPLIED_BY]->(Supplier)-[:LOCATED_IN]->(Region)`; no gap; the draft passes the check | computed on 2026-12-14 with `cq_suggest._from_rules` |
| Source of the link | "The link between a CQ and the ontology is therefore not a hand-kept mapping: it is read out of the query" | ADR-014 |
| Ontology-stage failure | an unknown label, an unknown relationship type, a pattern against the declared direction or an unknown relationship property makes the check fail; a run then ends as `fail` at stage `ontology` without the graph | `ontology/cypher_refs.py` (`check`), `api/services/cypher_guard.py` (`analyze`), `api/services/cq.py` (`_verify`) |
| Same registry elsewhere | `schema.ttl`, the loader and the chat system prompt derive from the registry | `ontology/build_ttl.py`, `data/load_graph.py`, `ontology/registry.py` (`schema_hint`) |
| Limit: schema level | the suggestion queries neither Neptune nor OpenSearch; it names classes and relationships, not instance nodes | `api/services/cq_suggest.py` |
| Limit: rule-based draft | `MATCH` lines, `RETURN <x>.id` and `LIMIT 20`; no condition, no aggregation, `params` empty | `api/services/cq_suggest.py` (`draft_cypher`, `_from_rules`) |
| Limit: what is not checked | an undirected or unlabeled pattern is left out of the direction check; node property names are not checked | `ontology/cypher_refs.py` (`check`) |
| Limit: a draft | the suggestion is not stored; the author reviews it and saves the CQ | `api/routers/cq.py` (`suggest_mapping`), `web/app/cq/page.tsx` |

## Production check of 2026-12-14 (the note under the figure)

| Claim | Value | Source |
|---|---|---|
| Store | `postgres` (Aurora) | one-off task on the api image with the api task role, log line `SMOKE` (the production check table above) |
| Seeded CQs | CQ-0001 to CQ-0007 `pass` at the data stage; CQ-0008 `skipped` (no verification query) | same run |
| Not measured | the response time of the suggestion and any load; the suggestion endpoint and the coverage endpoint were not called in production. The model route was called once against Bedrock from the dev host | ADR-014, Verification |

Left out because the figure is about the suggestion and the link, or because the
value was not checked for it: the web service, the NAT gateways, OpenSearch
Serverless and the loader; task sizes and capacity ranges; the charge of a
suggestion (tokens were not counted); the hourly charge of the endpoints; the
review status flow and the verdict rules, which the CQ cycle figure covers.
