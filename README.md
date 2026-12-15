# ontology-mfg

<a href="#english"><img src="https://img.shields.io/badge/lang-English-blue.svg" alt="English"></a>
<a href="#korean"><img src="https://img.shields.io/badge/lang-한국어-red.svg" alt="Korean"></a>

Hi-Tech manufacturing ontology PoC: a 22-class knowledge graph, hybrid semantic search and Bedrock agents on AWS.

Hi-Tech 제조 온톨로지 PoC입니다. 22개 클래스의 지식 그래프, 하이브리드 의미 검색, Bedrock 에이전트를 AWS에서 실행합니다.

---

<a id="english"></a>

# English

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

```text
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

---

<a id="korean"></a>

# 한국어

Hi-Tech 제조 온톨로지 PoC입니다. 화면은 한국어와 영어를 함께 씁니다.
22개 클래스의 지식 그래프(Neptune)와 하이브리드 의미 검색(OpenSearch
Serverless) 위에서 Bedrock 에이전트가 동작하고, CloudFront 뒤의 AWS
Fargate에서 실행합니다.

**라이브 데모**: [https://mfg-ontology.whchoi.net](https://mfg-ontology.whchoi.net)
(Cognito 로그인이 필요하며 계정은 프로젝트 소유자에게 받습니다)

**현재 릴리스**: v0.9.0 (2026-12-15). 역량 질문, 지표 저장소와 온톨로지
규칙, 운영 콘솔 화면, 스키마 속성을 포함합니다. 변경 내역은
[`CHANGELOG.md`](CHANGELOG.md)에 있습니다.

## 아키텍처

![ontology-for-mfg의 상세 아키텍처: 브라우저 요청이 CloudFront와 Lambda@Edge, ALB, ECS Fargate의 api 서비스를 지나고, api가 Bedrock, Aurora PostgreSQL, Neptune, OpenSearch Serverless를 호출](docs/images/architecture-detail-ko-light.png)

주황색 화살표는 채팅 한 번마다 반복되는 경로이고 번호 순서로 진행합니다.
회색 화살표는 로그인과 데이터 적재입니다. 구성도 아래의 패널 세 개에는
구성도로 보이지 않는 내용이 있습니다. 장애 뒤에 무엇이 응답하는지,
호출마다 어떤 네트워크 경로를 지나고 요금이 어떻게 붙는지, 비용과 사고를
무엇이 제한하는지입니다.

- **수치의 출처**: 지연 시간은 2026-10-26에 VPC 안에서 측정한
  값([ADR-013](docs/decisions/ADR-013-chat-progress-streaming.md))이고,
  그래프 크기는 2026-10-25 적재 기준입니다. 인덱스 크기와 재적재 시간은
  2026-12-14의 loader 로그에서 가져왔고, 요금은 서울 리전 정가입니다.
  부하 테스트는 하지 않아서 그림에 처리량 수치가 없습니다. 모든 값과
  출처는 [`docs/images/src/sources.md`](docs/images/src/sources.md)에 있습니다.
- **다른 버전**: [다크](docs/images/architecture-detail-ko-dark.png),
  영어 [라이트](docs/images/architecture-detail-en-light.png)와
  [다크](docs/images/architecture-detail-en-dark.png). 그림마다 PNG 옆에 SVG가
  있습니다([`docs/images/`](docs/images/)).
- **그림 다시 만들기**:
  [`docs/images/src/detail_architecture.py`](docs/images/src/detail_architecture.py)가
  그리며, 절차는 그 파일의 docstring에 있습니다.
- **설계 설명과 다른 다이어그램**:
  [`docs/architecture.md`](docs/architecture.md).

## 화면

화면 문구는 한국어입니다. 캡처는 그래프, 검색 인덱스, 문서 저장소를
연결하지 않은 로컬 실행에서 찍었습니다. 그래서 목록과 그래프는 내장된 대체
데이터를 보여 주고, 저장소가 없으면 화면이 그 사실을 알립니다.

| 홈 (`/`) | 온톨로지 스키마 (`/schema`) |
|---|---|
| ![홈 화면: 시나리오 12개의 목록과 온톨로지 클래스 22개를 표현한 그래프](docs/images/screens/home.png) | ![스키마 화면: 부품 클래스를 선택한 클래스 그래프와 그 관계와 속성을 나열한 패널](docs/images/screens/schema.png) |
| 시나리오 12개와 온톨로지의 클래스 22개를 그래프 하나로 보여 줍니다. | 선택한 클래스에서 나가는 관계, 들어오는 관계, 속성을 보여 줍니다. 레지스트리와 클래스 모델에서 읽은 값입니다. |

| 의미 검색 (`/search`) | 객체 탐색 (`/objects/<class>`) |
|---|---|
| ![검색 화면: 한국어 질의, 점수가 붙은 부품 순위 목록, 첫 번째 결과의 1-hop 그래프](docs/images/screens/search.png) | ![객체 화면: 부품 목록, 1-hop 그래프의 가운데에 놓인 선택한 부품, 연결된 객체와 속성 패널](docs/images/screens/objects.png) |
| 자연어 질의, 순위가 매겨진 부품, 첫 번째 결과의 1-hop 그래프를 보여 줍니다. | 객체를 1-hop 이웃의 가운데에 두고, 연결된 객체를 클래스별로 묶어 속성과 함께 보여 줍니다. |

| 대화형 에이전트 (`/chat`) | 역량 질문 (`/cq`) |
|---|---|
| ![채팅 화면: 에이전트 단계 7개, 도구 카드 2개가 있는 답, 후속 질문, 도구 호출 로그](docs/images/screens/chat.png) | ![역량 질문 화면: 검토 상태가 붙은 질문 목록과 검증 질의가 있는 정의 양식](docs/images/screens/cq.png) |
| 위쪽에 에이전트 단계가, 오른쪽에 도구 호출 로그가 있습니다. KPI 질문에는 에이전트가 저장된 지표를 찾아 실행합니다. 그래프가 연결되지 않으면 지표가 `graph_unavailable`로 응답하고, 에이전트는 그 사실을 알리며 추정치를 내지 않습니다. | 역량 질문 하나와 읽기 전용 검증 질의, 매개변수 값, 기대 결과, 검토 상태를 보여 줍니다. |

| 아키텍처와 동작 방식 (`/ops/architecture`) | 글로벌 SCM lane (`/lane`) |
|---|---|
| ![아키텍처 화면: 배포된 구성 요소와 상태를 표현한 구성도, 요청 흐름 7개의 버튼](docs/images/screens/ops-architecture.png) | ![lane 화면: 세계 지도 위의 운송 lane, 요약 수치 6개, 재경로 시뮬레이션 3개](docs/images/screens/lane.png) |
| 배포된 구성 요소와 조회한 시점의 상태를 보여 주고, 요청 흐름 7개를 단계별로 재생합니다. | 지도 위에 운송 lane을 표시하고 규제 대상 lane을 강조합니다. IRA, USMCA, CBAM의 재경로 시뮬레이션을 실행합니다. |

## 주요 기능

- **시나리오 12개**(A~L): 제조 수명 주기를 다룹니다. 의미 검색, 대화형
  에이전트, 인사이트, 스펙 매치, 규제 검증, 대체 부품, 단가와 재고 비교,
  글로벌 SCM lane 재경로, 협력사 RFM, 8D와 RCA, ESG와 CBAM, PdM과
  IoT입니다.
- **온톨로지 클래스 22개와 관계 유형 27개**: `ontology/registry.py`에 한
  번 선언합니다. BOM 계층(Product, Module, Component, RawMaterial),
  공급망(Manufacturer, Supplier, Plant, TradeLane), 표준(JEDEC, IPC,
  AEC-Q, IATF, ISO, REACH, RoHS, CBAM, IRA, USMCA), 품질(Incident, 8D,
  RootCause), 운영(Telemetry, Maintenance, ESG, Carbon)으로 구성합니다.
- **페르소나 5개**: Buyer, Engineer, Quality, SCM, Plant입니다. 같은
  시나리오를 페르소나마다 다른 관점으로 보여 줍니다.
- **에이전트**: Bedrock `converse_stream`의 Claude Sonnet 5.5가
  `search_semantic`, `metric_search`, `metric_run`, `neptune_query`(읽기
  전용 게이트웨이), `kb_retrieve`, `compliance_check`, `memory_save`
  도구를 씁니다. 답은 token 단위 SSE로 스트리밍하고 중지 버튼이 있으며,
  매 턴 뒤에 페르소나에 맞춘 후속 질문 칩을 보여 줍니다(Haiku 5.5).
- **역량 질문, 지표 저장소, 규칙**: `/cq`는 온톨로지가 답해야 하는 질문을
  정의, 검토, 검증하는 레코드로 관리합니다. 검증은 온톨로지와 정적으로
  대조한 뒤 데이터에 실행하는 순서이고, 새 질문에 필요한 클래스와 관계도
  제안합니다. `/metrics`는 이름과 매개변수가 있는 지표 정의를 보관하고,
  채팅 에이전트는 질의를 직접 쓰기 전에 이 정의를 찾아 실행합니다.
  `/rules`는 온톨로지 규칙 48개를 실행하고 규칙마다 openCypher, SPARQL,
  SHACL 형태를 보여 줍니다. 모두 그래프를 읽기만 합니다(ADR-014).
- **운영 콘솔**: `/ops/architecture`는 배포된 구성 요소를 구성도로 보여
  주고 요청 흐름 7개를 단계별로 재생합니다. `/ops/resources`는 ECS
  서비스, 데이터베이스 클러스터 두 개, 검색 컬렉션, CloudFront 배포,
  사용자 풀의 상태를 보여 줍니다. `/ops/stores`는 Neptune, 검색 인덱스,
  문서 저장소에 저장된 내용을 보여 줍니다. 조회에 실패하면 실패 이유를
  표시하고 0으로 표시하지 않습니다.
- **Guardrails**: Bedrock Guardrails(STANDARD tier, 한국어 지원)가 모든
  질문을 모델 실행 전에, 모든 답을 스트리밍 뒤에 검사합니다.
- **플로팅 챗봇 "Manny"**: 모든 화면의 오른쪽 아래에 실행 버튼이
  있습니다. Firefox와 Safari에서는 팝업 창으로, Chromium에서는 화면 안의
  iframe 모달로 메뉴가 없는 `/manny` 경로를 엽니다.
- **읽기 쉬운 지식 그래프**: 그래프의 대상 객체를 가운데에 두고, 그 객체를
  가리키는 객체는 왼쪽에, 그 객체가 가리키는 객체는 오른쪽에 한 hop을 한
  층으로 배치합니다. 좁은 영역에서는 트리를 들여쓴 목록으로 바꿉니다.
  노드의 색과 모양은 도메인을 나타내고, 범례는 클래스와 개수를 보여
  주며, 초점이 있는 간선에 관계 이름을 표시합니다. 온톨로지(클래스 22개와
  레지스트리의 관계)는 홈 화면과 `/schema`에서 그래프로 보고, `/schema`는
  모든 클래스의 속성과 모든 관계 유형도 나열합니다. `/objects/<class>`에서는
  객체와 1-hop 이웃을 탐색합니다.
- **디자인 시스템 하나**: graphite 표면, 강조색 하나, 상태색 세 개, IBM
  Plex Sans KR과 Mono를 씁니다. 컴포넌트 클래스는
  `web/app/globals.css`에, 규칙은 [`web/CLAUDE.md`](web/CLAUDE.md)에
  있습니다.
- **PDF 내보내기**: 채팅, 8D, 인사이트, 스펙, lane 시나리오에서 공용
  helper `web/lib/pdf-export.ts`로 내보냅니다.

## 기술 스택

| 계층 | 기술 |
|-------|------|
| API | Python 3.12의 FastAPI 0.168(`pyproject.toml`의 requires-python>=3.12), sse-starlette, boto3, PyJWT |
| Web | Next.js 16(App Router, standalone), React 19, Tailwind CSS 4(`@theme`의 token), Cytoscape.js, lucide-react, IBM Plex Sans KR과 Mono(`next/font`) |
| LLM | Bedrock Converse: Sonnet 5.5(채팅 에이전트)와 Haiku 5.5(8D, 후속 질문, CQ 제안, codegraph 레이블), global inference profile, Bedrock Guardrails |
| 그래프 | Amazon Neptune 1.4.8.1(openCypher, VPC 내부) |
| 검색 | Amazon OpenSearch Serverless(VECTORSEARCH, k-NN HNSW) |
| 문서 저장소 | Aurora PostgreSQL Serverless v2(역량 질문, 지표 정의) |
| 인증 | Amazon Cognito |
| 컴퓨팅 | ECS Fargate ARM64 |
| 엣지 | CloudFront와 ACM 사용자 지정 도메인 |
| 인프라 | AWS CDK v2(TypeScript, stack 6개) |

## 저장소 구조

```text
api/         FastAPI 백엔드 (라우터 12개 이상, 운영 콘솔, SSE 스트림)
web/         Next.js 16 App Router (시나리오 12개, 객체 탐색, 스키마 그래프, /manny 팝업, PDF 내보내기)
ontology/    그래프 계약 레지스트리(SSOT)와 생성된 schema.ttl, 규칙과 생성된 shapes.ttl
data/        합성 데이터 생성기, 표준 로더, 스키마
loader/      일회성 ECS loader 이미지 (schema, graph, search 순서)
infra-cdk/   AWS CDK (network, data, compute, ai, edge, observability)
scripts/     graphify 커뮤니티 레이블러, guardrail 오탐 점검
docs/        아키텍처, ADR, runbook, 배포 로그
tests/       pytest: services, routers, integration, data
.github/     GitHub Actions CI (api, web, cdk 병렬 job)
pyproject.toml  Python 3.12 하한과 ruff, black, mypy, pytest 설정
```

## 로컬 개발

```bash
# 사전 요구 사항: Python 3.12, Node 24, 개발 계정으로 설정한 AWS CLI
# AL2023: sudo dnf install -y python3.12
make venv                       # python3.12 -m venv .venv + pip install
source .venv/bin/activate
make data                       # data/output/ 아래의 합성 ndjson을 다시 생성
cd web && npm ci && npm run dev         # http://localhost:3000
uvicorn api.main:app --reload   # 저장소 루트에서 실행, http://localhost:8000
make test                       # pytest 전체
cd web && npm test              # vitest
cd web && npm run lint && ./node_modules/.bin/tsc --noEmit   # eslint와 strict tsc
```

배포는 `scripts/deploy.sh`로 합니다(바뀌지 않는 `:<git sha>` 이미지 태그).
절차는 [`docs/runbooks/deploy-production.md`](docs/runbooks/deploy-production.md)에
있습니다.

## 문서

- [`CLAUDE.md`](CLAUDE.md): Claude Code용 프로젝트 메모리
- [`CHANGELOG.md`](CHANGELOG.md): 버전별 변경 내역
- [`docs/architecture.md`](docs/architecture.md): 시스템 설계와 다이어그램
- [`docs/decisions/`](docs/decisions/): Architecture Decision Record
- [`docs/runbooks/`](docs/runbooks/): 운영 절차(배포, 데이터 적재, 장애
  대응, 모델 교체, 인증)
- [`docs/superpowers/specs/2026-05-05-ontology-mfg-hitech-design.md`](docs/superpowers/specs/2026-05-05-ontology-mfg-hitech-design.md):
  최초 설계 사양(작성 시점 기준)

## 라이선스

내부 데모입니다. AMZN Tech의 한국 Hi-Tech 데모이며 합성 데이터만 사용하고
실제 협력사와 부품 정보는 포함하지 않습니다.
