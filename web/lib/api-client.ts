import { apiUrl } from "./api-base";
import type { ChatTurn } from "./chat-history";

const SESSION_EXPIRED_MSG =
  "로그인 세션이 만료되었습니다. 페이지를 새로고침하면 자동 재로그인됩니다.";

/** Send the browser to the Cognito login flow. */
function redirectToLogin(): void {
  if (typeof window !== "undefined") {
    window.location.href = apiUrl("/auth/login");
  }
}

/** Redirect to Cognito login when the API returns 401. */
function handleUnauthorized(): never {
  redirectToLogin();
  throw new Error("authentication required");
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const r = await fetch(apiUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "include",
    signal,
  });
  if (r.status === 401) handleUnauthorized();
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return r.json();
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(apiUrl(path), { credentials: "include", signal });
  if (r.status === 401) handleUnauthorized();
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return r.json();
}

/** A failed call to one of the definition APIs (competency questions, metrics, rules),
 *  with what the API said about it — so a page can show "쓰기 구문 SET은 저장할 수
 *  없습니다" instead of "→ 422". */
export class ApiError extends Error {
  readonly status: number;
  /** Reasons from a 422 (`detail.problems`, or Pydantic's field errors). */
  readonly problems: string[];
  /** The stored version from a 409 (`detail.current_version`): someone else saved first. */
  readonly currentVersion?: number;

  constructor(status: number, message: string, problems: string[] = [], currentVersion?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.problems = problems;
    this.currentVersion = currentVersion;
  }
}

const STATUS_MESSAGE: Record<number, string> = {
  403: "이 정의를 바꿀 권한이 없습니다",
  404: "대상을 찾을 수 없습니다",
  409: "다른 사람이 먼저 저장했습니다",
  422: "입력을 확인하세요",
  503: "저장소에 연결할 수 없습니다",
};

/** FastAPI error bodies: `{detail: {problems, message, current_version}}` from the
 *  routers, `{detail: [{loc, msg}]}` from request validation, or `{detail: "text"}`. */
async function apiErrorFrom(path: string, r: Response): Promise<ApiError> {
  let message = STATUS_MESSAGE[r.status] ?? `${path} → ${r.status}`;
  let problems: string[] = [];
  let currentVersion: number | undefined;
  try {
    const detail = ((await r.json()) as { detail?: unknown }).detail;
    if (Array.isArray(detail)) {
      problems = detail.map((d) => {
        const item = (d ?? {}) as { loc?: unknown[]; msg?: unknown };
        const field = Array.isArray(item.loc) ? item.loc.slice(1).join(".") : "";
        return field ? `${field}: ${String(item.msg ?? "")}` : String(item.msg ?? "");
      });
    } else if (detail && typeof detail === "object") {
      const d = detail as { problems?: unknown; message?: unknown; current_version?: unknown };
      if (Array.isArray(d.problems)) problems = d.problems.map(String);
      if (typeof d.message === "string" && d.message) message = d.message;
      if (typeof d.current_version === "number") currentVersion = d.current_version;
    } else if (typeof detail === "string" && detail) {
      message = detail;
    }
  } catch {
    // Not JSON (a proxy error page): the status message stands.
  }
  return new ApiError(r.status, message, problems, currentVersion);
}

async function requestJson<T>(
  method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: unknown, signal?: AbortSignal,
): Promise<T> {
  const r = await fetch(apiUrl(path), {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "include",
    signal,
  });
  if (r.status === 401) handleUnauthorized();
  if (!r.ok) throw await apiErrorFrom(path, r);
  return r.json();
}

export const api = {
  search: (q: string, persona = "buyer", top_n = 10) =>
    postJson<{ hits: unknown[]; subgraph: unknown }>("/search", { q, persona, top_n }),
  insights: (question: string, persona = "buyer") =>
    postJson("/insights", { question, persona }),
  specMatch: (requirements: string, top_n = 5) =>
    postJson("/spec-match", { requirements, top_n }),
  compliance: (component_id: string) =>
    postJson("/compliance", { component_id }),
  substitute: (component_id: string, same_supplier_ok = false, top_n = 8) =>
    postJson("/substitute", { component_id, same_supplier_ok, top_n }),
  substituteSamples: (limit = 15) =>
    getJson(`/substitute/samples?limit=${limit}`),
  price: (component_id: string) =>
    postJson("/price", { component_id }),
  priceSamples: (limit = 15) =>
    getJson(`/substitute/samples?limit=${limit}`),
  lanes: () => getJson("/lane"),
  reroute: (event: string) => postJson("/lane/reroute", { event }),
  rfm: (tier = 1, top_n = 20) => postJson("/supplier-rfm", { tier, top_n }),
  esg: (plant_id?: string) => postJson("/esg", { plant_id }),
  pdm: (plant_id?: string) => postJson("/pdm", { plant_id }),
};

