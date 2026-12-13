"use client";
import { useEffect, useState } from "react";
import { AlertCircle, Check, CheckCircle, RefreshCw, X, XCircle } from "lucide-react";
import { api, opsIngest, type IngestStatus } from "@/lib/api-client";
import { apiUrl } from "@/lib/api-base";
import { ScenarioHeader } from "@/components/ScenarioHeader";

interface ValidationCheck {
  label: string;
  expected: string;
  actual?: string | number;
  status: "pass" | "fail" | "unknown";
  note?: string;
}

// Spec § 8.4 target counts → mapped to actual Neptune labels surfaced by
// `/api/ops/ingest`. Each entry encodes the Neptune label name and the
// minimum count that must be present for the check to pass.
const NODE_CHECKS: Array<{
  label: string;
  neptuneLabel: string;
  min: number;
  note: string;
}> = [
  { label: "Component 노드 수",        neptuneLabel: "Component",       min: 2000, note: "합성 부품 데이터" },
  { label: "Supplier 노드 수",         neptuneLabel: "Supplier",        min: 150,  note: "1차 협력사" },
  { label: "TradeLane 노드 수",        neptuneLabel: "TradeLane",       min: 40,   note: "글로벌 운송 lane" },
  { label: "Substance (SVHC)",         neptuneLabel: "Substance",       min: 240,  note: "REACH 화학물질 목록" },
  { label: "QualityIncident 수",       neptuneLabel: "QualityIncident", min: 80,   note: "품질 인시던트" },
  { label: "Telemetry 데이터포인트",   neptuneLabel: "Telemetry",       min: 5000, note: "IoT 센서 기록" },
];

const API_CHECKS = [
  { label: "/api/healthz",          expected: "200 OK",         note: "API 상태 확인" },
  { label: "/api/lane 엔드포인트",   expected: "lanes 배열 반환", note: "SCM Lane API" },
  { label: "/api/ops/ingest",       expected: "Neptune counts",  note: "온톨로지 적재 상태" },
];

const ALL_LABELS = [
  ...NODE_CHECKS.map((c) => c.label),
  ...API_CHECKS.map((c) => c.label),
];

