"use client";

import { use, useEffect, useState } from "react";
import { RefreshCcw, CheckCircle2, XCircle, AlertCircle } from "lucide-react";

import {
  opsIngest, opsGuardrail, opsMemory, opsEval, opsTrace,
  type IngestStatus, type GuardrailResponse, type MemorySnapshot,
  type EvalResponse, type TraceResponse,
} from "@/lib/api-client";
import { PageHeader } from "@/components/PageHeader";

// `ko` is the page title, `desc` the quiet line after it in the header.
const META: Record<string, { ko: string; desc: string }> = {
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