// ─── Object explorer ─────────────────────────────────────────────────────────

// listObjects — GET /api/objects/<label>?limit=N
export function listObjects<T = { label: string; items: unknown[] }>(
  label: string, limit = 100, signal?: AbortSignal,
) {
  return getJson<T>(`/objects/${encodeURIComponent(label)}?limit=${limit}`, signal);
}

// getObject — GET /api/objects/<label>/<id> (properties + 1-hop subgraph)
export function getObject<T = Record<string, unknown>>(
  label: string, id: string, signal?: AbortSignal,
) {
  return getJson<T>(`/objects/${encodeURIComponent(label)}/${encodeURIComponent(id)}`, signal);
}

// ─── Ontology schema (/schema) ───────────────────────────────────────────────
// GET /api/ontology/schema — every class with its properties, every relationship
// type with the classes it joins, as the registry and the class models declare them.

/** How the loader keeps a field: a node property, a comma-joined node property
 *  (a list the API reads from the node), or relationships only. */
export type FieldStorage = "node" | "node_joined" | "edge";
/** How a relationship is derived from a field: one id, a list of ids, a list of
 *  objects (their other keys become edge properties), or equal values. */
export type EdgeKind = "fk" | "fk_list" | "objects" | "join";

export interface SchemaFieldRef {
  rel: string;
  /** The class at the other end. */
  target: string;
  /** `(this class)-[:rel]->(target)` when true, the reverse when false. */
  outgoing: boolean;
  kind: EdgeKind;
}
export interface SchemaField {
  name: string;
  type: string;
  /** Allowed values of an enumerated field. */
  values: string[];
  required: boolean;
  default?: string | null;
  /** Holds the application id of the node. */
  identifier: boolean;
  storage: FieldStorage;
  refs: SchemaFieldRef[];
}
export interface SchemaClass {
  label: string;
  ko: string;
  /** A traversal may start here: the class is indexed for search. */
  entry: boolean;
  /** Public reference data, not generated records. */
  reference: boolean;
  id_field: string;
  fields: SchemaField[];
}
export interface SchemaRelationRule {
  source: string;
  target: string;
  /** The class whose `field` the relationship is derived from. */
  record: string;
  field: string;
  kind: EdgeKind;
  join_field: string;
}
export interface SchemaRelation {
  rel: string;
  /** Object property name in schema.ttl. */
  ttl: string;
  sources: string[];
  targets: string[];
  /** Properties the loader writes on the edge. */
  props: string[];
  rules: SchemaRelationRule[];
}
export interface OntologySchema {
  namespace: string;
  class_count: number;
  property_count: number;
  relation_type_count: number;
  relation_count: number;
  classes: SchemaClass[];
  relations: SchemaRelation[];
}

export const ontologySchema = () => getJson<OntologySchema>(`/ontology/schema`);

// ─── Ops console (typed surface for /ops/[area] page) ────────────────────────

export type IngestStatus = {
  neptune: Record<string, number>;
  opensearch_docs: number;
  opensearch_index: string;
  /** True when the counts are the API's fallback sample numbers (Neptune / OpenSearch unreachable). */
  synthetic?: boolean;
};

export type GuardrailEvent = { timestamp: number; message: string };
export type GuardrailTopic = { name: string; ko: string; definition: string };
export type GuardrailResponse = {
  events: GuardrailEvent[];
  bedrock_guardrail_id: string;
  topics: GuardrailTopic[];
};

export type MemoryEvent = {
  actor_id?: string | null;
  role?: string | null;
  text?: string | null;
  event_timestamp?: string | null;
  raw?: Record<string, unknown>;
};
export type MemorySnapshot = {
  memory_id: string;
  session_id?: string | null;
  events: MemoryEvent[];
};

export type EvalRow = {
  q: string;
  keywords: string[];
  hit_count: number;
  passed: boolean;
  latency_ms: number;
  error?: string | null;
};
export type EvalResponse = {
  pass_rate: number;
  passes: number;
  total: number;
  avg_latency_ms: number;
  cached_at_unix: number;
  rows: EvalRow[];
};

