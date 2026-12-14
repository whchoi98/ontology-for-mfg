"use client";

// Metric store — named, parameterised, read-only Cypher definitions. Nothing is
// computed ahead of time: a definition is stored, and the page or the chat agent
// (`metric_search` → `metric_run`) runs it against the graph when asked.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Play, Plus, Trash2 } from "lucide-react";
import {
  metricsApi,
  type CypherCheck, type MetricDoc, type MetricInput, type MetricParam, type MetricParamType,
  type MetricRun, type MetricValidation, type Scalar, type StoreBackend,
} from "@/lib/api-client";
import { cypherParams, failureOf, fmtCell, splitList, type Failure } from "@/lib/definitions";
import {
  METRIC_CYPHER_MAX, METRIC_DESCRIPTION_MAX, METRIC_NAME_MAX, METRIC_UNIT_MAX,
} from "@/lib/input-limits";
import { useLatestRequest } from "@/lib/use-latest-request";
import { PageHeader } from "@/components/PageHeader";
import { StoreNotice } from "@/components/StoreNotice";
import { OntologyCheck, ProblemList } from "@/components/OntologyCheck";

const NEW = "__new__";
const MAX_PARAMS = 8;
const MAX_KEYWORDS = 12;
const TYPE_LABEL: Record<MetricParamType, string> = { string: "문자", integer: "정수", number: "숫자" };

interface ParamRow {
  name: string;
  type: MetricParamType;
  required: boolean;
  def: string;
  example: string;
  description: string;
}
interface Draft {
  id: string;
  name: string;
  description: string;
  unit: string;
  keywords: string;
  cypher: string;
  params: ParamRow[];
}

const EMPTY: Draft = { id: "", name: "", description: "", unit: "", keywords: "", cypher: "", params: [] };

const text = (v: Scalar | null | undefined) => (v === null || v === undefined ? "" : String(v));

function draftOf(doc: MetricDoc): Draft {
  return {
    id: doc.id,
    name: doc.name,
    description: doc.description ?? "",
    unit: doc.unit ?? "",
    keywords: (doc.keywords ?? []).join(", "),
    cypher: doc.cypher,
    params: (doc.params ?? []).map((p) => ({
      name: p.name,
      type: p.type,
      required: p.required,
      def: text(p.default),
      example: text(p.example),
      description: p.description ?? "",
    })),
  };
}

/** A typed value for the API: a number where the parameter is numeric and the
 *  text is one, otherwise the text (the API reports what does not fit). */
function typed(value: string, type: MetricParamType): Scalar | null {
  const v = value.trim();
  if (!v) return null;
  if (type !== "string" && Number.isFinite(Number(v))) return Number(v);
  return v;
}

function inputOf(d: Draft): MetricInput {
  return {
    name: d.name.trim(),
    description: d.description.trim(),
    unit: d.unit.trim(),
    cypher: d.cypher,
    keywords: splitList(d.keywords, MAX_KEYWORDS),
    params: d.params.map<MetricParam>((p) => ({
      name: p.name.trim(),
      type: p.type,
      required: p.required,
      default: typed(p.def, p.type),
      example: typed(p.example, p.type),
      description: p.description.trim(),
    })),
  };
}

