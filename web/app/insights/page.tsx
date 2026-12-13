"use client";
import { useEffect, useRef, useState } from "react";
import { FileDown, Loader2 } from "lucide-react";
import { api } from "@/lib/api-client";
import { INSIGHTS_QUESTION_MAX } from "@/lib/input-limits";
import { exportToPdf } from "@/lib/pdf-export";
import { KpiStrip } from "@/components/KpiStrip";
import { MarkdownView } from "@/components/MarkdownView";
import { useActivePersona } from "@/lib/persona-context";
import type { Persona } from "@/lib/types";
import { ScenarioHeader } from "@/components/ScenarioHeader";

interface KpiRow { label: string; value: string; delta?: string; }
interface ChartItem { label: string; value: number; }

type Sample = { label: string; persona: Persona };

const INSIGHTS_SAMPLES: Sample[] = [
  { label: "지난 12주 1차 협력사 평균 OTD",                        persona: "quality" },
  { label: "Plant별 Scope 1·2·3 탄소 배출 분포",                   persona: "scm" },
  { label: "분기별 품질 인시던트 추이 (CRITICAL/HIGH)",            persona: "quality" },
  { label: "EU 수출 lane의 CBAM 노출액 trend",                     persona: "scm" },
  { label: "Tier-1 협력사 RFM 분포 (recency × monetary)",          persona: "buyer" },
];

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

// Pipeline phase chips for insights
interface PhaseChip { name: string; label: string; }
const PHASE_META: Record<string, { label: string }> = {
  neptune: { label: "Neptune 집계" },
  summary: { label: "템플릿 요약" },
};

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

