// The architecture map of /ops/architecture: what is deployed (nodes, the lines
// between them) and how a request moves through it (flows, one step at a time).
//
// Everything the page draws comes from here, so the map is checked like data:
// every line is horizontal or vertical, ends on the node it names and crosses no
// other node; every step names nodes and lines that exist
// (__tests__/architecture-flow.test.ts). Facts in the copy are the ones the code
// states — when a route, a limit or a model changes, change the step that says it.
import type { InfraStatus, ProbeError } from "@/lib/api-client";
import { REASON } from "@/lib/probe-reason";

export type NodeId =
  | "browser" | "edge" | "cloudfront" | "cognito" | "alb" | "web" | "api"
  | "neptune" | "aoss" | "aurora" | "dataset" | "loader"
  | "guardrail" | "sonnet" | "haiku" | "kb" | "titan";

export type MapNode = {
  id: NodeId;
  title: string;
  /** One line under the title: what it is here. */
  sub: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** What it does in this system — the component table and the detail card. */
  does: string;
  /** Where it is defined, repo-relative. */
  source: string[];
  /** Drawn with a dashed outline: part of the design, not of every deployment. */
  optional?: boolean;
};

export type MapZone = { id: string; title: string; x: number; y: number; w: number; h: number };

export type EdgeId =
  | "browser-cloudfront" | "cloudfront-edge" | "cloudfront-alb" | "alb-web" | "alb-api"
  | "browser-cognito" | "api-cognito"
  | "api-neptune" | "api-aoss" | "api-aurora"
  | "api-guardrail" | "api-sonnet" | "api-haiku" | "api-kb" | "api-titan"
  | "dataset-loader" | "loader-neptune" | "loader-aoss" | "loader-titan";

export type Point = [number, number];

export type MapEdge = {
  id: EdgeId;
  from: NodeId;
  to: NodeId;
  /** Corner points from `from` to `to`; each segment is horizontal or vertical. */
  points: Point[];
  /** A side path (sign-in, the edge function), not the request path itself. */
  aux?: boolean;
};

export const MAP_W = 1072;
export const MAP_H = 480;

/** How long a step stays on screen while a flow is playing. */
export const STEP_MS = 3200;

const H = 64;
const ROW = { r1: 44, r2: 144, r3: 244, bedrock: 388 } as const;

