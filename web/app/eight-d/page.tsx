"use client";
import { useEffect, useRef, useState } from "react";
import { Square } from "lucide-react";
import { eightDStream } from "@/lib/api-client";
import { sseErrorText, stopReasonNotice } from "@/lib/sse-events";
import { exportToPdf, type PdfSection } from "@/lib/pdf-export";
import { useActivePersona } from "@/lib/persona-context";
import { MarkdownView } from "@/components/MarkdownView";
import type { Persona } from "@/lib/types";
import { ScenarioHeader } from "@/components/ScenarioHeader";

type Sample = { label: string; persona: Persona; incidentId: string };

interface EightDSection { section: string; title: string; content: string }
interface IncidentMeta {
  id?: string; title?: string; severity?: string;
  component_id?: string; plant_id?: string;
  _synthetic?: boolean; [k: string]: unknown;
}

const EIGHTD_INCIDENTS: Sample[] = [
  { label: "INC-2026-0412 (BGA 솔더볼 균열, CRITICAL)",            persona: "quality",  incidentId: "INC-2026-0412" },
  { label: "INC-2026-0050 (PCB 박리, HIGH)",                       persona: "quality",  incidentId: "INC-2026-0050" },
  { label: "INC-2026-0100 (커패시터 누설, MID)",                   persona: "engineer", incidentId: "INC-2026-0100" },
];

const PERSONA_TONE: Record<Persona, string> = {
  buyer:    "border-blue-500/40    bg-blue-500/10    text-blue-200",
  engineer: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  quality:  "border-amber-500/40   bg-amber-500/10   text-amber-200",
  scm:      "border-rose-500/40    bg-rose-500/10    text-rose-200",
  plant:    "border-violet-500/40  bg-violet-500/10  text-violet-200",
};

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

// Phase chip palette mirrors the chat page so the UX feels consistent.
// `label` here is a *fallback* — the SSE phase event always carries the
// authoritative label (e.g. "Haiku 4.5 8D 작성") so the chip reflects the
// model actually executing, not a hardcoded model name.
const PHASE_META: Record<string, { label: string; tone: string }> = {
  neptune: { label: "지식 그래프 조회",   tone: "border-sky-500/40    bg-sky-500/10    text-sky-200" },
  kb:      { label: "KB 유사 사례 검색", tone: "border-violet-500/40 bg-violet-500/10 text-violet-200" },
  bedrock: { label: "Bedrock 8D 작성",   tone: "border-orange-500/40 bg-orange-500/10 text-orange-200" },
};

const RUN_STATUS_DOT: Record<"running" | "stopped" | "failed" | "done", string> = {
  running: "bg-orange-500 animate-pulse-soft",
  stopped: "bg-ink-500",
  failed: "bg-rose-500",
  done: "bg-emerald-500",
};

interface Phase {
  name: string;
  label: string;
  detail?: string;
  duration?: number;
  done: boolean;
}

