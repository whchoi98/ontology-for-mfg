"use client";

import { use, useEffect, useState } from "react";
import { RefreshCcw, CheckCircle2, XCircle, AlertCircle } from "lucide-react";

import {
  opsResources, opsIngest, opsGuardrail, opsMemory, opsEval, opsTrace,
  type InfraStatus, type ClusterStatus, type ProbeError,
  type IngestStatus, type GuardrailResponse, type MemorySnapshot,
  type EvalResponse, type TraceResponse,
} from "@/lib/api-client";
import { PageHeader } from "@/components/PageHeader";
import { KpiStrip } from "@/components/KpiStrip";

// `ko` is the page title, `desc` the quiet line after it in the header.
const META: Record<string, { ko: string; desc: string }> = {
  resources: { ko: "인프라 자원 상태",    desc: "ECS, Neptune, Aurora, OpenSearch Serverless, CloudFront, Cognito의 현재 상태와 Bedrock 모델 설정" },
  ingest:    { ko: "데이터 적재",         desc: "Neptune 노드/엣지 + OpenSearch 인덱스 카운트" },
  guardrail: { ko: "가드레일",            desc: "Bedrock Guardrail 4 토픽 (IP·경쟁사·규제·유해화학) + intervention 로그" },
  memory:    { ko: "메모리 히스토리",     desc: "세션 메모리 (DynamoDB) · memory_save 도구가 저장한 세션별 사실" },
  eval:      { ko: "평가 결과",           desc: "mfg-domain 검색 쿼리의 통과율과 평균 지연 시간" },
  trace:     { ko: "도구 호출 트레이스",  desc: "대화형 에이전트 도구 호출 timeline · 최근 200개 (per-instance ring)" },
};

// Route params arrive as a Promise (Next 15+); unwrap with React `use()`.
export default function OpsPage({ params }: { params: Promise<{ area: string }> }) {
  const { area } = use(params);
  const meta = META[area] ?? { ko: area, desc: "" };
  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader title={meta.ko} meta={meta.desc} />
      <div className="flex-1 mx-auto w-full max-w-6xl px-6 pt-6 pb-20">
        {area === "resources" && <ResourcesView />}
        {area === "ingest" && <IngestView />}
        {area === "guardrail" && <GuardrailView />}
        {area === "memory" && <MemoryView />}
        {area === "eval" && <EvalView />}
        {area === "trace" && <TraceView />}
        {!META[area] && (
          <p className="text-sm text-ink-400">알 수 없는 ops 영역: {area}</p>
        )}
      </div>
    </div>
  );
}

// ─── Resources ─────────────────────────────────────────────────────────────
// A group the API could not read carries the reason; it is shown as that state.
const REASON: Record<ProbeError, { short: string; detail: string }> = {
  access_denied:  { short: "권한 없음",    detail: "권한 없음: API 태스크 역할에 이 자원을 조회할 권한이 없습니다." },
  not_configured: { short: "설정 없음",    detail: "설정 없음: API에 이 자원의 위치가 설정되지 않아 조회하지 않았습니다." },
  not_found:      { short: "찾을 수 없음", detail: "찾을 수 없음: 이 이름의 자원이 없습니다." },
  unreachable:    { short: "응답 없음",    detail: "응답 없음: 제한 시간 안에 AWS API가 응답하지 않았습니다." },
  error:          { short: "조회 실패",    detail: "조회 실패: API 로그에서 원인을 확인하세요." },
};

type Tone = "ok" | "warn" | "bad";
const BADGE: Record<Tone, string> = { ok: "badge badge-ok", warn: "badge badge-warn", bad: "badge badge-bad" };
/** The tone of an AWS state name: the steady state is ok, a failed one bad, anything
 *  in between (creating, modifying, a rollout in progress) is a warning. */
function toneOf(state: string, steady: string[]): Tone {
  if (steady.includes(state)) return "ok";
  return /fail|inaccessible|incompatible|inactive/i.test(state) ? "bad" : "warn";
}
function StateBadge({ state, steady }: { state?: string | null; steady: string[] }) {
  if (!state) return <span className="text-ink-500">—</span>;
  return <span className={BADGE[toneOf(state, steady)]}>{state}</span>;
}