export type TraceEvent = {
  ts: number;
  session_id: string;
  actor_id: string;
  tool: string;
  input: Record<string, unknown>;
};
export type TraceResponse = { events: TraceEvent[]; total: number };

/** Why a group of `/ops/resources` has no answer. It is a state of its own — never
 *  shown as an empty or a zero value. */
export type ProbeError = "access_denied" | "not_configured" | "not_found" | "unreachable" | "error";

export type EcsServiceStatus = {
  name: string;
  status?: string | null;
  desired?: number | null;
  running?: number | null;
  pending?: number | null;
  rollout_state?: string | null;
  /** `family:revision` */
  task_definition?: string | null;
  /** ISO 8601, UTC */
  deployed_at?: string | null;
};
export type ComputeStatus = {
  cluster?: string | null;
  services: EcsServiceStatus[];
  error?: ProbeError | null;
};
export type ClusterStatus = {
  identifier?: string | null;
  engine?: string | null;
  engine_version?: string | null;
  status?: string | null;
  capacity_unit: "NCU" | "ACU";
  min_capacity?: number | null;
  max_capacity?: number | null;
  current_capacity?: number | null;
  /** The cluster answered but its capacity metric did not. */
  current_capacity_error?: ProbeError | null;
  iam_auth?: boolean | null;
  encrypted?: boolean | null;
  error?: ProbeError | null;
};
export type SearchStatus = {
  collection?: string | null;
  status?: string | null;
  type?: string | null;
  standby_replicas?: string | null;
  index?: string | null;
  doc_count?: number | null;
  /** The collection answered but the index count did not (or the other way round). */
  doc_count_error?: ProbeError | null;
  error?: ProbeError | null;
};
export type EdgeStatus = {
  status?: string | null;
  enabled?: boolean | null;
  domain_name?: string | null;
  aliases: string[];
  price_class?: string | null;
  http_version?: string | null;
  error?: ProbeError | null;
};
export type AuthStatus = {
  pool_id?: string | null;
  pool_name?: string | null;
  estimated_users?: number | null;
  mfa?: string | null;
  error?: ProbeError | null;
};
/** What the API is configured to call — settings, not a live read. */
export type AiStatus = {
  chat_model: string;
  chat_effort: string;
  haiku_model: string;
  embed_model: string;
  rerank_model?: string | null;
  guardrail_id?: string | null;
  guardrail_version?: string | null;
  kb_id?: string | null;
};
export type InfraStatus = {
  /** ISO 8601, UTC — when the reads ran (the API keeps a result for `cache_ttl_s`). */
  checked_at: string;
  cache_ttl_s: number;
  compute: ComputeStatus;
  graph: ClusterStatus;
  documents: ClusterStatus;
  search: SearchStatus;
  edge: EdgeStatus;
  auth: AuthStatus;
  ai: AiStatus;
};

/** What the three data stores hold (`/ops/stores`). A store with `error` was not read:
 *  its figures are absent, never zero. */
export type GraphClassCount = {
  label: string;
  /** Korean class name; null for a label the registry does not declare. */
  ko?: string | null;
  /** A class a traversal starts from (also indexed for search). */
  entry: boolean;
  count: number;
  sample_id?: string | null;
};
export type GraphRelationshipCount = { rel: string; sources: string[]; targets: string[]; count: number };
export type GraphContents = {
  /** `dataset`: Neptune could not be asked, so the generated dataset was counted in its
   *  place. `source_reason` says why. */
  source?: "neptune" | "dataset" | null;
  source_reason?: ProbeError | null;
  nodes?: number | null;
  edges?: number | null;
  classes: GraphClassCount[];
  relationships: GraphRelationshipCount[];
  error?: ProbeError | null;
};
export type SearchLabelCount = { label: string; ko?: string | null; count: number };
export type SearchVectorField = {
  field: string;
  dimension?: number | null;
  method?: string | null;
  space_type?: string | null;
  engine?: string | null;
};
export type SearchSample = { id?: string | null; label?: string | null; name?: string | null; text?: string | null };
export type SearchContents = {
  index?: string | null;
  documents?: number | null;
  /** The class counts, the vector field and the samples are reads of their own: each
   *  can fail while the document count answered. */
  classes: SearchLabelCount[];
  classes_error?: ProbeError | null;
  vector?: SearchVectorField | null;
  vector_error?: ProbeError | null;
  samples: SearchSample[];
  samples_error?: ProbeError | null;
  error?: ProbeError | null;
};
export type DocumentKindCount = { kind: string; count: number };
export type RecentDocument = {
  kind: string;
  id: string;
  name: string;
  version?: number | null;
  /** ISO 8601, UTC */
  updated_at?: string | null;
};
export type DocumentContents = {
  store?: StoreBackend | null;
  total?: number | null;
  kinds: DocumentKindCount[];
  /** Competency questions per review status. */
  cq_status: Record<string, number>;
  recent: RecentDocument[];
  error?: ProbeError | null;
};
export type StoreContents = {
  /** ISO 8601, UTC — when the reads ran (the API keeps a result for `cache_ttl_s`). */
  checked_at: string;
  cache_ttl_s: number;
  graph: GraphContents;
  search: SearchContents;
  documents: DocumentContents;
};