export const NODES: MapNode[] = [
  {
    id: "browser", title: "브라우저", sub: "사용자 화면", x: 8, y: ROW.r2, w: 124, h: H,
    does: "화면을 표시하고 `/api/*`를 호출합니다. 대화의 이전 내용은 브라우저가 보관해 요청마다 함께 보냅니다.",
    source: ["web/app/", "web/lib/api-client.ts"],
  },
  {
    id: "edge", title: "Lambda@Edge", sub: "viewer request", x: 168, y: ROW.r1, w: 140, h: H,
    does: "`mfg_id_token` 쿠키가 없는 요청을 로그인 주소로 보냅니다(302). 토큰의 서명은 확인하지 않습니다.",
    source: ["infra-cdk/lib/lambda-edge/index.js.tmpl", "infra-cdk/lib/edge-stack.ts"],
  },
  {
    id: "cloudfront", title: "CloudFront", sub: "유일한 외부 진입점", x: 168, y: ROW.r2, w: 140, h: H,
    does: "사용자 도메인의 요청을 모두 받아 ALB로 보냅니다. 캐시와 압축을 쓰지 않고 origin 요청에 `X-Origin-Verify` 헤더를 붙입니다.",
    source: ["infra-cdk/lib/edge-stack.ts", "infra-cdk/lib/origin-verify.ts"],
  },
  {
    id: "cognito", title: "Cognito", sub: "사용자 풀, Hosted UI", x: 168, y: ROW.r3, w: 140, h: H,
    does: "로그인 화면(Hosted UI)을 제공하고 ID 토큰을 발급합니다. api가 토큰 검증 키(JWKS)를 여기서 받습니다.",
    source: ["infra-cdk/lib/edge-stack.ts", "api/routers/auth.py"],
  },
  {
    id: "alb", title: "ALB", sub: "경로 규칙 2개", x: 344, y: ROW.r2, w: 124, h: H,
    does: "`X-Origin-Verify` 값이 맞는 요청만 전달합니다. `/api/*`는 api로, 나머지는 web으로 보냅니다.",
    source: ["infra-cdk/lib/compute-stack.ts"],
  },
  {
    id: "web", title: "web", sub: "Next.js 16", x: 510, y: ROW.r1, w: 156, h: H,
    does: "화면(HTML, JS)을 제공하는 ECS 서비스입니다. 데이터는 브라우저가 api에서 직접 받습니다.",
    source: ["web/", "infra-cdk/lib/compute-stack.ts"],
  },
  {
    id: "api", title: "api", sub: "FastAPI", x: 510, y: ROW.r2, w: 156, h: H,
    does: "시나리오 12개와 운영 화면의 API를 제공하는 ECS 서비스입니다. ID 토큰을 검증하고 세 저장소와 Bedrock을 호출합니다. 그래프에는 쓰지 않습니다.",
    source: ["api/main.py", "api/routers/", "api/services/"],
  },
  {
    id: "neptune", title: "Neptune", sub: "지식 그래프", x: 712, y: ROW.r1, w: 164, h: H,
    does: "22개 클래스의 노드와 관계를 저장합니다(openCypher). api는 읽기 전용 Cypher 게이트웨이로만 조회합니다.",
    source: ["infra-cdk/lib/data-stack.ts", "api/services/neptune.py", "api/services/cypher_guard.py"],
  },
  {
    id: "aoss", title: "OpenSearch", sub: "Serverless, 검색 인덱스", x: 712, y: ROW.r2, w: 164, h: H,
    does: "진입 클래스 15개의 노드를 이름으로 찾는 `mfg-search` 인덱스입니다. 키워드(BM25)와 벡터(k-NN) 검색을 함께 씁니다.",
    source: ["infra-cdk/lib/data-stack.ts", "api/services/search.py", "data/load_search.py"],
  },
  {
    id: "aurora", title: "Aurora PostgreSQL", sub: "문서 저장소", x: 712, y: ROW.r3, w: 164, h: H,
    does: "사용자가 만든 역량 질문과 지표 정의를 `mfg_docs` 테이블(jsonb) 하나에 저장합니다. 연결하지 못하면 api가 메모리의 기본 정의로 답합니다.",
    source: ["infra-cdk/lib/data-stack.ts", "api/services/store.py"],
  },
  {
    id: "dataset", title: "합성 데이터", sub: "data/output/", x: 912, y: ROW.r1, w: 144, h: H,
    does: "생성기가 만든 22개 클래스의 NDJSON 파일입니다. loader 이미지를 빌드할 때 함께 들어갑니다.",
    source: ["data/synthetic/", "data/schemas.py"],
  },
  {
    id: "loader", title: "loader task", sub: "일회성 ECS 태스크", x: 912, y: ROW.r2, w: 144, h: H,
    does: "스키마, 그래프, 검색 인덱스를 차례로 적재하고 끝납니다. VPC 안에서만 실행합니다.",
    source: ["loader/run.sh", "data/load_graph.py", "data/load_search.py", "ontology/upload.py"],
  },
  {
    id: "guardrail", title: "Guardrails", sub: "질문과 답 검사", x: 192, y: ROW.bedrock, w: 160, h: H,
    does: "질문(INPUT)과 답(OUTPUT)을 검사합니다. 질문이 차단되면 모델을 호출하지 않습니다.",
    source: ["infra-cdk/lib/ai-stack.ts", "api/services/guardrails.py"],
  },
  {
    id: "sonnet", title: "Claude Sonnet 5.5", sub: "대화 에이전트", x: 368, y: ROW.bedrock, w: 160, h: H,
    does: "대화형 에이전트의 모델입니다. 도구 7개 가운데 무엇을 호출할지 정하고 답을 씁니다.",
    source: ["api/services/agent.py", "api/routers/chat.py"],
  },
  {
    id: "haiku", title: "Claude Haiku 5.5", sub: "8D 초안, 후속 질문", x: 544, y: ROW.bedrock, w: 160, h: H,
    does: "8D 보고서 초안, 대화의 후속 질문 3개, 역량 질문 제안을 씁니다.",
    source: ["api/services/eight_d_writer.py", "api/services/followups.py", "api/services/cq_suggest.py"],
  },
  {
    id: "kb", title: "Knowledge Base", sub: "유사 사례 검색", x: 720, y: ROW.bedrock, w: 160, h: H,
    does: "대화의 `kb_search` 도구와 8D 보고서가 유사 사례를 찾는 곳입니다. ID가 설정된 환경에서만 결과가 있습니다.",
    source: ["api/services/kb.py", "infra-cdk/lib/ai-stack.ts"],
    optional: true,
  },
  {
    id: "titan", title: "Titan Embeddings", sub: "v2, 1024차원", x: 896, y: ROW.bedrock, w: 160, h: H,
    does: "글을 1024차원 벡터로 바꿉니다. 적재할 때는 노드의 이름을, 검색할 때는 검색어를 바꿉니다.",
    source: ["api/services/embedding.py", "data/load_search.py"],
  },
];

