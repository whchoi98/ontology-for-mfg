# ontology-mfg

Hi-Tech manufacturing ontology PoC — Korean / English UI. Bedrock-driven
agentic AI on top of a 22-class Knowledge Graph (Neptune) with hybrid
semantic search (OpenSearch Serverless), running on AWS Fargate behind
CloudFront.

**Live demo**: [https://mfg-ontology.whchoi.net](https://mfg-ontology.whchoi.net)
(Cognito-protected — credentials via the project owner)

**Current release**: v0.9.0 (2026-12-15) — competency questions, metric
store and ontology rules, ops console pages, schema properties. See
[`CHANGELOG.md`](CHANGELOG.md).

## Architecture

![Detailed architecture of ontology-for-mfg: a browser request passes CloudFront and Lambda@Edge, the ALB and the api service on ECS Fargate, which calls Bedrock, Aurora PostgreSQL, Neptune and OpenSearch Serverless](docs/images/architecture-detail-en-light.png)

Orange arrows are the path every chat turn repeats, in number order. Gray
arrows are sign-in and data loads. The three panels under the map hold what
the map cannot show: what answers after a failure, which network path each
call takes and what it is charged, and what keeps cost and accidents bounded.

- **Where the numbers come from**: latency is the in-VPC measurement of
  2026-10-26 ([ADR-013](docs/decisions/ADR-013-chat-progress-streaming.md)),
  the graph size is the load of 2026-10-25, the index size and reload time
  are from the loader log of 2026-12-14, prices are Seoul Region list
  prices. No load test was run, so the figure has no throughput number.
  Every value and its source is listed in
  [`docs/images/src/sources.md`](docs/images/src/sources.md).
- **Other versions**: [dark](docs/images/architecture-detail-en-dark.png),
  Korean [light](docs/images/architecture-detail-ko-light.png) and
  [dark](docs/images/architecture-detail-ko-dark.png). An SVG of each
  figure sits next to its PNG in [`docs/images/`](docs/images/).
- **Rebuilding the figure**: it is drawn by
  [`docs/images/src/detail_architecture.py`](docs/images/src/detail_architecture.py);
  the steps are in that file's docstring.
- **Design notes and the other diagrams**:
  [`docs/architecture.md`](docs/architecture.md).

## Screens

The UI is Korean. The captures come from a local run with no graph, search
index or document store attached: lists and graphs show the built-in
fallback data, and a page says so when a store is missing.

| Home (`/`) | Ontology schema (`/schema`) |
|---|---|
| ![Home page: the twelve scenarios as a list next to the 22 ontology classes drawn as a graph](docs/images/screens/home.png) | ![Schema page: the class graph with Component selected and a panel that lists its relationships and properties](docs/images/screens/schema.png) |
| The 12 scenarios and the 22 classes of the ontology as one graph. | A selected class with the relationships that leave and enter it and its properties, read from the registry and the class models. |

| Semantic search (`/search`) | Object explorer (`/objects/<class>`) |
|---|---|
| ![Search page: a Korean query, a ranked list of components with scores and the 1-hop graph of the top result](docs/images/screens/search.png) | ![Object page: a list of components, the selected one in the middle of its 1-hop graph and a panel with connected objects and properties](docs/images/screens/objects.png) |
| A natural-language query, the ranked components and the 1-hop graph of the top result. | Any object in the middle of its 1-hop neighbourhood, with the connected objects by class and its properties. |

| Chat agent (`/chat`) | Competency questions (`/cq`) |
|---|---|
| ![Chat page: seven agent steps, the answer with two tool cards, follow-up questions and the tool-call log](docs/images/screens/chat.png) | ![Competency question page: the list of questions with their review status and the definition form with the verification query](docs/images/screens/cq.png) |
| Agent steps on top, the tool-call log on the right. For a KPI question the agent finds the stored metric and runs it. With no graph attached the metric answers `graph_unavailable`, and the agent reports that and gives no estimate. | A competency question with its read-only verification query, parameter values, expectation and review status. |

| Architecture and flows (`/ops/architecture`) | Global SCM lanes (`/lane`) |
|---|---|
| ![Architecture page: the deployed components as a map with their state and the buttons of seven request flows](docs/images/screens/ops-architecture.png) | ![Lane page: trade lanes drawn on a world map, six summary figures and three reroute simulations](docs/images/screens/lane.png) |
| The deployed components with the state read at that moment, and seven request flows played step by step. | The trade lanes on a map with the regulated ones highlighted, and reroute simulations for IRA, USMCA and CBAM. |

## What it does

- **12 scenarios** (A–L) covering the manufacturing lifecycle: 의미 검색,
  대화형 에이전트, 인사이트, 스펙 매치, 규제 검증, 대체 부품, 단가/재고
  비교, 글로벌 SCM lane reroute, 협력사 RFM, 8D / RCA, ESG / CBAM,
  PdM / IoT
- **22 ontology classes / 27 relationship types**, declared once in
  `ontology/registry.py` — BOM hierarchy (Product / Module / Component /
  RawMaterial), supply chain (Manufacturer / Supplier / Plant / TradeLane),
  standards (JEDEC / IPC / AEC-Q / IATF / ISO / REACH / RoHS / CBAM / IRA /
  USMCA), quality (Incident / 8D / RootCause), operations (Telemetry /
  Maintenance / ESG / Carbon)
- **5 personas** — Buyer / Engineer / Quality / SCM / Plant; same scenario
  surfaces different framings per persona
- **Agentic AI** — Claude Sonnet 5.5 on Bedrock `converse_stream` with
  tool-use across `search_semantic`, `metric_search`, `metric_run`,
  `neptune_query` (read-only gateway), `kb_retrieve`, `compliance_check`,
  `memory_save`; token-level SSE
  streaming, a stop button, and persona-tuned follow-up question chips
  after every turn (Haiku 5.5)
- **Competency questions, metric store, rules** — `/cq` keeps the
  questions the ontology must answer as records that are defined, reviewed
  and verified (statically against the ontology, then against the data),
  and suggests the classes and relationships a new question needs; `/metrics`
  holds named, parameterised metric definitions the chat agent looks up and
  runs before writing its own query; `/rules` runs 48 ontology rules and
  shows each as openCypher, SPARQL and SHACL. All of it is read-only on the
  graph (ADR-014)
- **Ops console** — `/ops/architecture` maps the deployed components and
  plays seven request flows step by step; `/ops/resources` shows the state
  of the ECS services, both database clusters, the search collection, the
  distribution and the user pool; `/ops/stores` shows what Neptune, the
  search index and the document store hold. A read that failed shows its
  reason, never a zero
- **Guardrails** — Bedrock Guardrails (STANDARD tier, Korean-capable)
  screen every question before the model runs and every answer after it
  streams
- **"Manny" floating chatbot** — bottom-right launcher on every page;
  opens as a popup window (Firefox / Safari) or in-page iframe modal
  (Chromium) targeting the chrome-less `/manny` route
- **Readable knowledge graph** — the object a graph is about sits in the
  middle, what points at it on the left and what it points at on the
  right, one hop per layer; in a narrow pane a tree becomes an indented
  list. Colour and shape of a node are its domain, the legend lists the
  classes with counts, and relationship names appear on the edges in
  focus. The ontology itself (22 classes, their registry relationships) is
  a graph on the home page and `/schema`, which also lists the properties
  of every class and every relationship type; `/objects/<class>` explores
  any object with its 1-hop neighbourhood
- **One design system** — graphite surfaces, one accent, three status
  colours, IBM Plex Sans KR / Mono; component classes in
  `web/app/globals.css`, rules in [`web/CLAUDE.md`](web/CLAUDE.md)
- **PDF export** on chat / 8D / insights / spec / lane scenarios via a
  shared `web/lib/pdf-export.ts` helper

## Tech Stack

| Layer | Tech |
|-------|------|
| API | FastAPI 0.168 on Python 3.12 (`pyproject.toml` requires-python>=3.12) · sse-starlette · boto3 · PyJWT |
| Web | Next.js 16 (App Router, standalone) · React 19 · Tailwind CSS 4 (tokens in `@theme`) · Cytoscape.js · lucide-react · IBM Plex Sans KR / Mono (`next/font`) |
| LLM | Bedrock Converse — Sonnet 5.5 (chat agent) + Haiku 5.5 (8D, follow-ups, CQ suggestions, codegraph labels), global inference profiles · Bedrock Guardrails |
| Graph | Amazon Neptune 1.4.8.1 (openCypher, VPC-internal) |
| Search | Amazon OpenSearch Serverless (VECTORSEARCH, k-NN HNSW) |
| Document store | Aurora PostgreSQL Serverless v2 (competency questions, metric definitions) |
| Auth | Amazon Cognito |
| Compute | ECS Fargate ARM64 |
| Edge | CloudFront + ACM custom domain |
| Infra | AWS CDK v2 (TypeScript, 6 stacks) |

## Repo layout

```
api/         FastAPI backend (12+ routers, ops console, SSE streams)
web/         Next.js 16 App Router (12 scenarios, object explorer, schema graph, /manny popup, PDF export)
ontology/    Graph contract registry (SSOT) + generated schema.ttl · rules + generated shapes.ttl
data/        Synthetic generators + standards loaders + schemas
loader/      One-shot ECS loader image (schema → graph → search)
infra-cdk/   AWS CDK (network/data/compute/ai/edge/observability)
scripts/     graphify community labeller · guardrail false-positive probe
docs/        architecture · ADRs · runbooks · deploy logs
tests/       pytest — services, routers, integration, data
.github/     GitHub Actions CI (api / web / cdk parallel jobs)
pyproject.toml  Python 3.12 floor + ruff/black/mypy/pytest config
```

## Local development

```bash
# Prerequisites: Python 3.12, Node 24, AWS CLI configured for dev account
# AL2023: sudo dnf install -y python3.12
make venv                       # python3.12 -m venv .venv + pip install
source .venv/bin/activate
make data                       # Regenerate synthetic ndjson under data/output/
cd web && npm ci && npm run dev         # http://localhost:3000
uvicorn api.main:app --reload   # from the repo root → http://localhost:8000
make test                       # pytest suite
cd web && npm test              # vitest
cd web && npm run lint && ./node_modules/.bin/tsc --noEmit   # eslint + strict tsc
```

Deploys go through `scripts/deploy.sh` (immutable `:<git sha>` image tags) —
see [`docs/runbooks/deploy-production.md`](docs/runbooks/deploy-production.md).

## Documentation

- [`CLAUDE.md`](CLAUDE.md) — Project memory for Claude Code
- [`CHANGELOG.md`](CHANGELOG.md) — Versioned change log
- [`docs/architecture.md`](docs/architecture.md) — System design + diagrams
- [`docs/decisions/`](docs/decisions/) — Architecture Decision Records
- [`docs/runbooks/`](docs/runbooks/) — Operational procedures (deploy, data
  load, incident response, model swap, auth)
- [`docs/superpowers/specs/2026-05-05-ontology-mfg-hitech-design.md`](docs/superpowers/specs/2026-05-05-ontology-mfg-hitech-design.md)
  — Original design spec (point-in-time)

## License

Internal demo. AMZN Tech / 한국 Hi-Tech 데모 — 합성 데이터, 실제 협력사·
부품 정보 미포함.