export const opsResources = () => getJson<InfraStatus>(`/ops/resources`);
export const opsStores = () => getJson<StoreContents>(`/ops/stores`);
export const opsIngest = () => getJson<IngestStatus>(`/ops/ingest`);
export const opsGuardrail = (minutes = 60, limit = 40) =>
  getJson<GuardrailResponse>(`/ops/guardrail?minutes=${minutes}&limit=${limit}`);
export const opsMemory = (sessionId?: string, topK = 30) => {
  const qp = sessionId
    ? `?session_id=${encodeURIComponent(sessionId)}&top_k=${topK}`
    : `?top_k=${topK}`;
  return getJson<MemorySnapshot>(`/ops/memory${qp}`);
};
export const opsEval = (run = false) =>
  getJson<EvalResponse>(`/ops/eval?run=${run}`);
export const opsTrace = (limit = 50, sessionId?: string) => {
  const qp = sessionId
    ? `?limit=${limit}&session_id=${encodeURIComponent(sessionId)}`
    : `?limit=${limit}`;
  return getJson<TraceResponse>(`/ops/trace${qp}`);
};

// ─── Competency questions · metric store · rules ─────────────────────────────
// Failures from these throw `ApiError`.

/** Where definitions live. `memory` = the database is not connected: what is saved
 *  is lost on restart and not shared between API tasks. */
export type StoreBackend = "postgres" | "memory";

/** Static report on a query against the ontology registry (`cypher_guard.analyze`). */
export interface CypherCheck {
  ok: boolean;
  empty: boolean;
  read_only: boolean;
  blocked_clause: string | null;
  labels: string[];
  rels: string[];
  params: string[];
  unknown_labels: string[];
  unknown_rels: string[];
  bad_patterns: string[];
  unknown_rel_props: string[];
}

export type Scalar = string | number;

export type MetricParamType = "string" | "integer" | "number";
export interface MetricParam {
  name: string;
  type: MetricParamType;
  required: boolean;
  default: Scalar | null;
  description: string;
  example: Scalar | null;
}
export interface MetricInput {
  name: string;
  description: string;
  unit: string;
  cypher: string;
  params: MetricParam[];
  keywords: string[];
}
export interface MetricDoc extends MetricInput {
  id: string;
  version: number;
  owner?: string;
  builtin?: boolean;
  updated_at?: string;
  updated_by?: string;
  check: CypherCheck;
}
export interface MetricList { metrics: MetricDoc[]; count: number; store: StoreBackend }
export interface MetricValidation { ok: boolean; problems: string[]; check: CypherCheck }
export interface MetricRun {
  metric_id: string;
  name?: string;
  unit?: string;
  version?: number;
  params?: Record<string, Scalar>;
  /** `graph_unavailable`: the graph was not asked — no figure. `query_error`: Neptune refused the query. */
  status: "ok" | "graph_unavailable" | "query_error";
  columns: string[];
  rows: Record<string, unknown>[];
  row_count: number;
  truncated?: boolean;
  latency_ms?: number;
  note?: string;
  error?: string;
}

export const metricsApi = {
  list: () => requestJson<MetricList>("GET", "/metrics"),
  create: (body: MetricInput & { id: string }) => requestJson<MetricDoc>("POST", "/metrics", body),
  update: (id: string, body: MetricInput & { version: number }) =>
    requestJson<MetricDoc>("PUT", `/metrics/${encodeURIComponent(id)}`, body),
  remove: (id: string) =>
    requestJson<{ deleted: boolean }>("DELETE", `/metrics/${encodeURIComponent(id)}`),
  validate: (body: MetricInput) => requestJson<MetricValidation>("POST", "/metrics/validate", body),
  run: (id: string, params: Record<string, Scalar>) =>
    requestJson<MetricRun>("POST", `/metrics/${encodeURIComponent(id)}/run`, { params }),
};