const TH = "h-9 px-4 text-left text-xs text-ink-500 font-normal whitespace-nowrap";
const TH_NUM = "h-9 px-4 text-right text-xs text-ink-500 font-normal whitespace-nowrap";

function ResourcesView() {
  const [data, setData] = useState<InfraStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true); setError(null);
    try { setData(await opsResources()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  if (loading && !data) return <p className="text-sm text-ink-400">로딩 중…</p>;
  if (!data) {
    return (
      <div className="space-y-3">
        <RefreshButton onClick={load} loading={loading} />
        {error && <ErrorBox msg={error} />}
      </div>
    );
  }
  const { compute, graph, documents, search, edge, auth, ai } = data;
  const running = compute.services.reduce((n, s) => n + countOf(s.running), 0);
  const desired = compute.services.reduce((n, s) => n + countOf(s.desired), 0);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3 flex-wrap">
        <RefreshButton onClick={load} loading={loading} />
        <span className="font-mono text-2xs text-ink-500">확인 시각 {fmtLocal(data.checked_at)}</span>
        <span className="text-xs text-ink-500">
          API가 조회 결과를 {data.cache_ttl_s}초 동안 보관하므로 그 안의 새로고침은 같은 시각을 표시합니다
        </span>
      </div>
      {error && <ErrorBox msg={error} />}

      <KpiStrip
        kpis={[
          compute.error
            ? { label: "ECS 실행 태스크", value: "—", delta: REASON[compute.error].short }
            : { label: "ECS 실행 태스크", value: `${running} / ${desired}`, delta: `서비스 ${compute.services.length}개` },
          capacityKpi("Neptune 용량", graph),
          capacityKpi("Aurora 용량", documents),
          search.doc_count_error
            ? { label: "검색 인덱스 문서", value: "—", delta: REASON[search.doc_count_error].short }
            : { label: "검색 인덱스 문서", value: fmtCount(search.doc_count), delta: search.index ?? undefined },
        ]}
      />

      <Section title={`ECS Fargate 서비스${compute.cluster ? ` (${compute.cluster})` : ""}`}>
        {compute.error ? (
          <ReasonNotice reason={compute.error} />
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>서비스</th>
                  <th className={TH}>상태</th>
                  <th className={TH_NUM}>실행 / 목표</th>
                  <th className={TH_NUM}>대기</th>
                  <th className={TH}>배포</th>
                  <th className={TH}>태스크 정의</th>
                  <th className={TH}>배포 시각</th>
                </tr>
              </thead>
              <tbody>
                {compute.services.map((s) => (
                  <tr key={s.name} className="h-9 border-t border-ink-700">
                    <td className="px-4 font-mono text-xs text-ink-100 whitespace-nowrap">{s.name}</td>
                    <td className="px-4"><StateBadge state={s.status} steady={["ACTIVE"]} /></td>
                    <td
                      className={`px-4 text-right font-mono text-xs ${
                        s.running != null && s.desired != null && s.running < s.desired ? "text-warn" : "text-ink-100"
                      }`}
                    >
                      {fmtCount(s.running)} / {fmtCount(s.desired)}
                    </td>
                    <td className="px-4 text-right font-mono text-xs text-ink-400">{fmtCount(s.pending)}</td>
                    <td className="px-4"><StateBadge state={s.rollout_state} steady={["COMPLETED"]} /></td>
                    <td className="px-4 font-mono text-xs text-ink-400 whitespace-nowrap">{s.task_definition ?? "—"}</td>
                    <td className="px-4 font-mono text-xs text-ink-400 whitespace-nowrap">{fmtLocal(s.deployed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="데이터 저장소">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <ClusterCard title="Neptune" sub="지식 그래프" c={graph} />
          <ClusterCard title="Aurora PostgreSQL" sub="문서 저장소" c={documents} />
          <ResourceCard
            title="OpenSearch Serverless"
            sub="검색 인덱스"
            badge={search.status && <StateBadge state={search.status} steady={["ACTIVE"]} />}
            reason={search.error}
            rows={[
              ["컬렉션", search.collection],
              ["유형", search.type],
              ["대기 복제본", onOff(search.standby_replicas, "ENABLED", "DISABLED")],
              ["인덱스", search.index],
              [
                "문서 수",
                search.doc_count_error
                  ? `— (${REASON[search.doc_count_error].short})`
                  : search.doc_count == null ? null : fmtCount(search.doc_count),
              ],
            ]}
          />
        </div>
      </Section>

      <Section title="엣지, 인증, AI">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <ResourceCard
            title="CloudFront"
            sub="배포"
            badge={edge.status && <StateBadge state={edge.status} steady={["Deployed"]} />}
            reason={edge.error}
            rows={[
              ["도메인", edge.aliases.length ? edge.aliases.join(", ") : null],
              ["배포 도메인", edge.domain_name],
              ["사용 여부", yesNo(edge.enabled)],
              ["요금 등급", edge.price_class],
              ["HTTP 버전", edge.http_version],
            ]}
          />
          <ResourceCard
            title="Cognito"
            sub="사용자 풀"
            reason={auth.error}
            rows={[
              ["풀 이름", auth.pool_name],
              ["풀 ID", auth.pool_id],
              ["사용자 수 (추정)", auth.estimated_users == null ? null : fmtCount(auth.estimated_users)],
              ["MFA", auth.mfa],
            ]}
          />
          <ResourceCard
            title="Bedrock"
            sub="모델 설정"
            badge={<span className="tag">설정 값</span>}
            note="API에 설정된 값입니다. 모델을 호출해 확인한 상태가 아닙니다."
            rows={[
              ["대화 모델", ai.chat_model],
              ["추론 강도", ai.chat_effort],
              ["보조 모델", ai.haiku_model],
              ["임베딩 모델", ai.embed_model],
              ["리랭커", ai.rerank_model || "사용 안 함"],
              ["가드레일", ai.guardrail_id ? `${ai.guardrail_id} (${ai.guardrail_version ?? "—"})` : null],
              ["지식 기반", ai.kb_id || "설정 없음"],
            ]}
          />
        </div>
      </Section>
    </div>
  );
}

function capacityKpi(label: string, c: ClusterStatus): { label: string; value: string; delta?: string } {
  const reason = c.error ?? c.current_capacity_error;
  if (reason) return { label, value: "—", delta: REASON[reason].short };
  return { label, value: fmtCapacity(c.current_capacity, c.capacity_unit), delta: `범위 ${capacityRange(c) ?? "—"}` };
}
function ClusterCard({ title, sub, c }: { title: string; sub: string; c: ClusterStatus }) {
  return (
    <ResourceCard
      title={title}
      sub={sub}
      badge={c.status && <StateBadge state={c.status} steady={["available"]} />}
      reason={c.error}
      rows={[
        ["식별자", c.identifier],
        ["엔진", c.engine ? `${c.engine} ${c.engine_version ?? ""}`.trim() : null],
        [
          "현재 용량",
          c.current_capacity_error
            ? `— (${REASON[c.current_capacity_error].short})`
            : c.current_capacity == null ? null : fmtCapacity(c.current_capacity, c.capacity_unit),
        ],
        ["용량 범위", capacityRange(c)],
        ["IAM 인증", yesNo(c.iam_auth)],
        ["저장 암호화", yesNo(c.encrypted)],
      ]}
    />
  );
}
/** One resource: name and state on the first line, then what the API read. A row the
 *  API has no value for is a dash; a group that was not read lists only what is known
 *  about it (its name), under the reason. */
function ResourceCard({ title, sub, badge, reason, note, rows }: {
  title: string;
  sub: string;
  badge?: React.ReactNode;
  reason?: ProbeError | null;
  note?: string;
  rows: [string, string | null | undefined][];
}) {
  return (
    <section aria-label={title} className="card p-4 min-w-0">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-ink-100">{title}</h3>
        <span className="text-xs text-ink-500">{sub}</span>
        {badge && <span className="ml-auto shrink-0">{badge}</span>}
      </div>
      {reason && <div className="mt-3"><ReasonNotice reason={reason} /></div>}
      <dl className="mt-3 space-y-1 text-xs">
        {(reason ? rows.filter(([, v]) => v) : rows).map(([k, v]) => (
          <div key={k} className="flex items-baseline justify-between gap-4">
            <dt className="shrink-0 text-ink-500">{k}</dt>
            <dd className="min-w-0 text-right font-mono text-ink-100 break-all">{v || "—"}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="mt-3 text-xs leading-5 text-ink-500">{note}</p>}
    </section>
  );
}
function ReasonNotice({ reason }: { reason: ProbeError }) {
  return <div role="status" className="notice notice-warn">{REASON[reason].detail}</div>;
}
function yesNo(v: boolean | null | undefined): string | null {
  return v == null ? null : v ? "사용" : "사용 안 함";
}
function onOff(v: string | null | undefined, on: string, off: string): string | null {
  return v === on ? "사용" : v === off ? "사용 안 함" : v ?? null;
}
function fmtCapacity(v: number | null | undefined, unit: string): string {
  return typeof v === "number" && Number.isFinite(v) ? `${Number(v.toFixed(2))} ${unit}` : "—";
}
function capacityRange(c: ClusterStatus): string | null {
  if (c.min_capacity == null || c.max_capacity == null) return null;
  return `${c.min_capacity} ~ ${c.max_capacity} ${c.capacity_unit}`;
}
/** An ISO time from the API (UTC) in the viewer's time zone: `YYYY-MM-DD HH:MM:SS`. */
function fmtLocal(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// ─── Ingest ────────────────────────────────────────────────────────────────
function IngestView() {
  const [data, setData] = useState<IngestStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true); setError(null);
    try { setData(await opsIngest()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  if (loading && !data) return <p className="text-sm text-ink-400">로딩 중…</p>;
  if (!data) {
    // First load failed — keep the retry reachable instead of a dead-end error.
    return (
      <div className="space-y-3">
        <RefreshButton onClick={load} loading={loading} />
        {error && <ErrorBox msg={error} />}
      </div>
    );
  }
  const counts = Object.entries(data.neptune ?? {});
  const byCountDesc = (a: [string, unknown], b: [string, unknown]) => countOf(b[1]) - countOf(a[1]);
  const labels = counts.filter(([k]) => !k.startsWith(":")).sort(byCountDesc);
  const edges = counts.filter(([k]) => k.startsWith(":")).sort(byCountDesc);
  return (
    <div className="space-y-6">
      <RefreshButton onClick={load} loading={loading} />
      {error && <ErrorBox msg={error} />}
      {data.synthetic && (
        <div role="status" className="notice notice-warn">
          Neptune 또는 OpenSearch에 연결하지 못해 샘플 수치를 표시합니다. 실제 적재 건수가 아닙니다.
        </div>
      )}
      <Section title="OpenSearch Serverless">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="총 도큐먼트" value={fmtCount(data.opensearch_docs)} />
          <Stat label="인덱스" value={data.opensearch_index ?? "—"} mono />
        </div>
      </Section>
      <Section title={`Neptune 노드 (${labels.length} labels)`}>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {labels.map(([k, v]) => <Stat key={k} label={k} value={fmtCount(v)} />)}
        </div>
      </Section>
      <Section title={`Neptune 엣지 (${edges.length} relationships)`}>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
          {edges.map(([k, v]) => <Stat key={k} label={k.slice(1)} value={fmtCount(v)} />)}
        </div>
      </Section>
    </div>
  );
}

// ─── Guardrail ─────────────────────────────────────────────────────────────
function GuardrailView() {
  const [data, setData] = useState<GuardrailResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [minutes, setMinutes] = useState(60);
  async function load() {
    setLoading(true); setError(null);
    try { setData(await opsGuardrail(minutes, 50)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, [minutes]);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 flex-wrap">
        <RefreshButton onClick={load} loading={loading} />
        <select
          value={minutes}
          onChange={(e) => setMinutes(Number(e.target.value))}
          aria-label="조회 기간"
          className="field w-auto"
        >
          {[15, 60, 360, 1440].map((m) => <option key={m} value={m}>지난 {m}분</option>)}
        </select>
        {data && (
          <span className="ml-2 flex items-center gap-2 text-xs text-ink-500">
            guardrail_id
            <span className="part-tag">{data.bedrock_guardrail_id}</span>
          </span>
        )}
      </div>

      {error && <ErrorBox msg={error} />}

      {data && data.topics && data.topics.length > 0 && (
        <Section title={`활성 토픽 (${data.topics.length}개)`}>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {data.topics.map((t) => (
              <li key={t.name} className="card p-4">
                <div className="flex items-center gap-2 mb-1">
                  <span className="text-sm font-medium text-ink-100">{t.ko}</span>
                  <span className="tag">{t.name}</span>
                </div>
                <p className="text-xs leading-5 text-ink-400">{t.definition}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {data && (
        <Section title={`최근 이벤트 (${data.events.length}건, 지난 ${minutes}분)`}>
          {data.events.length === 0 ? (
            <p className="text-sm text-ink-400">
              매칭된 가드레일 이벤트가 없습니다 (정상 동작 중).
            </p>
          ) : (
            <ul className="card divide-y divide-ink-700">
              {data.events.map((e, i) => (
                <li key={i} className="flex items-start gap-3 px-4 py-2 font-mono text-xs">
                  <span className="shrink-0 text-ink-500">
                    {new Date(e.timestamp).toISOString().slice(11, 19)}
                  </span>
                  <span className="min-w-0 text-ink-100 whitespace-pre-wrap break-all">{e.message}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}

// ─── Memory ────────────────────────────────────────────────────────────────
function MemoryView() {
  const [sid, setSid] = useState("");
  const [data, setData] = useState<MemorySnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true); setError(null);
    try { setData(await opsMemory(sid.trim() || undefined, 30)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <input
          value={sid}
          onChange={(e) => setSid(e.target.value)}
          placeholder="session_id (예: mfg_engineer_abc123…)"
          aria-label="세션 ID"
          className="field flex-1 font-mono"
        />
        <button onClick={load} disabled={loading} className="btn btn-primary">
          {loading ? "로딩…" : "조회"}
        </button>
      </div>
      {error && <ErrorBox msg={error} />}
      {data && (
        <Section
          title={`Memory: ${data.memory_id}${data.session_id ? ` · ${data.session_id}` : ""}`}
        >
          {!data.session_id && (
            <p className="text-sm text-ink-400">
              session_id를 입력하면 short-term 이벤트(role/text/actor)가 시간 순으로 표시됩니다.
            </p>
          )}
          {data.session_id && data.events.length === 0 && (
            <p className="text-sm text-ink-400">이 세션에 아직 이벤트가 없습니다.</p>
          )}
          <ul className="space-y-2">
            {data.events.map((e, i) => (
              <li key={i} className="card p-4">
                <div className="flex items-center gap-2 font-mono text-2xs text-ink-500 mb-1">
                  <span>{e.role ?? "(role?)"}</span>
                  <span>·</span>
                  <span>{e.actor_id ?? "(actor?)"}</span>
                  <span>·</span>
                  <span>{e.event_timestamp ?? "(ts?)"}</span>
                </div>
                <p className="text-sm text-ink-100 whitespace-pre-wrap">
                  {e.text ?? "(no text)"}
                </p>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

// ─── Eval ──────────────────────────────────────────────────────────────────
function EvalView() {
  const [data, setData] = useState<EvalResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function load(run = false) {
    setLoading(true); setError(null);
    try { setData(await opsEval(run)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(false); }, []);
  if (loading && !data) {
    return (
      <p className="text-sm text-ink-400">로딩 중… (라이브 실행은 30s+ 소요)</p>
    );
  }
  if (!data) {
    return (
      <div className="space-y-3">
        <RefreshButton onClick={() => load(false)} loading={loading} />
        {error && <ErrorBox msg={error} />}
      </div>
    );
  }
  const passPct = (data.pass_rate * 100).toFixed(0);
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 flex-wrap">
        <button onClick={() => load(false)} disabled={loading} className="btn btn-secondary">
          <RefreshCcw strokeWidth={1.5} />
          캐시
        </button>
        <button onClick={() => load(true)} disabled={loading} className="btn btn-primary">
          {loading ? "실행 중…" : "라이브 실행 (30 쿼리)"}
        </button>
        <span className="ml-2 font-mono text-2xs text-ink-500">
          cached at {new Date(data.cached_at_unix * 1000).toLocaleTimeString()}
        </span>
      </div>
      {error && <ErrorBox msg={error} />}
      <div className="grid grid-cols-3 gap-3">
        <Stat label="통과율" value={`${passPct}%`} />
        <Stat label="통과한 쿼리" value={`${data.passes} / ${data.total}`} />
        <Stat label="평균 지연 시간" value={`${data.avg_latency_ms}ms`} />
      </div>
      <Section title={`mfg-domain 검색 쿼리 (${data.total}개)`}>
        <ul className="card divide-y divide-ink-700">
          {data.rows.map((r, i) => (
            <li key={i} className="flex items-center gap-3 h-9 px-4 text-xs">
              {r.error ? (
                <AlertCircle className="w-4 h-4 text-warn shrink-0" strokeWidth={1.5} />
              ) : r.passed ? (
                <CheckCircle2 className="w-4 h-4 text-ok shrink-0" strokeWidth={1.5} />
              ) : (
                <XCircle className="w-4 h-4 text-bad shrink-0" strokeWidth={1.5} />
              )}
              <span className="flex-1 min-w-0 text-ink-100 truncate">{r.q}</span>
              <span className="shrink-0 w-14 text-right font-mono text-2xs text-ink-500">hits {r.hit_count}</span>
              <span className="shrink-0 w-16 text-right font-mono text-2xs text-ink-500">{r.latency_ms}ms</span>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}

// ─── Trace ─────────────────────────────────────────────────────────────────
function TraceView() {
  const [data, setData] = useState<TraceResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  async function load() {
    setLoading(true); setError(null);
    try { setData(await opsTrace(100)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  if (loading && !data) return <p className="text-sm text-ink-400">로딩 중…</p>;
  if (!data) {
    return (
      <div className="space-y-3">
        <RefreshButton onClick={load} loading={loading} />
        {error && <ErrorBox msg={error} />}
      </div>
    );
  }
  const filtered = data.events.filter((e) =>
    !filter ||
    e.tool.toLowerCase().includes(filter.toLowerCase()) ||
    e.session_id.includes(filter) ||
    e.actor_id.includes(filter),
  );
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        <RefreshButton onClick={load} loading={loading} />
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="도구명 / 세션 / 액터 필터"
          aria-label="트레이스 필터"
          className="field flex-1 max-w-xs"
        />
        <span className="ml-auto font-mono text-2xs text-ink-500">
          {filtered.length} / {data.total} 이벤트
        </span>
      </div>
      {error && <ErrorBox msg={error} />}
      {data.events.length === 0 && (
        <div className="rounded-lg border border-dashed border-ink-700 p-4 text-sm text-ink-400 text-center">
          트레이스가 없습니다. /chat에서 메시지를 보내면 도구 호출이 여기에 기록됩니다.
        </div>
      )}
      <ul className="space-y-2">
        {filtered.map((e, i) => (
          <li key={i} className="card p-4">
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="font-mono text-xs font-medium text-ink-100">{e.tool}</span>
              <span className="font-mono text-2xs text-ink-500">
                {new Date(e.ts * 1000).toLocaleTimeString()}
              </span>
              <span className="ml-auto max-w-44 truncate font-mono text-2xs text-ink-500">
                session: {e.session_id.slice(-8) || "—"}
              </span>
              <span className="max-w-32 truncate font-mono text-2xs text-ink-500">
                actor: {e.actor_id}
              </span>
            </div>
            <pre className="font-mono text-2xs leading-4 text-ink-400 overflow-x-auto whitespace-pre-wrap break-all">
              {JSON.stringify(e.input, null, 2)}
            </pre>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ─── shared bits ───────────────────────────────────────────────────────────
/** A count as the API sent it — a failed or partial query can leave it null. */
function countOf(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}
function fmtCount(v: unknown): string {
  return typeof v === "number" && Number.isFinite(v) ? v.toLocaleString() : "—";
}
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="label mb-2">{title}</h2>
      {children}
    </section>
  );
}
/** A count tile: mono label over the figure. `mono` is for a value that is a
 *  name (an index), not a number. */
function Stat({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="card p-3">
      <div className="font-mono text-2xs text-ink-500 truncate">{label}</div>
      <div
        className={
          mono
            ? "mt-1 text-lg font-medium text-ink-100 truncate font-mono"
            : "mt-1 text-lg font-medium text-ink-100 truncate"
        }
      >
        {value}
      </div>
    </div>
  );
}
function ErrorBox({ msg }: { msg: string }) {
  return (
    <div role="alert" className="notice notice-bad">
      {msg}
    </div>
  );
}
function RefreshButton({ onClick, loading }: { onClick: () => void; loading: boolean }) {
  return (
    <button onClick={onClick} disabled={loading} className="btn btn-secondary">
      <RefreshCcw strokeWidth={1.5} />
      {loading ? "로딩…" : "새로고침"}
    </button>
  );
}