export const ZONES: MapZone[] = [
  { id: "ecs", title: "ECS Fargate", x: 500, y: 16, w: 176, h: 204 },
  { id: "bedrock", title: "Amazon Bedrock", x: 180, y: 356, w: 888, h: 108 },
];

// Lanes the corners sit on, so two lines never share a segment:
//   x 488  ALB → web        x 694  api → Neptune / Aurora     x 894  loader → Neptune
//   y 332  the bus from api down to the five Bedrock nodes
const BUS_Y = 332;
const bedrock = (x: number): Point[] => [[588, 208], [588, BUS_Y], [x, BUS_Y], [x, ROW.bedrock]];

export const EDGES: MapEdge[] = [
  { id: "browser-cloudfront", from: "browser", to: "cloudfront", points: [[132, 176], [168, 176]] },
  { id: "cloudfront-edge", from: "cloudfront", to: "edge", points: [[238, 144], [238, 108]], aux: true },
  { id: "cloudfront-alb", from: "cloudfront", to: "alb", points: [[308, 176], [344, 176]] },
  { id: "alb-web", from: "alb", to: "web", points: [[468, 160], [488, 160], [488, 76], [510, 76]] },
  { id: "alb-api", from: "alb", to: "api", points: [[468, 176], [510, 176]] },
  { id: "browser-cognito", from: "browser", to: "cognito", points: [[70, 208], [70, 276], [168, 276]], aux: true },
  { id: "api-cognito", from: "api", to: "cognito", points: [[540, 208], [540, 276], [308, 276]], aux: true },
  { id: "api-neptune", from: "api", to: "neptune", points: [[666, 162], [694, 162], [694, 76], [712, 76]] },
  { id: "api-aoss", from: "api", to: "aoss", points: [[666, 176], [712, 176]] },
  { id: "api-aurora", from: "api", to: "aurora", points: [[666, 190], [694, 190], [694, 276], [712, 276]] },
  { id: "api-guardrail", from: "api", to: "guardrail", points: bedrock(310) },
  { id: "api-sonnet", from: "api", to: "sonnet", points: bedrock(448) },
  { id: "api-haiku", from: "api", to: "haiku", points: bedrock(624) },
  { id: "api-kb", from: "api", to: "kb", points: bedrock(800) },
  { id: "api-titan", from: "api", to: "titan", points: bedrock(952) },
  { id: "dataset-loader", from: "dataset", to: "loader", points: [[984, 108], [984, 144]] },
  { id: "loader-neptune", from: "loader", to: "neptune", points: [[912, 162], [894, 162], [894, 76], [876, 76]] },
  { id: "loader-aoss", from: "loader", to: "aoss", points: [[912, 176], [876, 176]] },
  { id: "loader-titan", from: "loader", to: "titan", points: [[1016, 208], [1016, ROW.bedrock]] },
];

export type FlowId = "request" | "login" | "chat" | "search" | "eightd" | "saved" | "load";

/** `fwd` runs from the edge's `from` to its `to`; `back` is the answer coming back. */
export type StepEdge = { id: EdgeId; dir: "fwd" | "back" };

export type FlowStep = {
  title: string;
  text: string;
  nodes: NodeId[];
  edges: StepEdge[];
  /** Short label / value rows under the text: limits, routes, settings. */
  facts?: { label: string; value: string }[];
};

export type Flow = {
  id: FlowId;
  title: string;
  /** One sentence: what this flow is. */
  summary: string;
  /** The page where this flow can be tried. */
  href?: string;
  hrefLabel?: string;
  steps: FlowStep[];
};

const fwd = (...ids: EdgeId[]): StepEdge[] => ids.map((id) => ({ id, dir: "fwd" }));
const back = (...ids: EdgeId[]): StepEdge[] => ids.map((id) => ({ id, dir: "back" }));