function RunResult({ run }: { run: MetricRun }) {
  if (run.status === "graph_unavailable") {
    return (
      <div role="status" data-status="graph_unavailable" className="notice notice-warn">
        그래프에 연결할 수 없어 값을 계산하지 못했습니다. 결과가 0인 것이 아니라 계산하지 않은 것입니다.
      </div>
    );
  }
  if (run.status === "query_error") {
    return (
      <div role="alert" data-status="query_error" className="notice notice-bad">
        그래프가 질의를 거부했습니다{run.error ? `: ${run.error}` : ""}
      </div>
    );
  }
  const columns = run.columns ?? [];
  const rows = run.rows ?? [];
  return (
    <div data-status="ok" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 font-mono text-2xs text-ink-500">
        <span>{run.row_count ?? rows.length}행</span>
        {run.unit && <span>· 단위 {run.unit}</span>}
        {typeof run.latency_ms === "number" && <span>· {run.latency_ms} ms</span>}
        {typeof run.version === "number" && <span>· 정의 v{run.version}</span>}
        {run.truncated && <span className="badge badge-warn">상한에서 잘림</span>}
      </div>
      {rows.length === 0 ? (
        <p className="notice">조건에 맞는 행이 없습니다 (0행)</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-ink-700">
          <table className="w-full text-sm">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c} className="h-9 px-4 text-left font-mono text-xs font-medium text-ink-500">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className="h-9 border-t border-ink-700">
                  {columns.map((c) => (
                    <td key={c} className="px-4 font-mono text-xs text-ink-100">{fmtCell(row[c])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function MetricsPage() {
  const [metrics, setMetrics] = useState<MetricDoc[] | null>(null);
  const [store, setStore] = useState<StoreBackend | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [validation, setValidation] = useState<MetricValidation | null>(null);
  const [busy, setBusy] = useState<"save" | "validate" | "delete" | "run" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [runValues, setRunValues] = useState<Record<string, string>>({});
  const [run, setRun] = useState<MetricRun | null>(null);
  const [runFailure, setRunFailure] = useState<Failure | null>(null);
  const beginLoad = useLatestRequest();
  const beginAction = useLatestRequest();

  const current = useMemo(
    () => (selected && selected !== NEW ? metrics?.find((m) => m.id === selected) ?? null : null),
    [metrics, selected],
  );
  const isNew = selected === NEW;
  const dirty = isNew || (current !== null && JSON.stringify(inputOf(draft)) !== JSON.stringify(inputOf(draftOf(current))));

  /** Show a definition in the editor and reset everything that belonged to the previous one. */
  const open = useCallback((doc: MetricDoc | null) => {
    setSelected(doc ? doc.id : NEW);
    setDraft(doc ? draftOf(doc) : EMPTY);
    setFailure(null);
    setValidation(null);
    setConfirmDelete(false);
    setRun(null);
    setRunFailure(null);
    setRunValues(
      Object.fromEntries((doc?.params ?? []).map((p) => [p.name, text(p.example ?? p.default)])),
    );
  }, []);

  // Load on mount and again on a reload (`attempt`); the open definition stays open if it still exists.
  const [attempt, setAttempt] = useState(0);
  const keep = useRef<string | null>(null);
  useEffect(() => {
    const isCurrent = beginLoad();
    metricsApi.list().then(
      (body) => {
        if (!isCurrent()) return;
        setLoadError(null);
        setMetrics(body.metrics);
        setStore(body.store);
        open(body.metrics.find((m) => m.id === keep.current) ?? body.metrics[0] ?? null);
      },
      (e) => {
        if (!isCurrent()) return;
        setLoadError(`지표 목록을 불러오지 못했습니다: ${failureOf(e).message}`);
      },
    );
  }, [attempt, beginLoad, open]);

  function reload() {
    keep.current = selected;
    setAttempt((n) => n + 1);
  }

  function patch(change: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...change }));
    setValidation(null);
  }
  function patchParam(index: number, change: Partial<ParamRow>) {
    patch({ params: draft.params.map((p, i) => (i === index ? { ...p, ...change } : p)) });
  }

  /** One row per `$name` the query uses: rows it no longer uses go, new names are added. */
  function syncParams() {
    const names = cypherParams(draft.cypher).slice(0, MAX_PARAMS);
    patch({
      params: names.map((name) => draft.params.find((p) => p.name === name)
        ?? { name, type: "string", required: true, def: "", example: "", description: "" }),
    });
  }

  async function validate() {
    const isCurrent = beginAction();
    setBusy("validate");
    setFailure(null);
    try {
      const result = await metricsApi.validate(inputOf(draft));
      if (!isCurrent()) return;
      setValidation(result);
    } catch (e) {
      if (!isCurrent()) return;
      setFailure(failureOf(e));
    } finally {
      if (isCurrent()) setBusy(null);
    }
  }

  async function save() {
    const isCurrent = beginAction();
    setBusy("save");
    setFailure(null);
    setValidation(null);
    try {
      const saved = isNew
        ? await metricsApi.create({ ...inputOf(draft), id: draft.id.trim() })
        : await metricsApi.update(current!.id, { ...inputOf(draft), version: current!.version });
      if (!isCurrent()) return;
      setMetrics((list) => {
        const rest = (list ?? []).filter((m) => m.id !== saved.id);
        return [...rest, saved].sort((a, b) => a.id.localeCompare(b.id));
      });
      open(saved);
    } catch (e) {
      if (!isCurrent()) return;
      setFailure(failureOf(e));
    } finally {
      if (isCurrent()) setBusy(null);
    }
  }

  async function remove() {
    if (!current) return;
    const isCurrent = beginAction();
    setBusy("delete");
    setFailure(null);
    try {
      await metricsApi.remove(current.id);
      if (!isCurrent()) return;
      const rest = (metrics ?? []).filter((m) => m.id !== current.id);
      setMetrics(rest);
      open(rest[0] ?? null);
    } catch (e) {
      if (!isCurrent()) return;
      setFailure(failureOf(e));
      setConfirmDelete(false);
    } finally {
      if (isCurrent()) setBusy(null);
    }
  }

  async function execute(e: React.FormEvent) {
    e.preventDefault();
    if (!current) return;
    const isCurrent = beginAction();
    setBusy("run");
    setRunFailure(null);
    try {
      const params: Record<string, Scalar> = {};
      for (const p of current.params ?? []) {
        const value = typed(runValues[p.name] ?? "", p.type);
        if (value !== null) params[p.name] = value;
      }
      const result = await metricsApi.run(current.id, params);
      if (!isCurrent()) return;
      setRun(result);
    } catch (err) {
      if (!isCurrent()) return;
      setRun(null);
      setRunFailure(failureOf(err));
    } finally {
      if (isCurrent()) setBusy(null);
    }
  }

  const shownCheck: CypherCheck | null = validation?.check ?? (dirty ? null : current?.check ?? null);
  const unusedSync = cypherParams(draft.cypher).join(",") !== draft.params.map((p) => p.name.trim()).join(",");

  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader
        title="지표 저장소"
        meta={metrics === null
          ? "이름, 매개변수, 읽기 전용 Cypher로 이루어진 지표 정의"
          : `지표 정의 ${metrics.length}건 (저장소: ${store === "postgres" ? "Aurora PostgreSQL" : "메모리"})`}
      />
      <div className="flex-1 mx-auto w-full max-w-7xl px-6 py-6 pb-20 space-y-6">
        <p className="max-w-3xl text-sm leading-6 text-ink-400">
          지표는 값이 아니라 정의로 저장합니다. 실행할 때마다 그래프에서 계산하므로 같은 지표는 누가 물어도 같은 식으로
          나옵니다. 채팅 에이전트는 <span className="font-mono text-xs text-ink-100">metric_search</span>로 이 정의를
          찾아 <span className="font-mono text-xs text-ink-100">metric_run</span>으로 실행하고, 맞는 정의가 없을 때만
          그래프를 직접 탐색합니다.
        </p>

        <StoreNotice store={store} />

        {loadError && (
          <div role="alert" className="notice notice-bad flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={reload}>다시 시도</button>
          </div>
        )}
        {metrics === null && !loadError && <p className="text-sm text-ink-500">지표를 불러오는 중</p>}

        {metrics !== null && (
          <div className="grid gap-6 lg:grid-cols-[20rem_minmax(0,1fr)]">
            {/* ── register ── */}
            <aside className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="label">정의 {metrics.length}건</div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => open(null)}>
                  <Plus strokeWidth={1.5} />
                  새 지표
                </button>
              </div>
              <ul className="card p-1 space-y-0.5">
                {metrics.length === 0 && <li className="px-3 py-3 text-xs text-ink-500">저장된 지표가 없습니다</li>}
                {metrics.map((m) => {
                  const active = m.id === selected;
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => open(m)}
                        aria-current={active ? "true" : undefined}
                        className={[
                          "w-full rounded-md px-3 py-2 text-left transition-colors",
                          active ? "bg-ink-800 shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]" : "hover:bg-ink-800/60",
                        ].join(" ")}
                      >
                        <span className={`block truncate text-sm text-ink-100 ${active ? "font-medium" : ""}`}>{m.name}</span>
                        <span className="mt-1 flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate font-mono text-2xs text-ink-500">{m.id}</span>
                          {m.unit && <span className="tag">{m.unit}</span>}
                          <span className="font-mono text-2xs text-ink-500">매개변수 {(m.params ?? []).length}</span>
                          {!m.check?.ok && <span className="badge badge-warn">검사 불일치</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </aside>

            {/* ── definition ── */}
            <div className="@container min-w-0 space-y-6">
              <section className="card p-4 space-y-4" aria-label="지표 정의">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-medium text-ink-100">{isNew ? "새 지표" : current?.name ?? "지표"}</h2>
                  {current && <span className="font-mono text-2xs text-ink-500">{current.id} · v{current.version}</span>}
                  {current?.builtin && <span className="tag">기본 제공</span>}
                  {current?.owner && current.owner !== "system" && <span className="text-xs text-ink-500">{current.owner}</span>}
                  {dirty && !isNew && <span className="badge badge-warn">저장하지 않은 변경</span>}
                </div>

                <div className="grid gap-3 @xl:grid-cols-2">
                  {isNew && (
                    <label className="block @xl:col-span-2">
                      <span className="label">id (소문자, 숫자, 밑줄 3~48자)</span>
                      <input
                        className="field mt-1 font-mono"
                        value={draft.id}
                        maxLength={48}
                        placeholder="예: plant_incidents"
                        onChange={(e) => patch({ id: e.target.value })}
                      />
                    </label>
                  )}
                  <label className="block">
                    <span className="label">이름</span>
                    <input
                      className="field mt-1"
                      value={draft.name}
                      maxLength={METRIC_NAME_MAX}
                      onChange={(e) => patch({ name: e.target.value })}
                    />
                  </label>
                  <label className="block">
                    <span className="label">단위</span>
                    <input
                      className="field mt-1"
                      value={draft.unit}
                      maxLength={METRIC_UNIT_MAX}
                      placeholder="예: 건, USD, 일"
                      onChange={(e) => patch({ unit: e.target.value })}
                    />
                  </label>
                  <label className="block @xl:col-span-2">
                    <span className="label">설명</span>
                    <textarea
                      className="field mt-1"
                      rows={2}
                      value={draft.description}
                      maxLength={METRIC_DESCRIPTION_MAX}
                      onChange={(e) => patch({ description: e.target.value })}
                    />
                  </label>
                  <label className="block @xl:col-span-2">
                    <span className="label">검색어 (쉼표로 구분, 에이전트가 지표를 찾을 때 씀)</span>
                    <input
                      className="field mt-1"
                      value={draft.keywords}
                      placeholder="예: 납기, OTD, 리드타임"
                      onChange={(e) => patch({ keywords: e.target.value })}
                    />
                  </label>
                  <label className="block @xl:col-span-2">
                    <span className="label">Cypher (읽기 전용, 클래스를 하나 이상 지정)</span>
                    <textarea
                      className="field mt-1 font-mono text-xs leading-5"
                      rows={7}
                      spellCheck={false}
                      value={draft.cypher}
                      maxLength={METRIC_CYPHER_MAX}
                      onChange={(e) => patch({ cypher: e.target.value })}
                    />
                  </label>
                </div>

                <div>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="label">매개변수 {draft.params.length}개</div>
                    <div className="flex items-center gap-2">
                      {unusedSync && <span className="text-xs text-warn">Cypher의 $이름과 다릅니다</span>}
                      <button type="button" className="btn btn-ghost btn-sm" onClick={syncParams}>
                        Cypher에서 가져오기
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={draft.params.length >= MAX_PARAMS}
                        onClick={() => patch({
                          params: [...draft.params, { name: "", type: "string", required: true, def: "", example: "", description: "" }],
                        })}
                      >
                        <Plus strokeWidth={1.5} />
                        추가
                      </button>
                    </div>
                  </div>
                  {draft.params.length === 0 ? (
                    <p className="text-xs text-ink-500">매개변수 없이 실행하는 지표입니다</p>
                  ) : (
                    <ul className="space-y-2">
                      {draft.params.map((p, i) => (
                        <li
                          key={i}
                          className="grid grid-cols-2 gap-2 rounded-md border border-ink-700 p-2 @2xl:grid-cols-[10rem_6rem_minmax(0,1fr)_minmax(0,1fr)_auto_auto]"
                        >
                          <input
                            aria-label={`매개변수 ${i + 1} 이름`}
                            className="field font-mono text-xs"
                            placeholder="이름"
                            value={p.name}
                            maxLength={40}
                            onChange={(e) => patchParam(i, { name: e.target.value })}
                          />
                          <select
                            aria-label={`매개변수 ${i + 1} 형식`}
                            className="field"
                            value={p.type}
                            onChange={(e) => patchParam(i, { type: e.target.value as MetricParamType })}
                          >
                            {(Object.keys(TYPE_LABEL) as MetricParamType[]).map((t) => (
                              <option key={t} value={t}>{TYPE_LABEL[t]}</option>
                            ))}
                          </select>
                          <input
                            aria-label={`매개변수 ${i + 1} 기본값`}
                            className="field font-mono text-xs"
                            placeholder="기본값"
                            value={p.def}
                            onChange={(e) => patchParam(i, { def: e.target.value })}
                          />
                          <input
                            aria-label={`매개변수 ${i + 1} 예시`}
                            className="field font-mono text-xs"
                            placeholder="예시"
                            value={p.example}
                            onChange={(e) => patchParam(i, { example: e.target.value })}
                          />
                          <label className="flex h-9 items-center gap-2 text-xs text-ink-400">
                            <input
                              type="checkbox"
                              checked={p.required}
                              onChange={(e) => patchParam(i, { required: e.target.checked })}
                            />
                            필수
                          </label>
                          <button
                            type="button"
                            aria-label={`매개변수 ${i + 1} 삭제`}
                            className="btn btn-ghost btn-sm w-9 justify-self-end px-0"
                            onClick={() => patch({ params: draft.params.filter((_, j) => j !== i) })}
                          >
                            <Trash2 strokeWidth={1.5} />
                          </button>
                          {/* its own line: a description is a sentence, the values above are tokens */}
                          <input
                            aria-label={`매개변수 ${i + 1} 설명`}
                            className="field col-span-2 @2xl:col-span-6"
                            placeholder="설명"
                            value={p.description}
                            maxLength={200}
                            onChange={(e) => patchParam(i, { description: e.target.value })}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {failure && <ProblemList title={failure.message} problems={failure.problems} />}
                {failure?.conflict && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={reload}>
                    다시 불러오기
                  </button>
                )}
                {validation && !validation.ok && (
                  <ProblemList title="이 정의는 저장되지 않습니다" problems={validation.problems} />
                )}
                {validation?.ok && <p role="status" className="notice">검사를 통과했습니다. 아직 저장하지 않았습니다</p>}
                {shownCheck && <OntologyCheck check={shownCheck} />}

                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={validate}>
                    {busy === "validate" ? "검사 중" : "검사"}
                  </button>
                  <button type="button" className="btn btn-primary" disabled={busy !== null || !dirty} onClick={save}>
                    {busy === "save" ? "저장 중" : "저장"}
                  </button>
                  <div className="flex-1" />
                  {/* A seeded metric is written once and shared: the API refuses to delete it. */}
                  {current?.builtin && (
                    <span className="text-xs text-ink-500">기본 제공 지표는 삭제할 수 없습니다</span>
                  )}
                  {current && !current.builtin && !confirmDelete && (
                    <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setConfirmDelete(true)}>
                      <Trash2 strokeWidth={1.5} />
                      삭제
                    </button>
                  )}
                  {current && !current.builtin && confirmDelete && (
                    <>
                      <span className="text-xs text-ink-400">이 정의를 삭제합니다. 되돌릴 수 없습니다</span>
                      <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={remove}>
                        {busy === "delete" ? "삭제 중" : "삭제 확인"}
                      </button>
                      <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>취소</button>
                    </>
                  )}
                </div>
              </section>

              {/* ── run ── */}
              {current && (
                <section className="card p-4 space-y-4" aria-label="지표 실행">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-medium text-ink-100">실행</h2>
                    <span className="text-xs text-ink-500">
                      저장된 정의 v{current.version}을 그래프에 읽기 전용으로 실행합니다{dirty ? " (편집 중인 내용은 반영되지 않음)" : ""}
                    </span>
                  </div>
                  <form onSubmit={execute} className="flex flex-wrap items-end gap-3">
                    {(current.params ?? []).map((p) => (
                      <label key={p.name} className="block w-64">
                        <span className="label">
                          <span className="font-mono">${p.name}</span>
                          {p.description ? ` · ${p.description}` : ""}
                          {p.required ? "" : " (선택)"}
                        </span>
                        <input
                          className="field mt-1 font-mono text-xs"
                          value={runValues[p.name] ?? ""}
                          maxLength={200}
                          onChange={(e) => setRunValues((v) => ({ ...v, [p.name]: e.target.value }))}
                        />
                      </label>
                    ))}
                    <button type="submit" className="btn btn-primary" disabled={busy !== null}>
                      <Play strokeWidth={1.5} />
                      {busy === "run" ? "실행 중" : "실행"}
                    </button>
                  </form>
                  {runFailure && <ProblemList title={runFailure.message} problems={runFailure.problems} />}
                  {run && <RunResult run={run} />}
                </section>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