export type CqStatus = "draft" | "review" | "approved" | "retired";
export type CqRunStatus = "pass" | "fail" | "skipped" | "error";
export interface CqExpectation {
  kind: "min_rows" | "max_rows" | "contains";
  value: number;
  text: string;
}
export interface CqInput {
  question: string;
  persona: string | null;
  cypher: string;
  params: Record<string, Scalar>;
  expectation: CqExpectation;
  gaps: string[];
}
export interface CqComment {
  by: string;
  at: string;
  text: string;
  kind: "comment" | "status";
  to?: CqStatus;
}
export interface CqRun {
  at: string;
  by: string;
  status: CqRunStatus;
  /** Where a result came from: the static ontology check or the data in the graph. */
  stage?: "ontology" | "data";
  detail?: string;
  row_count?: number;
  latency_ms?: number;
  sample?: unknown[];
}
export interface CqDoc extends CqInput {
  id: string;
  status: CqStatus;
  version: number;
  author?: string;
  builtin?: boolean;
  updated_at?: string;
  comments?: CqComment[];
  runs?: CqRun[];
  check: CypherCheck;
  last_run: CqRun | null;
}
export interface CqList { cqs: CqDoc[]; count: number; store: StoreBackend }
export interface CqRunAll {
  total: number; pass: number; fail: number; skipped: number; error: number; cqs: CqDoc[];
}
export interface CqCoverage {
  cq_count: number;
  classes: { label: string; ko: string; group: string; entry: boolean; cqs: string[] }[];
  relations: { rel: string; src: string[]; dst: string[]; cqs: string[] }[];
  gaps: { name: string; cqs: string[] }[];
  classes_covered: number;
  classes_total: number;
  relations_covered: number;
  relations_total: number;
}
export interface CqSuggestion {
  question: string;
  /** `model`: Bedrock mapped the question; `rules`: the keyword fallback did. */
  source: "model" | "rules";
  /** The guardrail refused the question: the model was not called and the rules answered. */
  guardrail_blocked?: boolean;
  classes: { label: string; ko: string; group: string; entry: boolean; reason: string }[];
  relations: { src: string; rel: string; dst: string }[];
  entry_class: string | null;
  gaps: string[];
  cypher: string;
  params: Record<string, Scalar>;
  check: CypherCheck;
}

const cqPath = (id: string, tail = "") => `/cq/${encodeURIComponent(id)}${tail}`;

export const cqApi = {
  list: () => requestJson<CqList>("GET", "/cq"),
  create: (body: CqInput) => requestJson<CqDoc>("POST", "/cq", body),
  update: (id: string, body: CqInput & { version: number }) =>
    requestJson<CqDoc>("PUT", cqPath(id), body),
  remove: (id: string) => requestJson<{ deleted: boolean }>("DELETE", cqPath(id)),
  setStatus: (id: string, to: CqStatus, note = "") =>
    requestJson<CqDoc>("POST", cqPath(id, "/status"), { to, note }),
  comment: (id: string, text: string) =>
    requestJson<CqDoc>("POST", cqPath(id, "/comments"), { text }),
  run: (id: string) => requestJson<CqDoc>("POST", cqPath(id, "/run")),
  runAll: () => requestJson<CqRunAll>("POST", "/cq/run-all"),
  coverage: () => requestJson<CqCoverage>("GET", "/cq/coverage"),
  suggest: (question: string, persona?: string | null) =>
    requestJson<CqSuggestion>("POST", "/cq/suggest", persona ? { question, persona } : { question }),
};

export type RuleKind = "range" | "cardinality" | "custom";
export type RuleStatus = "pass" | "fail" | "warn" | "skipped" | "error";
export interface RuleDoc {
  id: string;
  kind: RuleKind;
  title: string;
  severity: "violation" | "warning";
  labels: string[];
  rels: string[];
  /** The form that is executed. */
  cypher: string;
  /** For an RDF / virtual graph endpoint; null for a hand-written rule. */
  sparql: string | null;
  shacl: string | null;
}
export interface RuleResult {
  rule_id: string;
  status: RuleStatus;
  violations: number;
  /** More violations exist than the cap returned. */
  more?: boolean;
  sample?: Record<string, unknown>[];
  latency_ms?: number;
  detail?: string;
}
export interface RuleRun {
  graph: "neptune" | "synthetic";
  /** Evaluated on the generated dataset because the graph was not reachable. */
  _synthetic?: boolean;
  ran_at?: number;
  total: number;
  pass?: number;
  fail?: number;
  warn?: number;
  skipped?: number;
  error?: number;
  results: RuleResult[];
}
export interface RuleList { rules: RuleDoc[]; count: number; last_run: RuleRun | null }

