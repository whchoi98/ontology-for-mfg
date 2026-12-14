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

// `label` is what the incident is about; the id is shown separately as a part tag.
type Sample = { incidentId: string; label: string; persona: Persona };

interface EightDSection { section: string; title: string; content: string }
interface IncidentMeta {
  id?: string; title?: string; severity?: string;
  component_id?: string; plant_id?: string;
  _synthetic?: boolean; [k: string]: unknown;
}

const EIGHTD_INCIDENTS: Sample[] = [
  { incidentId: "INC-2026-0412", label: "BGA 솔더볼 균열, CRITICAL", persona: "quality" },
  { incidentId: "INC-2026-0050", label: "PCB 박리, HIGH",            persona: "quality" },
  { incidentId: "INC-2026-0100", label: "커패시터 누설, MID",        persona: "engineer" },
];

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

// Phase chips are neutral tags; only the run-status dot carries a colour.
// `label` here is a *fallback* — the SSE phase event always carries the
// authoritative label (e.g. "Haiku 5.5 8D 작성") so the chip reflects the
// model actually executing, not a hardcoded model name.
const PHASE_META: Record<string, { label: string }> = {
  neptune: { label: "지식 그래프 조회" },
  kb:      { label: "KB 유사 사례 검색" },
  bedrock: { label: "Bedrock 8D 작성" },
};

// The dot pulses only while the stream is live.
const RUN_STATUS_DOT: Record<"running" | "stopped" | "failed" | "done", string> = {
  running: "bg-accent-400 animate-pulse-soft",
  stopped: "bg-ink-500",
  failed: "bg-bad",
  done: "bg-ok",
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
        const meta = PHASE_META[name] ?? { label: name };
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
      <ScenarioHeader scenario="J" title="8D / RCA" tech="Cypher 인시던트 + KB 유사 사례 → Haiku 5.5 tool-use 8단계 강제 → SSE 진행 스트림" />
      <div className="flex-1 mx-auto max-w-4xl w-full px-6 py-6">
        {!streaming && phases.length === 0 && (
          <div className="mb-6">
            <div className="label mb-2">인시던트 선택</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {EIGHTD_INCIDENTS.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={streaming}
                  onClick={() => { setActive(p.persona); setIncidentId(p.incidentId); runEightD(p.incidentId); }}
                  className="chip"
                >
                  <span className="part-tag shrink-0">{p.incidentId}</span>
                  <span className="flex-1 min-w-0">{p.label}</span>
                  <span className="tag">{PERSONA_LABEL[p.persona]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex gap-2 mb-4">
          <input
            ref={inputRef}
            className="field flex-1 font-mono"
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
              className="btn btn-danger"
            >
              <Square strokeWidth={1.5} aria-hidden />
              중단
            </button>
          ) : (
            <button key="run" type="submit" className="btn btn-primary">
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
            className="card p-4 mb-4"
          >
            <div data-testid="eight-d-run-status" className="flex items-center gap-2 text-xs text-ink-400 mb-3">
              <span className={`w-1.5 h-1.5 shrink-0 rounded-full ${RUN_STATUS_DOT[runStatus]}`} />
              {runStatus === "running" && `에이전트 진행 중 — ${phases.length}단계`}
              {runStatus === "stopped" && "중단됨 — 보고서가 생성되지 않았습니다"}
              {runStatus === "failed" && "실패"}
              {runStatus === "done" && (totalS != null ? `완료 — ${totalS.toFixed(1)}s` : "완료")}
            </div>
            <ol className="flex flex-wrap items-center gap-2">
              {phases.map((p, i) => {
                const meta = PHASE_META[p.name] ?? { label: p.label };
                // Server-emitted label wins over the static fallback so the
                // bedrock chip reflects the actual model (e.g. "Haiku 5.5
                // 8D 작성"), not the hardcoded one.
                const chipLabel = p.label || meta.label;
                return (
                  <li key={i} className="tag">
                    {/* Only a phase that is still running gets the live dot — not one cut
                        off by a stop / failure. */}
                    {!p.done && streaming && (
                      <span className="live-dot" aria-hidden />
                    )}
                    <span className="text-ink-500">{i + 1}.</span>
                    <span className="text-ink-100">{chipLabel}</span>
                    {p.done && p.duration != null && (
                      <span className="text-ink-500">{p.duration.toFixed(1)}s</span>
                    )}
                    {p.done && p.detail && <span className="text-ink-500">· {p.detail}</span>}
                  </li>
                );
              })}
              {streaming && (
                <li className="font-mono text-2xs text-ink-500">다음 단계…</li>
              )}
            </ol>
          </div>
        )}

        {error && (
          <div role="alert" className="notice notice-bad mb-4 flex items-start gap-2">
            <span className="font-medium">오류</span>
            <span className="flex-1">{error}</span>
          </div>
        )}

        {fallback && markdown && (
          <div className="notice notice-warn mb-4">
            Bedrock 응답 지연으로 결정론적 폴백 템플릿이 사용되었습니다. 실제 LLM 결과가 아닙니다.
          </div>
        )}

        {synthetic && !fallback && (
          <div className="notice notice-warn mb-4">
            Neptune에 해당 인시던트가 없어 데모용 메타데이터로 진행되었습니다.
          </div>
        )}

        {markdown && (
          <section>
            <div className="flex items-center justify-between gap-3 flex-wrap mb-2">
              <h2 className="label">8D 보고서</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={copyMarkdown}
                  className="btn btn-secondary btn-sm"
                  title="Markdown 복사"
                >
                  MD 복사
                </button>
                <button
                  type="button"
                  onClick={downloadMarkdown}
                  className="btn btn-secondary btn-sm"
                  title="Markdown 다운로드"
                >
                  MD 다운로드
                </button>
                <button
                  type="button"
                  onClick={downloadPdf}
                  disabled={exporting}
                  className="btn btn-secondary btn-sm"
                  title="PDF 다운로드 (A4, 8 D-section 카드 레이아웃)"
                >
                  {exporting ? "PDF 생성 중…" : "PDF 다운로드"}
                </button>
              </div>
            </div>
            <article className="card p-5">
              <MarkdownView text={markdown} className="text-ink-100" />
            </article>
          </section>
        )}
      </div>
    </div>
  );
}