export default function InsightsPage() {
  const { active, setActive } = useActivePersona();
  const [question, setQuestion] = useState("");
  const [summary, setSummary] = useState("");
  const [kpis, setKpis] = useState<KpiRow[]>([]);
  const [chart, setChart] = useState<ChartItem[]>([]);
  const [chartTitle, setChartTitle] = useState("");
  const [phases, setPhases] = useState<PhaseChip[]>([]);
  const [loading, setLoading] = useState(false);
  const [streamingText, setStreamingText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // In-flight guard + request token: overlapping submits are ignored and a
  // response that is no longer current (e.g. after unmount) is dropped.
  const inFlightRef = useRef(false);
  const reqIdRef = useRef(0);

  useEffect(() => () => { reqIdRef.current += 1; }, []);

  // `persona` is explicit so a sample chip queries under ITS persona —
  // `active` in this closure is still the previous render's value.
  async function submit(q?: string, persona: Persona = active) {
    const text = q ?? question;
    if (!text.trim() || inFlightRef.current) return;
    inFlightRef.current = true;
    const reqId = ++reqIdRef.current;
    const current = () => reqIdRef.current === reqId;
    setLoading(true);
    setError(null);
    setSummary("");
    setKpis([]);
    setChart([]);
    setChartTitle("");
    setPhases([]);
    setStreamingText("");

    try {
      // Simulate pipeline phases
      const neptuneMeta = PHASE_META.neptune;
      setPhases([{ name: "neptune", ...neptuneMeta }]);
      await sleep(300);
      if (!current()) return;
      const summaryMeta = PHASE_META.summary;
      setPhases((p) => [...p, { name: "summary", ...summaryMeta }]);

      const r = (await api.insights(text, persona)) as {
        summary?: string;
        rows?: KpiRow[];
        chart_spec?: { title?: string; data?: ChartItem[] };
      };
      if (!current()) return;

      setSummary(r.summary ?? "");
      setKpis(r.rows ?? []);
      if (r.chart_spec?.data?.length) {
        setChart(r.chart_spec.data);
        setChartTitle(r.chart_spec.title ?? "");
      }
    } catch (e) {
      if (current()) {
        setPhases([]);
        setError(`인사이트 조회 실패 — ${e instanceof Error ? e.message : String(e)}`);
      }
    } finally {
      if (current()) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  }

  const maxValue = chart.length > 0 ? Math.max(...chart.map((d) => d.value), 1) : 1;
  const isDone = !loading && (summary || kpis.length > 0 || chart.length > 0);
  const hasResults = Boolean(summary || kpis.length > 0 || chart.length > 0);

  async function downloadPdf() {
    if (!hasResults) return;
    setError(null);
    const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
    const sections = [];
    if (question) {
      sections.push({
        badge: "질문", title: PERSONA_LABEL[active],
        body: question, accentColor: "#3b82f6",
      });
    }
    if (kpis.length > 0) {
      sections.push({
        badge: "KPI", title: `핵심 지표 ${kpis.length}건`,
        body: kpis.map((k) => `• ${k.label}: ${k.value}${k.delta ? ` (${k.delta})` : ""}`).join("\n"),
        accentColor: "#10b981",
      });
    }
    if (chart.length > 0) {
      sections.push({
        badge: "차트", title: chartTitle || "분포",
        body: chart.map((d) => `${d.label.padEnd(20)} ${d.value}`).join("\n"),
        accentColor: "#f59e0b",
      });
    }
    if (summary) {
      sections.push({
        badge: "분석", title: "분석 요약",
        body: summary, accentColor: "#a855f7",
      });
    }
    try {
      await exportToPdf({
        title: "인사이트 리포트",
        subtitle: question.slice(0, 80),
        meta: `${PERSONA_LABEL[active]} · 추출 ${stamp}`,
        sections,
        footer: `Ontology MFG · 인사이트 시나리오 · 합성 데이터 · 생성: ${stamp}`,
        filename: `insights-${Date.now()}`,
      });
    } catch (e) {
      console.error("insights PDF export failed:", e);
      setError(`PDF 생성 실패 — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader
        scenario="C"
        title="인사이트"
        tech="Neptune 집계 + 질문 유형별 템플릿 요약 (Markdown) + KPI · 막대 차트"
        rightSlot={hasResults ? (
          <button
            type="button"
            onClick={downloadPdf}
            className="btn btn-secondary btn-sm"
            title="결과를 PDF로 다운로드"
          >
            <FileDown strokeWidth={1.5} /> PDF 다운로드
          </button>
        ) : undefined}
      />
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6 space-y-6">
        {!summary && kpis.length === 0 && !loading && (
          <div>
            <div className="label mb-2">추천 질문</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {INSIGHTS_SAMPLES.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={loading}
                  onClick={() => { setActive(p.persona); setQuestion(p.label); submit(p.label, p.persona); }}
                  className="chip"
                >
                  <span className="flex-1 min-w-0">{p.label}</span>
                  <span className="tag">{PERSONA_LABEL[p.persona]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <input
            className="field flex-1"
            placeholder="예: 상위 5개 공급업체의 납기 준수율은?"
            value={question}
            maxLength={INSIGHTS_QUESTION_MAX}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          <button onClick={() => submit()} className="btn btn-primary">
            {loading ? "조회 중..." : "조회"}
          </button>
        </div>

        {error && (
          <div role="alert" className="notice notice-bad">{error}</div>
        )}

        {/* Pipeline phase strip */}
        {(loading || phases.length > 0) && !isDone && (
          <div className="card p-4">
            <div className="flex items-center gap-2">
              <span className="label">진행 단계</span>
              {loading && <Loader2 className="w-4 h-4 animate-spin text-ink-500" strokeWidth={1.5} />}
            </div>
            <ol className="mt-2 flex flex-wrap gap-2">
              {phases.map((p, i) => (
                <li key={i} className="tag">
                  <span className="text-ink-500">{i + 1}</span>
                  {p.label}
                </li>
              ))}
            </ol>
            {streamingText && (
              <div className="mt-4 border-t border-ink-700 pt-4 text-sm text-ink-400 leading-relaxed whitespace-pre-wrap">
                {streamingText}
              </div>
            )}
          </div>
        )}

        {kpis.length > 0 && <KpiStrip kpis={kpis} />}

        {/* Bar chart from chart_spec.data */}
        {chart.length > 0 && (
          <div className="card p-4">
            {chartTitle && <h2 className="text-sm font-medium text-ink-100 mb-4">{chartTitle}</h2>}
            <ul className="space-y-2">
              {chart.map((d, i) => (
                <li key={i} className="flex items-center gap-3 h-4">
                  <div className="w-36 shrink-0 truncate text-xs text-ink-500">{d.label}</div>
                  <div className="flex-1 h-1.5 rounded-sm bg-ink-800 overflow-hidden">
                    <div
                      className="h-full rounded-sm bg-accent-500"
                      style={{ width: `${(d.value / maxValue) * 100}%` }}
                    />
                  </div>
                  <div className="w-16 shrink-0 text-right font-mono text-xs text-ink-100">{d.value}</div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {summary && (
          <div className="card p-4">
            <MarkdownView text={summary} />
          </div>
        )}
      </div>
    </div>
  );
}