export default function ValidationPage() {
  const [checks, setChecks] = useState<ValidationCheck[]>(
    [
      ...NODE_CHECKS.map((c) => ({
        label: c.label, expected: `≥ ${c.min.toLocaleString()}`,
        note: c.note, status: "unknown" as const,
      })),
      ...API_CHECKS.map((c) => ({ ...c, status: "unknown" as const })),
    ]
  );
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<string | null>(null);

  async function runChecks() {
    setRunning(true);
    const results: ValidationCheck[] = [];

    // ── Node-count checks via /api/ops/ingest ────────────────────────────
    let ingest: IngestStatus | null = null;
    let ingestError: string | null = null;
    try {
      ingest = await opsIngest();
    } catch (e) {
      ingestError = e instanceof Error ? e.message : String(e);
    }
    for (const c of NODE_CHECKS) {
      if (ingest) {
        const actual = ingest.neptune[c.neptuneLabel] ?? 0;
        results.push({
          label: c.label,
          expected: `≥ ${c.min.toLocaleString()}`,
          actual: actual.toLocaleString(),
          status: actual >= c.min ? "pass" : "fail",
          note: c.note,
        });
      } else {
        results.push({
          label: c.label,
          expected: `≥ ${c.min.toLocaleString()}`,
          actual: ingestError ? `ingest 오류: ${ingestError.slice(0, 60)}` : "ingest 미응답",
          status: "fail",
          note: c.note,
        });
      }
    }

    // ── API endpoint checks ──────────────────────────────────────────────
    try {
      const r = await fetch(apiUrl("/healthz"), { credentials: "include" });
      results.push({
        label: "/api/healthz", expected: "200 OK",
        actual: `${r.status}`, status: r.ok ? "pass" : "fail",
        note: "API 상태 확인",
      });
    } catch (e) {
      results.push({
        label: "/api/healthz", expected: "200 OK",
        actual: e instanceof Error ? e.message.slice(0, 60) : "연결 실패",
        status: "fail", note: "API 상태 확인",
      });
    }

    try {
      const r = (await api.lanes()) as { lanes?: unknown[] } | unknown[];
      const laneArr = Array.isArray(r) ? r : (r as { lanes?: unknown[] }).lanes ?? [];
      results.push({
        label: "/api/lane 엔드포인트", expected: "lanes 배열 반환",
        actual: `${laneArr.length}개 lanes`,
        status: laneArr.length > 0 ? "pass" : "fail",
        note: "SCM Lane API",
      });
    } catch (e) {
      results.push({
        label: "/api/lane 엔드포인트", expected: "lanes 배열 반환",
        actual: e instanceof Error ? e.message.slice(0, 60) : "오류",
        status: "fail", note: "SCM Lane API",
      });
    }

    if (ingest) {
      const totalLabels = Object.entries(ingest.neptune).filter(([k]) => !k.startsWith(":")).length;
      results.push({
        label: "/api/ops/ingest", expected: "Neptune counts",
        actual: `${totalLabels}개 라벨 · ${ingest.opensearch_docs.toLocaleString()} OS docs`,
        status: totalLabels > 0 ? "pass" : "fail",
        note: "온톨로지 적재 상태",
      });
    } else {
      results.push({
        label: "/api/ops/ingest", expected: "Neptune counts",
        actual: ingestError ? ingestError.slice(0, 80) : "응답 없음",
        status: "fail", note: "온톨로지 적재 상태",
      });
    }

    // Preserve display order matching the static spec list
    setChecks(
      results.sort(
        (a, b) =>
          ALL_LABELS.indexOf(a.label) - ALL_LABELS.indexOf(b.label),
      ),
    );
    setLastRun(new Date().toISOString().slice(11, 19));
    setRunning(false);
  }

  // Auto-run on first mount so users see live status without clicking.
  useEffect(() => { runChecks(); }, []);

  const passes = checks.filter((c) => c.status === "pass").length;
  const fails  = checks.filter((c) => c.status === "fail").length;

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader
        title="검증 리포트"
        tech="Cypher 카운트 + API 엔드포인트 라이브 검증 → spec § 8.4 매트릭스"
      />
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <div className="flex items-center gap-2">
            {/* A count of zero is not a state, so it stays neutral. */}
            <span className={passes > 0 ? "badge badge-ok" : "badge"}>
              <Check className="w-3 h-3" strokeWidth={1.5} aria-hidden />
              통과 {passes}
            </span>
            <span className={fails > 0 ? "badge badge-bad" : "badge"}>
              <X className="w-3 h-3" strokeWidth={1.5} aria-hidden />
              실패 {fails}
            </span>
            {lastRun && (
              <span className="ml-1 font-mono text-2xs text-ink-500">마지막 실행 {lastRun}</span>
            )}
          </div>
          <button onClick={runChecks} disabled={running} className="btn btn-secondary">
            <RefreshCw strokeWidth={1.5} className={running ? "animate-spin" : undefined} />
            {running ? "실행 중…" : "다시 실행"}
          </button>
        </div>

        <ul className="card divide-y divide-ink-700">
          {checks.map((c) => (
            <li key={c.label} className="flex items-start gap-3 px-4 py-3">
              {/* As tall as the label's line, so the icon centres on it. */}
              <span className="h-5 shrink-0 flex items-center">
                {c.status === "pass" && <CheckCircle className="w-4 h-4 text-ok" strokeWidth={1.5} />}
                {c.status === "fail" && <XCircle className="w-4 h-4 text-bad" strokeWidth={1.5} />}
                {c.status === "unknown" && <AlertCircle className="w-4 h-4 text-ink-500" strokeWidth={1.5} />}
              </span>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                  <span className="text-sm font-medium text-ink-100">{c.label}</span>
                  {c.note && <span className="text-xs text-ink-500">{c.note}</span>}
                </div>
                <div className="flex items-center gap-4 mt-1 text-xs text-ink-400 flex-wrap">
                  <span>기대 <span className="font-mono text-ink-100">{c.expected}</span></span>
                  {c.actual !== undefined && (
                    <span>
                      실제{" "}
                      <span
                        className={
                          c.status === "pass"
                            ? "font-mono text-ok"
                            : c.status === "fail"
                              ? "font-mono text-bad"
                              : "font-mono text-ink-500"
                        }
                      >
                        {c.actual}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