export default function EightDPage() {
  const { setActive } = useActivePersona();
  const [incidentId, setIncidentId] = useState("INC-2026-0412");
  const [phases, setPhases] = useState<Phase[]>([]);
  const [markdown, setMarkdown] = useState<string>("");
  const [sections, setSections] = useState<EightDSection[]>([]);
  const [incidentMeta, setIncidentMeta] = useState<IncidentMeta | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallback, setFallback] = useState(false);
  const [synthetic, setSynthetic] = useState(false);
  const [totalS, setTotalS] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);
  /** The user pressed 「중단」 on the last run (cleared when the next one starts). */
  const [stopped, setStopped] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  // Monotonic run token: events of a stopped / superseded / unmounted run are dropped.
  const runIdRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // Set by 「중단」: once the input is enabled again, focus moves back to it.
  const refocusRef = useRef(false);

  // Navigating away must not leave the 8D generation stream running.
  useEffect(() => () => {
    runIdRef.current += 1;
    cancelRef.current?.();
  }, []);

  useEffect(() => {
    if (streaming || !refocusRef.current) return;
    refocusRef.current = false;
    inputRef.current?.focus();
  }, [streaming]);

  function runEightD(id?: string) {
    const target = (id ?? incidentId).trim();
    if (!target || streaming) return;
    const runId = ++runIdRef.current;
    setStreaming(true);
    setStopped(false);
    setError(null);
    setFallback(false);
    setSynthetic(false);
    setMarkdown("");
    setSections([]);
    setIncidentMeta(null);
    setPhases([]);
    setTotalS(null);

    cancelRef.current = eightDStream(target, (event) => {
      if (runIdRef.current !== runId) return; // stopped / superseded
      const ev = event as { type: string; [k: string]: unknown };

      if (ev.type === "phase") {
        const name = String(ev.phase ?? "");
        const meta = PHASE_META[name] ?? { label: name, tone: "" };
        setPhases((p) => [...p, {
          name,
          label: String(ev.label ?? meta.label),
          done: false,
        }]);
      } else if (ev.type === "phase_done") {
        const name = String(ev.phase ?? "");
        const detail = ev.detail ? String(ev.detail) : undefined;
        const duration = typeof ev.duration_s === "number" ? ev.duration_s : undefined;
        setPhases((p) => {
          const idx = p.findIndex((x) => x.name === name && !x.done);
          if (idx < 0) return p;
          const next = [...p];
          next[idx] = { ...next[idx], detail, duration, done: true };
          return next;
        });
      } else if (ev.type === "result") {
        setMarkdown(String(ev.markdown ?? ""));
        setSections(Array.isArray(ev.sections) ? (ev.sections as EightDSection[]) : []);
        setIncidentMeta((ev.incident as IncidentMeta) ?? null);
        setFallback(Boolean(ev.fallback));
        setSynthetic(Boolean(ev.synthetic));
        if (typeof ev.total_s === "number") setTotalS(ev.total_s);
      } else if (ev.type === "error") {
        setError(sseErrorText(ev));
      } else if (ev.type === "stop") {
        const notice = stopReasonNotice(ev.reason);
        if (notice) setError((prev) => prev ?? notice);
        cancelRef.current = null;
        setStreaming(false);
      }
    });
  }

  /** 「중단」 — cancel the generation. The phases reached so far stay on screen,
   *  marked 중단됨; bumping the run token drops the cancelled stream's own
   *  `stop(aborted)` and anything else it still delivers. */
  function stopEightD() {
    if (!cancelRef.current) return;
    runIdRef.current += 1;
    cancelRef.current();
    cancelRef.current = null;
    refocusRef.current = true;
    setStreaming(false);
    setStopped(true);
  }

  // How the last run ended — drives the phase strip header. A stream that ended
  // without a report is a failure, not "완료".
  const runStatus: "running" | "stopped" | "failed" | "done" =
    streaming ? "running" : stopped ? "stopped" : error && !markdown ? "failed" : "done";

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    runEightD();
  }

  function copyMarkdown() {
    if (!markdown) return;
    navigator.clipboard?.writeText(markdown).catch(() => {});
  }

  function downloadMarkdown() {
    if (!markdown) return;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `8d-${incidentId}-${Date.now()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // PDF: delegate the off-screen DOM → canvas → A4 pipeline to lib/pdf-export
  // and provide only the 8D-specific shape (header lines, section cards).
  async function downloadPdf() {
    if (!markdown || exporting) return;
    setExporting(true);
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
      const inc = incidentMeta ?? {};
      const incTitle = String(inc.title ?? incidentId);
      const incId = String(inc.id ?? incidentId);
      const severity = String(inc.severity ?? "—");
      const componentId = String(inc.component_id ?? "—");
      const plantId = String(inc.plant_id ?? "—");
      const mode = fallback
        ? "결정론적 폴백 (Bedrock 응답 지연 >25s)"
        : "Bedrock tool-use 생성";

      // Section source: SSE result → otherwise reconstruct from markdown headings.
      const renderSections: EightDSection[] =
        sections.length > 0
          ? sections
          : (markdown.match(/^## D\d+ — .+$/gm) || []).map((h, i) => {
              const code = (h.match(/^## (D\d+) /)?.[1]) || `D${i + 1}`;
              const title = h.replace(/^## /, "");
              return { section: code, title, content: "" };
            });

      const pdfSections: PdfSection[] = renderSections.map((s) => ({
        badge: s.section,
        title: s.title.replace(/^D\d+ — /, ""),
        body: s.content || "(생성된 내용 없음)",
        accentColor: "#f59e0b",
      }));

      await exportToPdf({
        title: `8D Report — ${incId}`,
        subtitle: incTitle,
        meta: `심각도 ${severity} · 부품 ${componentId} · 공장 ${plantId}`,
        meta2:
          `생성 모드: ${mode}` +
          (totalS != null ? ` · 총 소요 ${totalS.toFixed(1)}s` : "") +
          ` · 추출 ${stamp}`,
        sections: pdfSections,
        footer: `Ontology MFG · AIAG 8D Report · 합성 데이터 · 생성: ${stamp}`,
        filename: `8d-${incidentId}-${Date.now()}`,
      });
    } catch (e) {
      console.error("8D PDF export failed:", e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="J" title="8D / RCA" tech="Cypher 인시던트 + KB 유사 사례 → Haiku 4.5 tool-use 8단계 강제 → SSE 진행 스트림" />
      <div className="flex-1 mx-auto max-w-4xl w-full px-6 py-6">
        <div className="flex items-start justify-between gap-4 mb-1">
          <h1 className="text-2xl font-bold text-ink-50">8D 보고서 자동 생성</h1>
          {markdown && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyMarkdown}
                className="text-xs px-3 py-1.5 rounded-md border border-ink-700 text-ink-300 hover:border-accent-500 hover:text-accent-300 transition"
                title="Markdown 복사"
              >
                MD 복사
              </button>
              <button
                type="button"
                onClick={downloadMarkdown}
                className="text-xs px-3 py-1.5 rounded-md border border-ink-700 text-ink-300 hover:border-accent-500 hover:text-accent-300 transition"
                title="Markdown 다운로드"
              >
                MD 다운로드
              </button>
              <button
                type="button"
                onClick={downloadPdf}
                disabled={exporting}
                className="text-xs px-3 py-1.5 rounded-md border border-accent-500/50 bg-accent-500/10 text-accent-200 hover:bg-accent-500/20 transition disabled:opacity-50"
                title="PDF 다운로드 (A4, 8 D-section 카드 레이아웃)"
              >
                {exporting ? "PDF 생성 중…" : "PDF 다운로드"}
              </button>
            </div>
          )}
        </div>
        <p className="text-sm text-ink-400 mb-4">
          인시던트 ID 입력 → Neptune·KB·Bedrock 단계가 SSE로 실시간 표시되고 결과는 Markdown으로 렌더링됩니다.
        </p>

        {!streaming && phases.length === 0 && (
          <div className="mb-5">
            <div className="text-xs uppercase tracking-wider text-ink-400 font-semibold mb-2">
              인시던트 선택 — 클릭하면 바로 생성됩니다
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {EIGHTD_INCIDENTS.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={streaming}
                  onClick={() => { setActive(p.persona); setIncidentId(p.incidentId); runEightD(p.incidentId); }}
                  className="group flex items-start gap-2 text-left px-3 py-2.5 rounded-lg border border-ink-700 bg-ink-900 hover:border-accent-500/60 hover:bg-ink-800 transition disabled:opacity-50"
                >
                  <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded-sm border shrink-0 mt-0.5 ${PERSONA_TONE[p.persona]}`}>
                    {PERSONA_LABEL[p.persona]}
                  </span>
                  <span className="text-sm text-ink-200 leading-relaxed group-hover:text-accent-200">
                    {p.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex gap-2 mb-4">
          <input
            ref={inputRef}
            className="flex-1 bg-ink-800 border border-ink-700 rounded-md px-3 py-2.5 text-sm text-ink-100 outline-hidden focus:border-accent-500 placeholder:text-ink-500 disabled:opacity-50"
            placeholder="인시던트 ID (예: INC-2026-0412)"
            aria-label="인시던트 ID"
            value={incidentId}
            onChange={(e) => setIncidentId(e.target.value)}
            disabled={streaming}
          />
          {/* Distinct keys: without them React reuses the one <button> and flips its type to
              "submit" inside the click — the browser then submits the form and 「중단」
              restarts the generation (the incident id is still in the input). */}
          {streaming ? (
            <button
              key="stop"
              type="button"
              onClick={stopEightD}
              title="8D 보고서 생성을 중단합니다."
              className="inline-flex items-center gap-1.5 border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-200 font-semibold px-4 py-2 rounded-md text-sm transition"
            >
              <Square className="w-3.5 h-3.5" aria-hidden /> 중단
            </button>
          ) : (
            <button
              key="run"
              type="submit"
              className="bg-accent-500 hover:bg-accent-400 text-ink-950 font-semibold px-4 py-2 rounded-md text-sm transition"
            >
              생성
            </button>
          )}
        </form>

        {/* Phase strip — chat-style live progress */}
        {(streaming || stopped || phases.length > 0) && (
          <div
            role="log"
            aria-live="polite"
            aria-label="8D 생성 진행 단계"
            className="mb-4 rounded-lg border border-ink-700 bg-ink-900 p-3"
          >
            <div data-testid="eight-d-run-status" className="text-[10px] uppercase tracking-wider text-ink-400 font-semibold mb-2 flex items-center gap-2">
              <span className={`inline-block w-1.5 h-1.5 rounded-full ${RUN_STATUS_DOT[runStatus]}`} />
              {runStatus === "running" && `에이전트 진행 중 — ${phases.length}단계`}
              {runStatus === "stopped" && "중단됨 — 보고서가 생성되지 않았습니다"}
              {runStatus === "failed" && "실패"}
              {runStatus === "done" && (totalS != null ? `완료 — ${totalS.toFixed(1)}s` : "완료")}
            </div>
            <ol className="flex flex-wrap items-center gap-2">
              {phases.map((p, i) => {
                const meta = PHASE_META[p.name] ?? { label: p.label, tone: "border-slate-500/40 bg-slate-500/10 text-slate-200" };
                // Server-emitted label wins over the static fallback so the
                // bedrock chip reflects the actual model (e.g. "Haiku 4.5
                // 8D 작성"), not the hardcoded one.
                const chipLabel = p.label || meta.label;
                return (
                  <li
                    key={i}
                    className={[
                      "flex items-center gap-1.5 text-[11px] font-mono px-2 py-1 rounded-sm border",
                      meta.tone,
                      // Only a phase that is still running pulses — not one cut off by a stop / failure.
                      p.done || !streaming ? "" : "animate-pulse-soft",
                    ].join(" ")}
                  >
                    <span className="text-[9px] opacity-60">{i + 1}.</span>
                    <span className="font-semibold">{chipLabel}</span>
                    {p.done && p.duration != null && (
                      <span className="opacity-70">— {p.duration.toFixed(1)}s</span>
                    )}
                    {p.done && p.detail && <span className="opacity-70">· {p.detail}</span>}
                  </li>
                );
              })}
              {streaming && (
                <li className="text-[11px] font-mono px-2 py-1 rounded-sm border border-ink-700 bg-ink-800/50 text-ink-400 animate-pulse-soft">
                  다음 단계…
                </li>
              )}
            </ol>
          </div>
        )}

        {error && (
          <div role="alert" className="mb-4 px-3 py-2 rounded-md border border-rose-500/40 bg-rose-500/10 text-rose-200 text-xs flex items-start gap-2">
            <span className="font-bold">⚠️ 오류</span>
            <span className="flex-1">{error}</span>
          </div>
        )}

        {fallback && markdown && (
          <div className="mb-4 px-3 py-2 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs">
            ⓘ Bedrock 응답 지연으로 결정론적 폴백 템플릿이 사용되었습니다 — 실제 LLM 결과가 아닙니다.
          </div>
        )}

        {synthetic && !fallback && (
          <div className="mb-4 px-3 py-2 rounded-md border border-amber-500/40 bg-amber-500/10 text-amber-200 text-xs">
            ⓘ Neptune에 해당 인시던트가 없어 데모용 메타데이터로 진행되었습니다.
          </div>
        )}

        {markdown && (
          <article className="rounded-lg border border-ink-700 bg-ink-900 p-6">
            <MarkdownView text={markdown} className="text-ink-200" />
          </article>
        )}
      </div>
    </div>
  );
}
