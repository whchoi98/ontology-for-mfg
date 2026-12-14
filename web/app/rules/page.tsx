"use client";

// Ontology rules — the checks SHACL would express, declared once in
// `ontology/rules.py` and rendered three ways. The API executes the openCypher
// form; the SPARQL form is what a virtual graph endpoint (Ontop) would run where
// there is no SHACL validator.

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Play } from "lucide-react";
import {
  rulesApi,
  type RuleDoc, type RuleKind, type RuleResult, type RuleRun, type RuleStatus,
} from "@/lib/api-client";
import { failureOf, fmtCell } from "@/lib/definitions";
import { useLatestRequest } from "@/lib/use-latest-request";
import { PageHeader } from "@/components/PageHeader";
import { KpiStrip } from "@/components/KpiStrip";

const KIND_LABEL: Record<RuleKind, string> = {
  range: "범위",
  cardinality: "개수",
  custom: "직접 작성",
};
const KIND_HINT: Record<RuleKind, string> = {
  range: "관계의 양 끝이 선언된 클래스인지",
  cardinality: "한 노드가 가져야 하는 관계의 개수",
  custom: "업무 규칙 (openCypher로만 작성)",
};

const STATUS: Record<RuleStatus, { label: string; badge: string }> = {
  pass: { label: "통과", badge: "badge badge-ok" },
  fail: { label: "위반", badge: "badge badge-bad" },
  warn: { label: "경고", badge: "badge badge-warn" },
  skipped: { label: "건너뜀", badge: "badge" },
  error: { label: "오류", badge: "badge badge-bad" },
};
const STATUS_ORDER: RuleStatus[] = ["fail", "warn", "error", "skipped", "pass"];

type Form = "cypher" | "sparql" | "shacl";
const FORMS: { id: Form; label: string; note: string }[] = [
  { id: "cypher", label: "openCypher", note: "API가 그래프에 실행하는 형태입니다 (읽기 전용, 위반 행만 반환)" },
  {
    id: "sparql",
    label: "SPARQL",
    note: "가상 그래프(Ontop 등) endpoint에 실행하는 형태입니다. SHACL 검증기가 없어도 같은 위반을 찾습니다",
  },
  { id: "shacl", label: "SHACL", note: "SHACL 검증기가 있는 RDF 저장소에 쓰는 shape입니다 (ontology/shapes.ttl)" },
];

const TH = "h-9 px-4 text-left text-xs font-medium text-ink-500";

/** Sample rows hold entity ids (`id`, `source`, `target`) and a count. */
const ID_KEYS = new Set(["id", "source", "target"]);

function violationCount(r: RuleResult): string {
  return r.more ? `${r.violations}+` : String(r.violations);
}

function ranAt(run: RuleRun): string {
  if (!run.ran_at) return "";
  const d = new Date(run.ran_at * 1000);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 16).replace("T", " ");
}