const IN_NODES: NodeId[] = ["browser", "cloudfront", "alb", "api"];
const IN_EDGES = fwd("browser-cloudfront", "cloudfront-alb", "alb-api");
const OUT_EDGES = back("alb-api", "cloudfront-alb", "browser-cloudfront");

export const FLOWS: Flow[] = [
  {
    id: "request",
    title: "요청 경로",
    summary: "화면과 API 요청이 브라우저에서 컨테이너까지 전달되는 순서입니다.",
    steps: [
      {
        title: "CloudFront가 요청을 받습니다",
        text: "브라우저는 CloudFront 주소로만 요청합니다. 캐시와 압축을 쓰지 않으므로 SSE 응답이 조각 단위로 바로 전달됩니다.",
        nodes: ["browser", "cloudfront"],
        edges: fwd("browser-cloudfront"),
        facts: [
          { label: "캐시", value: "사용 안 함" },
          { label: "압축", value: "사용 안 함" },
        ],
      },
      {
        title: "Lambda@Edge가 로그인 쿠키를 확인합니다",
        text: "viewer request 단계의 함수가 `mfg_id_token` 쿠키가 있는지만 확인합니다. 없으면 `/api/auth/login`으로 가는 302 응답을 보냅니다. 토큰의 서명은 api가 확인합니다.",
        nodes: ["cloudfront", "edge"],
        edges: fwd("cloudfront-edge"),
      },
      {
        title: "ALB가 CloudFront에서 온 요청만 전달합니다",
        text: "CloudFront는 origin 요청에 `X-Origin-Verify` 헤더를 붙입니다. ALB 리스너는 이 값이 맞는 요청만 전달하고 나머지는 403으로 답합니다.",
        nodes: ["cloudfront", "alb"],
        edges: fwd("cloudfront-alb"),
      },
      {
        title: "경로에 따라 web 또는 api로 보냅니다",
        text: "`/api/*`는 api 서비스로, 그 밖의 경로는 web 서비스로 전달합니다. 두 서비스는 ECS Fargate(ARM64)에서 실행합니다.",
        nodes: ["alb", "web", "api"],
        edges: fwd("alb-web", "alb-api"),
        facts: [
          { label: "api 규칙", value: "우선순위 10, 상태 확인 /healthz" },
          { label: "web 규칙", value: "우선순위 100, 상태 확인 /api/health-web" },
        ],
      },
      {
        title: "api가 ID 토큰을 검증합니다",
        text: "api의 미들웨어가 쿠키의 ID 토큰을 검증합니다. 서명(RS256), 만료 시각, 발급자, 대상 앱 클라이언트, `token_use=id`를 확인합니다. 검증 키는 Cognito에서 받아 1시간 보관합니다.",
        nodes: ["api", "cognito"],
        edges: fwd("api-cognito"),
        facts: [{ label: "검증하지 않는 경로", value: "/healthz, /docs, /openapi.json" }],
      },
    ],
  },
  {
    id: "login",
    title: "로그인",
    summary: "로그인하지 않은 사용자가 화면을 열 때의 순서입니다.",
    steps: [
      {
        title: "쿠키가 없으면 로그인 주소로 보냅니다",
        text: "Lambda@Edge가 `mfg_id_token` 쿠키가 없는 요청에 `/api/auth/login`으로 가는 302 응답을 보냅니다.",
        nodes: ["browser", "cloudfront", "edge"],
        edges: fwd("browser-cloudfront", "cloudfront-edge"),
      },
      {
        title: "api가 state를 발급합니다",
        text: "`/api/auth/login`이 임의의 `state` 값을 만들어 `mfg_oauth_state` 쿠키에 저장하고 Cognito Hosted UI로 가는 302 응답을 보냅니다.",
        nodes: ["cloudfront", "alb", "api"],
        edges: fwd("cloudfront-alb", "alb-api"),
        facts: [{ label: "쿠키 속성", value: "HttpOnly, Secure, SameSite=Lax" }],
      },
      {
        title: "Cognito Hosted UI에서 로그인합니다",
        text: "사용자가 Hosted UI에서 로그인하면 Cognito가 인증 코드와 `state`를 붙여 `/api/auth/callback`으로 돌려보냅니다.",
        nodes: ["browser", "cognito"],
        edges: fwd("browser-cognito"),
      },
      {
        title: "코드를 토큰으로 바꿉니다",
        text: "`/api/auth/callback`이 `state`를 쿠키의 값과 비교한 뒤 Cognito의 `/oauth2/token`에서 코드를 ID 토큰으로 바꿉니다. `state`가 다르면 400으로 답합니다.",
        nodes: ["api", "cognito"],
        edges: fwd("api-cognito"),
      },
      {
        title: "ID 토큰을 쿠키로 저장합니다",
        text: "api가 ID 토큰을 `mfg_id_token` 쿠키에 저장하고 화면으로 돌려보냅니다. 이후 요청은 「요청 경로」의 순서로 처리됩니다.",
        nodes: IN_NODES,
        edges: OUT_EDGES,
        facts: [{ label: "쿠키 속성", value: "HttpOnly, Secure, SameSite=Lax, 1시간" }],
      },
    ],
  },
  {
    id: "chat",
    title: "대화형 에이전트",
    summary: "질문 하나에 답하는 동안 api가 호출하는 순서입니다. 진행 상황은 SSE로 전달됩니다.",
    href: "/chat",
    hrefLabel: "대화형 에이전트 열기",
    steps: [
      {
        title: "질문과 이전 대화를 받습니다",
        text: "화면이 질문과 함께 완료된 이전 대화를 보냅니다. api는 대화 상태를 보관하지 않으며 이전 대화는 글만 다시 사용합니다.",
        nodes: IN_NODES,
        edges: IN_EDGES,
        facts: [{ label: "이전 대화 한도", value: "최근 6쌍, 24,000자" }],
      },
      {
        title: "Guardrails가 질문을 검사합니다",
        text: "질문과 이전 질문들을 `ApplyGuardrail`(INPUT)로 검사합니다. 차단되면 모델을 호출하지 않고 `guardrail_intervened`로 끝냅니다.",
        nodes: ["api", "guardrail"],
        edges: fwd("api-guardrail"),
      },
      {
        title: "Sonnet 5.5가 호출할 도구를 정합니다",
        text: "Converse 스트림으로 Sonnet 5.5를 호출합니다. 모델은 도구를 호출하기 전에 한 문장으로 진행 상황을 알립니다.",
        nodes: ["api", "sonnet"],
        edges: fwd("api-sonnet"),
        facts: [
          { label: "도구 호출 반복", value: "최대 8회" },
          { label: "effort", value: "MFG_SONNET_EFFORT, 기본 low" },
        ],
      },
      {
        title: "도구가 저장소를 읽습니다",
        text: "KPI 형태의 질문은 `metric_search`로 저장된 지표를 찾아 `metric_run`으로 실행합니다. 맞는 지표가 없을 때만 모델이 쓴 Cypher를 `neptune_query`로 실행합니다. 그래프 질의는 모두 읽기 전용 게이트웨이를 거칩니다.",
        nodes: ["api", "neptune", "aoss", "aurora", "titan", "kb"],
        edges: fwd("api-neptune", "api-aoss", "api-aurora", "api-titan", "api-kb"),
        facts: [
          { label: "도구 7개", value: "search_semantic, neptune_query, kb_search, compliance_check, metric_search, metric_run, memory_save" },
          { label: "그래프 질의 한도", value: "LIMIT 100, 100행, 32KB" },
        ],
      },
      {
        title: "Guardrails가 답을 검사합니다",
        text: "스트리밍이 끝난 답을 `ApplyGuardrail`(OUTPUT)로 검사합니다. 탐지 모드인 주제는 차단하지 않고 「탐지(모니터링)」로 표시합니다.",
        nodes: ["api", "guardrail"],
        edges: fwd("api-guardrail"),
      },
      {
        title: "Haiku 5.5가 후속 질문을 만듭니다",
        text: "활성 페르소나에 맞춘 후속 질문 3개를 만듭니다. 실패하거나 늦으면 후속 질문 없이 끝냅니다.",
        nodes: ["api", "haiku"],
        edges: fwd("api-haiku"),
        facts: [{ label: "제한 시간", value: "5초, 300 토큰" }],
      },
      {
        title: "SSE로 화면에 전달합니다",
        text: "2번부터 6번까지의 진행 문장, 도구 호출, 답, 후속 질문은 생기는 대로 이벤트로 전달됩니다. 스트림은 `stop` 이벤트 하나로 끝납니다.",
        nodes: IN_NODES,
        edges: OUT_EDGES,
      },
    ],
  },
  {
    id: "search",
    title: "의미 검색",
    summary: "검색어로 부품을 찾고 주변 그래프를 함께 보여 주는 순서입니다.",
    href: "/search",
    hrefLabel: "의미 검색 열기",
    steps: [
      {
        title: "검색어를 받습니다",
        text: "화면이 `POST /api/search`로 검색어를 보냅니다.",
        nodes: IN_NODES,
        edges: IN_EDGES,
      },
      {
        title: "검색어를 벡터로 바꿉니다",
        text: "Titan Embeddings v2로 검색어를 1024차원 벡터로 바꿉니다.",
        nodes: ["api", "titan"],
        edges: fwd("api-titan"),
      },
      {
        title: "키워드와 벡터로 함께 찾습니다",
        text: "검색 인덱스에서 BM25 검색과 k-NN 검색을 각각 50건씩 실행하고 두 순위를 api가 RRF로 합칩니다. 부품(`Component`) 문서만 대상으로 합니다.",
        nodes: ["api", "aoss"],
        edges: fwd("api-aoss"),
        facts: [{ label: "재순위 모델", value: "설정 없음 (RRF 순위 사용)" }],
      },
      {
        title: "상위 부품의 주변 그래프를 읽습니다",
        text: "상위 부품 5개까지의 1홉 이웃을 Neptune에서 읽습니다.",
        nodes: ["api", "neptune"],
        edges: fwd("api-neptune"),
      },
      {
        title: "결과와 그래프를 돌려줍니다",
        text: "검색 결과와 그래프를 한 응답으로 돌려줍니다. 검색 인덱스나 그래프를 읽지 못하면 합성 결과로 답하고 응답에 `_synthetic`으로 표시합니다.",
        nodes: IN_NODES,
        edges: OUT_EDGES,
      },
    ],
  },
  {
    id: "eightd",
    title: "8D 보고서",
    summary: "품질 사고 하나의 8D 보고서 초안을 만드는 순서입니다. 단계가 끝날 때마다 SSE 이벤트가 전달됩니다.",
    href: "/eight-d",
    hrefLabel: "8D 보고서 열기",
    steps: [
      {
        title: "사고 ID를 받습니다",
        text: "화면이 품질 사고 ID를 보내고 SSE 스트림을 엽니다.",
        nodes: IN_NODES,
        edges: IN_EDGES,
      },
      {
        title: "지식 그래프에서 사고를 조회합니다",
        text: "Neptune에서 품질 사고의 제목, 부품, 공장, 심각도를 읽습니다. 읽지 못하면 예시 사고로 진행하고 응답에 `_synthetic`으로 표시합니다.",
        nodes: ["api", "neptune"],
        edges: fwd("api-neptune"),
      },
      {
        title: "유사 사례를 검색합니다",
        text: "사고 제목으로 Knowledge Base에서 유사 사례 3건을 찾습니다. Knowledge Base ID가 설정되지 않은 환경에서는 결과 없이 다음 단계로 갑니다.",
        nodes: ["api", "kb"],
        edges: fwd("api-kb"),
      },
      {
        title: "Haiku 5.5가 초안을 씁니다",
        text: "Haiku 5.5가 8D 초안을 씁니다. 제한 시간 안에 답이 없으면 정해진 양식으로 채운 초안을 대신 씁니다.",
        nodes: ["api", "haiku"],
        edges: fwd("api-haiku"),
        facts: [
          { label: "제한 시간", value: "25초" },
          { label: "출력 한도", value: "3,000 토큰" },
        ],
      },
      {
        title: "초안을 화면에 전달합니다",
        text: "초안을 `result` 이벤트로 보내고 `stop` 이벤트 하나로 끝냅니다.",
        nodes: IN_NODES,
        edges: OUT_EDGES,
      },
    ],
  },
  {
    id: "saved",
    title: "저장된 질의",
    summary: "역량 질문, 지표, 규칙은 이름이 있는 읽기 전용 질의입니다. 정의를 저장하고 실행하는 순서입니다.",
    href: "/metrics",
    hrefLabel: "지표 저장소 열기",
    steps: [
      {
        title: "정의를 읽습니다",
        text: "역량 질문과 지표 정의는 Aurora PostgreSQL의 `mfg_docs` 테이블에 있습니다. 규칙 48개는 코드(`ontology/rules.py`)에 선언돼 있습니다. 데이터베이스에 연결하지 못하면 메모리의 기본 정의로 답하고 응답에 `store: \"memory\"`로 표시합니다.",
        nodes: ["api", "aurora"],
        edges: fwd("api-aurora"),
      },
      {
        title: "저장하기 전에 질의를 검사합니다",
        text: "질의가 읽기 전용인지, 질의에 쓴 클래스와 관계가 온톨로지 레지스트리에 있는지 확인합니다. 통과하지 못한 정의는 저장하지 않고 이유를 돌려줍니다(422).",
        nodes: ["api"],
        edges: [],
      },
      {
        title: "읽기 전용 게이트웨이로 실행합니다",
        text: "쓰기 구문을 거부하고 `LIMIT`을 제한한 뒤 Neptune에서 실행합니다. api 태스크 역할에는 그래프를 읽는 권한만 있습니다.",
        nodes: ["api", "neptune"],
        edges: fwd("api-neptune"),
        facts: [{ label: "결과 한도", value: "LIMIT 100, 100행, 32KB" }],
      },
      {
        title: "그래프를 읽지 못한 실행은 통과로 표시하지 않습니다",
        text: "그래프에 연결하지 못하면 지표는 `graph_unavailable`, 역량 질문은 `skipped`로 답합니다. 0이나 통과로 표시하지 않습니다.",
        nodes: IN_NODES,
        edges: OUT_EDGES,
      },
    ],
  },
  {
    id: "load",
    title: "데이터 적재",
    summary: "일회성 loader task가 합성 데이터를 그래프와 검색 인덱스에 적재하는 순서입니다. api는 이 경로에 없습니다.",
    href: "/ops/stores",
    hrefLabel: "데이터 저장소 열기",
    steps: [
      {
        title: "이미지에 든 데이터를 읽습니다",
        text: "loader 이미지는 빌드한 호스트의 `data/output/*.ndjson`을 포함합니다. 명령 없이 실행하면 schema, graph, search 세 단계를 차례로 실행합니다.",
        nodes: ["dataset", "loader"],
        edges: fwd("dataset-loader"),
      },
      {
        title: "스키마를 올립니다 (schema)",
        text: "`ontology/schema.ttl`을 SPARQL UPDATE로 Neptune에 올립니다. 이름 있는 그래프 하나를 통째로 교체합니다.",
        nodes: ["loader", "neptune"],
        edges: fwd("loader-neptune"),
      },
      {
        title: "그래프를 다시 적재합니다 (graph)",
        text: "레지스트리의 모든 레이블을 지운 뒤 openCypher `UNWIND`와 `MERGE`로 다시 적재합니다. 전체 재적재입니다.",
        nodes: ["loader", "neptune"],
        edges: fwd("loader-neptune"),
        facts: [{ label: "적재량", value: "노드 10,844개, 관계 31,119개" }],
      },
      {
        title: "노드의 이름을 벡터로 바꿉니다 (search)",
        text: "진입 클래스 15개의 노드를 Titan Embeddings v2로 1024차원 벡터로 바꿉니다.",
        nodes: ["loader", "titan"],
        edges: fwd("loader-titan"),
        facts: [{ label: "대상", value: "문서 4,370건" }],
      },
      {
        title: "검색 인덱스를 다시 만듭니다 (search)",
        text: "`mfg-search` 인덱스를 지우고 새로 만든 뒤 `_bulk`로 문서를 씁니다. 검색 인덱스만 다시 만들 때는 태스크의 명령을 `search`로 지정합니다.",
        nodes: ["loader", "aoss"],
        edges: fwd("loader-aoss"),
      },
    ],
  },
];