export const rulesApi = {
  list: () => requestJson<RuleList>("GET", "/rules"),
  run: () => requestJson<RuleRun>("POST", "/rules/run"),
};

export type StreamEvent = { type: string; [k: string]: unknown };

/** Generic SSE streamer shared by /chat and /eight-d.
 *
 *  Contract: every stream ends with exactly one `stop` event — the server's
 *  own, or a synthetic one on the paths where the server never sent it:
 *  non-2xx → `error` + `stop(error:<status>)`, network failure →
 *  `stop(fetch_error:…)`, caller cancel → `stop(aborted)`, body closed
 *  early → `stop(stream_end)`. Consumers leave their streaming state on it. */
function sseStream(
  path: string,
  body: unknown,
  deliver: (e: StreamEvent) => void,
): () => void {
  const ctrl = new AbortController();
  // The first `stop` wins; later ones (a synthetic stop after the server's,
  // a cancel after the stream already ended) are dropped.
  let stopped = false;
  const onEvent = (e: StreamEvent) => {
    if (e.type === "stop") {
      if (stopped) return;
      stopped = true;
    }
    deliver(e);
  };
  fetch(apiUrl(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: ctrl.signal,
    credentials: "include",
  }).then(async (r) => {
    if (!r.ok) {
      // Surface the failure so the panel doesn't appear silent.
      const detail = await r.text().catch(() => "");
      const why = r.status === 401
        ? SESSION_EXPIRED_MSG
        : `(${r.status}) ${detail.slice(0, 200) || r.statusText}`;
      onEvent({ type: "error", message: why, status: r.status });
      onEvent({ type: "stop", reason: `error:${r.status}` });
      if (r.status === 401) redirectToLogin();
      return;
    }
    const reader = r.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    // SSE event separator is two newlines. sse-starlette emits CRLF (`\r\n\r\n`),
    // some servers emit LF (`\n\n`). Split on both.
    const eventSep = /\r?\n\r?\n/;
    const lineSep = /\r?\n/;
    const dispatch = (ev: string) => {
      const dataLine = ev.split(lineSep).find((l) => l.startsWith("data:"));
      if (!dataLine) return;
      const payload = dataLine.slice(5).trimStart();
      if (!payload) return;
      try { onEvent(JSON.parse(payload)); } catch { /* skip malformed */ }
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const events = buf.split(eventSep);
      buf = events.pop() ?? "";
      for (const ev of events) dispatch(ev);
    }
    // Flush trailing buffer (last event may have no terminating blank line)
    if (buf.trim()) dispatch(buf);
    // The body closed without a `stop` (origin timeout, dropped connection):
    // end the stream anyway and let the consumer flag the answer as cut off.
    onEvent({ type: "stop", reason: "stream_end" });
  }).catch((err) => {
    if (ctrl.signal.aborted || err?.name === "AbortError") {
      // Caller cancelled — still terminate the event sequence so any
      // consumer keyed on `stop` leaves its streaming state.
      onEvent({ type: "stop", reason: "aborted" });
    } else {
      onEvent({ type: "stop", reason: `fetch_error:${String(err)}` });
    }
  });
  return () => ctrl.abort();
}

/** Stream the 8D pipeline — emits phase / phase_done / result / stop events. */
export function eightDStream(
  incident_id: string,
  onEvent: (e: StreamEvent) => void,
): () => void {
  return sseStream("/eight-d", { incident_id }, onEvent);
}

/** Stream one chat turn. `history` = the earlier completed turns, oldest first
 *  (`historyFrom()` in lib/chat-history.ts) — the API keeps no conversation state. */
export function chatStream(
  msg: string, session_id: string, persona = "engineer",
  onEvent: (e: StreamEvent) => void,
  history: ChatTurn[] = [],
): () => void {
  return sseStream("/chat", { msg, session_id, persona, history }, onEvent);
}