function RuleDetail({ rule, result }: { rule: RuleDoc; result?: RuleResult }) {
  const [form, setForm] = useState<Form>("cypher");
  const text = rule[form];
  const active = FORMS.find((f) => f.id === form) ?? FORMS[0];
  const sample = result?.sample ?? [];
  const columns = sample.length > 0 ? Object.keys(sample[0]) : [];
  return (
    <div className="space-y-4 px-4 py-4">
      <div>
        <div role="tablist" aria-label={`${rule.id} 표현 형태`} className="flex gap-1">
          {FORMS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={form === f.id}
              onClick={() => setForm(f.id)}
              className={`btn btn-sm ${form === f.id ? "btn-secondary" : "btn-ghost"}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-500">{active.note}</p>
        {text ? (
          <pre className="mt-2 max-h-72 overflow-auto rounded-md border border-ink-700 bg-ink-975 p-3 font-mono text-xs leading-5 text-ink-100 whitespace-pre">
            {text}
          </pre>
        ) : (
          <p className="notice mt-2">
            직접 작성한 규칙은 {active.label} 형태가 없습니다. openCypher로만 실행합니다
          </p>
        )}
      </div>

      {result?.detail && <p className="notice">{result.detail}</p>}

      {sample.length > 0 && (
        <div>
          <div className="label mb-2">
            위반 예시 {sample.length}건{result?.more ? ` (전체 ${violationCount(result)}건 중 일부)` : ""}
          </div>
          <div className="overflow-x-auto rounded-md border border-ink-700">
            <table className="w-full text-sm">
              <thead>
                <tr>{columns.map((c) => <th key={c} className={TH}>{c}</th>)}</tr>
              </thead>
              <tbody>
                {sample.map((row, i) => (
                  <tr key={i} className="h-9 border-t border-ink-700">
                    {columns.map((c) => (
                      <td key={c} className="px-4 font-mono text-xs text-ink-100">
                        {ID_KEYS.has(c) && typeof row[c] === "string"
                          ? <span className="part-tag">{row[c] as string}</span>
                          : fmtCell(row[c])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default function RulesPage() {
  const [rules, setRules] = useState<RuleDoc[] | null>(null);
  const [run, setRun] = useState<RuleRun | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [kind, setKind] = useState<RuleKind | "all">("all");
  const [status, setStatus] = useState<RuleStatus | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  const beginLoad = useLatestRequest();
  const beginRun = useLatestRequest();

  // Load on mount and again on 「다시 시도」 (`attempt`).
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const isCurrent = beginLoad();
    rulesApi.list().then(
      (body) => {
        if (!isCurrent()) return;
        setLoadError(null);
        setRules(body.rules);
        // A run that finished while the list was loading is newer than the cached one.
        setRun((shown) => shown ?? body.last_run);
      },
      (e) => {
        if (!isCurrent()) return;
        setLoadError(`규칙 목록을 불러오지 못했습니다: ${failureOf(e).message}`);
      },
    );
  }, [attempt, beginLoad]);

  async function execute() {
    const isCurrent = beginRun();
    setRunning(true);
    setRunError(null);
    try {
      const result = await rulesApi.run();
      if (!isCurrent()) return;
      setRun(result);
    } catch (e) {
      if (!isCurrent()) return;
      setRunError(`규칙을 실행하지 못했습니다: ${failureOf(e).message}`);
    } finally {
      if (isCurrent()) setRunning(false);
    }
  }

  const resultById = useMemo(() => {
    const map = new Map<string, RuleResult>();
    for (const r of run?.results ?? []) map.set(r.rule_id, r);
    return map;
  }, [run]);

  const visible = useMemo(() => {
    const rows = (rules ?? []).filter((r) => {
      if (kind !== "all" && r.kind !== kind) return false;
      if (status !== "all" && resultById.get(r.id)?.status !== status) return false;
      return true;
    });
    if (!run) return rows;
    // What needs attention first; the declared order within a status.
    const rank = (r: RuleDoc) => {
      const s = resultById.get(r.id)?.status;
      return s ? STATUS_ORDER.indexOf(s) : STATUS_ORDER.length;
    };
    return [...rows].sort((a, b) => rank(a) - rank(b));
  }, [rules, kind, status, run, resultById]);

  const kpis = run
    ? [
        { label: "전체 규칙", value: String(run.total) },
        { label: "통과", value: String(run.pass ?? 0) },
        { label: "위반", value: String(run.fail ?? 0), delta: "필수 규칙을 어긴 수" },
        { label: "경고", value: String(run.warn ?? 0), delta: "권고 규칙을 어긴 수" },
        { label: "건너뜀", value: String(run.skipped ?? 0) },
        { label: "오류", value: String(run.error ?? 0), delta: "질의가 거부된 수" },
      ]
    : [];

  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader title="규칙 검증" meta="규칙 하나를 openCypher, SPARQL, SHACL 세 형태로 생성 (ontology/rules.py)" />
      <div className="flex-1 mx-auto w-full max-w-7xl px-6 py-6 pb-20 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <p className="max-w-3xl min-w-0 flex-1 basis-96 text-sm leading-6 text-ink-400">
            온톨로지 규칙을 한 번 선언하고 세 가지 형태로 만듭니다. 실행은 openCypher로 하고, SHACL 검증을 쓸 수 없는
            가상 그래프(Ontop) 환경에는 같은 규칙의 SPARQL을 씁니다. 관계마다 범위 규칙이 하나씩 있고, 개수 규칙과
            업무 규칙은 직접 선언한 것입니다.
          </p>
          <div className="flex shrink-0 items-center gap-3">
            {run && (
              <span className="font-mono text-2xs text-ink-500">
                대상 {run.graph === "neptune" ? "Neptune" : "생성 데이터셋"}{ranAt(run) ? ` · ${ranAt(run)} UTC` : ""}
              </span>
            )}
            <button type="button" className="btn btn-primary" onClick={execute} disabled={running || rules === null}>
              <Play strokeWidth={1.5} />
              {running ? "실행 중" : "규칙 실행"}
            </button>
          </div>
        </div>

        {loadError && (
          <div role="alert" className="notice notice-bad flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt((n) => n + 1)}>다시 시도</button>
          </div>
        )}
        {runError && <div role="alert" className="notice notice-bad">{runError}</div>}

        {run?._synthetic && (
          <div role="status" className="notice notice-warn">
            그래프(Neptune)에 연결할 수 없어 생성 데이터셋으로 평가했습니다. 적재된 그래프의 결과가 아닙니다.
            직접 작성한 규칙은 그래프에 연결돼야 실행되므로 건너뜁니다.
          </div>
        )}

        {kpis.length > 0 && <KpiStrip kpis={kpis} />}

        {rules === null && !loadError && <p className="text-sm text-ink-500">규칙을 불러오는 중</p>}

        {rules !== null && (
          <section>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select
                aria-label="규칙 종류"
                className="field w-44"
                value={kind}
                onChange={(e) => setKind(e.target.value as RuleKind | "all")}
              >
                <option value="all">모든 종류</option>
                {(Object.keys(KIND_LABEL) as RuleKind[]).map((k) => (
                  <option key={k} value={k}>{KIND_LABEL[k]} ({k})</option>
                ))}
              </select>
              <select
                aria-label="실행 결과"
                className="field w-36"
                value={status}
                disabled={!run}
                onChange={(e) => setStatus(e.target.value as RuleStatus | "all")}
              >
                <option value="all">모든 결과</option>
                {STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
              </select>
              <span className="font-mono text-2xs text-ink-500">
                {visible.length} / {rules.length}건
              </span>
              {!run && <span className="text-xs text-ink-500">아직 실행하지 않았습니다</span>}
            </div>

            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="w-10" aria-label="펼치기" />
                    <th className={TH}>규칙</th>
                    <th className={`${TH} w-28`}>종류</th>
                    <th className={`${TH} w-20`}>수준</th>
                    <th className={`${TH} w-24`}>결과</th>
                    <th className={`${TH} w-20 text-right`}>위반 수</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.length === 0 && (
                    <tr className="border-t border-ink-700">
                      <td colSpan={6} className="px-4 py-6 text-center text-xs text-ink-500">
                        조건에 맞는 규칙이 없습니다
                      </td>
                    </tr>
                  )}
                  {visible.map((r) => {
                    const result = resultById.get(r.id);
                    const expanded = open === r.id;
                    return (
                      <Fragment key={r.id}>
                        <tr
                          className={`border-t border-ink-700 transition-colors ${expanded ? "bg-ink-800" : "hover:bg-ink-800/60"}`}
                        >
                          <td className="pl-3">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={`${r.id} ${expanded ? "접기" : "펼치기"}`}
                              onClick={() => setOpen(expanded ? null : r.id)}
                              className="flex h-8 w-8 items-center justify-center rounded-md text-ink-400 hover:text-ink-100 transition-colors"
                            >
                              {expanded
                                ? <ChevronDown strokeWidth={1.5} className="h-4 w-4" />
                                : <ChevronRight strokeWidth={1.5} className="h-4 w-4" />}
                            </button>
                          </td>
                          <td className="px-4 py-2">
                            <div className="text-ink-100">{r.title}</div>
                            <div className="font-mono text-2xs text-ink-500">{r.id}</div>
                          </td>
                          <td className="px-4">
                            <span className="tag" title={KIND_HINT[r.kind]}>{KIND_LABEL[r.kind]}</span>
                          </td>
                          <td className="px-4 text-xs text-ink-400">{r.severity === "warning" ? "권고" : "필수"}</td>
                          <td className="px-4">
                            {result
                              ? <span className={STATUS[result.status].badge}>{STATUS[result.status].label}</span>
                              : <span className="text-xs text-ink-500">—</span>}
                          </td>
                          <td className="px-4 text-right font-mono text-xs text-ink-100">
                            {result && result.status !== "skipped" && result.status !== "error"
                              ? violationCount(result)
                              : "—"}
                          </td>
                        </tr>
                        {expanded && (
                          <tr className="border-t border-ink-700 bg-ink-900">
                            <td colSpan={6}><RuleDetail rule={r} result={result} /></td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