/** How one element is drawn. `fwd` / `back` are a line with the request or the
 *  answer moving along it; `on` is lit without motion; `dim` is out of the picture. */
export type NodeState = "on" | "dim";
export type EdgeState = "fwd" | "back" | "on" | "dim";
export type MapState = { nodes: Record<NodeId, NodeState>; edges: Record<EdgeId, EdgeState> };

function blank(): MapState {
  const nodes = {} as Record<NodeId, NodeState>;
  const edges = {} as Record<EdgeId, EdgeState>;
  for (const n of NODES) nodes[n.id] = "dim";
  for (const e of EDGES) edges[e.id] = "dim";
  return { nodes, edges };
}

/** A flow as a whole: everything it uses is lit, nothing moves. */
export function flowState(flow: Flow): MapState {
  const state = blank();
  for (const step of flow.steps) {
    for (const id of step.nodes) state.nodes[id] = "on";
    for (const e of step.edges) state.edges[e.id] = "on";
  }
  return state;
}

/** One step of a flow: its nodes lit, its lines moving, the rest dimmed. An index
 *  outside the flow is the flow as a whole. */
export function stepState(flow: Flow, index: number): MapState {
  const step = flow.steps[index];
  if (!step) return flowState(flow);
  const state = blank();
  for (const id of step.nodes) state.nodes[id] = "on";
  for (const e of step.edges) state.edges[e.id] = e.dir;
  return state;
}

/** One component: the node, what it is connected to and the lines between them. */
export function nodeState(id: NodeId): MapState {
  const state = blank();
  state.nodes[id] = "on";
  for (const e of EDGES) {
    if (e.from !== id && e.to !== id) continue;
    state.edges[e.id] = "on";
    state.nodes[e.from] = "on";
    state.nodes[e.to] = "on";
  }
  return state;
}

/** The flows a component takes part in, in the order they are listed. */
export function flowsOf(id: NodeId): Flow[] {
  return FLOWS.filter((f) => f.steps.some((s) => s.nodes.includes(id)));
}

export type LiveTone = "ok" | "warn" | "bad" | "muted";
export type LiveValue = { text: string; tone: LiveTone };

const unread = (reason: ProbeError): LiveValue => ({ text: REASON[reason].short, tone: "warn" });

function stateTone(state: string, steady: string[]): LiveTone {
  if (steady.includes(state)) return "ok";
  return /fail|inaccessible|incompatible|inactive/i.test(state) ? "bad" : "warn";
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What `/api/ops/resources` says about each node, as the one line drawn on it.
 *  A group the API could not read shows the reason — never a zero. A node the
 *  status says nothing about has no entry. */
export function liveValues(status: InfraStatus | null | undefined): Partial<Record<NodeId, LiveValue>> {
  if (!status) return {};
  const out: Partial<Record<NodeId, LiveValue>> = {};

  if (status.compute.error) {
    out.web = unread(status.compute.error);
    out.api = unread(status.compute.error);
  } else {
    for (const id of ["web", "api"] as const) {
      const svc = status.compute.services.find((s) => s.name.endsWith(`-${id}`));
      if (!svc || !num(svc.running) || !num(svc.desired)) continue;
      out[id] = {
        text: `태스크 ${svc.running} / ${svc.desired}`,
        tone: svc.desired > 0 && svc.running === svc.desired ? "ok" : "warn",
      };
    }
  }

  for (const [id, cluster] of [["neptune", status.graph], ["aurora", status.documents]] as const) {
    if (cluster.error) {
      out[id] = unread(cluster.error);
    } else if (cluster.status) {
      const capacity = num(cluster.current_capacity) ? `, ${cluster.current_capacity} ${cluster.capacity_unit}` : "";
      out[id] = { text: `${cluster.status}${capacity}`, tone: stateTone(cluster.status, ["available"]) };
    }
  }

  if (status.search.error) {
    out.aoss = unread(status.search.error);
  } else if (status.search.status) {
    const count = num(status.search.doc_count) ? `, 문서 ${status.search.doc_count.toLocaleString()}건` : "";
    out.aoss = { text: `${status.search.status}${count}`, tone: stateTone(status.search.status, ["ACTIVE"]) };
  }

  if (status.edge.error) {
    out.cloudfront = unread(status.edge.error);
  } else if (status.edge.status) {
    out.cloudfront = { text: status.edge.status, tone: stateTone(status.edge.status, ["Deployed"]) };
  }

  if (status.auth.error) {
    out.cognito = unread(status.auth.error);
  } else if (num(status.auth.estimated_users)) {
    out.cognito = { text: `사용자 ${status.auth.estimated_users}명`, tone: "muted" };
  }

  // Settings, not a live read: what the API is configured to call.
  out.sonnet = { text: `effort ${status.ai.chat_effort}`, tone: "muted" };
  out.guardrail = status.ai.guardrail_id
    ? { text: `버전 ${status.ai.guardrail_version ?? "—"}`, tone: "muted" }
    : { text: REASON.not_configured.short, tone: "warn" };
  out.kb = { text: status.ai.kb_id ? "설정됨" : REASON.not_configured.short, tone: "muted" };

  return out;
}
