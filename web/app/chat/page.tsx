"use client";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Download, FileText, RotateCcw, Square } from "lucide-react";
import { chatStream } from "@/lib/api-client";
import { type AgentStep, answerText, applyStepEvent } from "@/lib/agent-steps";
import { type ChatTurn, historyFrom, isCompleteStop } from "@/lib/chat-history";
import { CHAT_MSG_MAX } from "@/lib/input-limits";
import { exportToPdf } from "@/lib/pdf-export";
import { useActivePersona } from "@/lib/persona-context";
import { sseErrorText, stopReasonNotice } from "@/lib/sse-events";
import type { Persona } from "@/lib/types";
import { AgentSteps } from "@/components/AgentSteps";
import { ScenarioHeader } from "@/components/ScenarioHeader";

type ChatMessage = {
  role: "user" | "assistant";
  /** Assistant: every text step joined (lib/agent-steps answerText) — history + MD/PDF export. */
  text: string;
  /** Assistant: notes / tool calls / answer in stream order. */
  steps?: AgentStep[];
  toolLogs?: { tool: string; input: unknown }[];
  /** Stream failure notice (`error` event / network drop) shown under the bubble. */
  error?: string;
  /** Stopped with end_turn — only such answers are replayed as context (lib/chat-history). */
  complete?: boolean;
  /** The user pressed 「중단」: the partial answer stays on screen but is never `complete`. */
  stopped?: boolean;
};
type Phase = { name: string; detail?: string };
type Sample = { label: string; persona: Persona };

const CHAT_SAMPLES: Sample[] = [
  { label: "AMZN-CMP-IC-00001 부품의 AEC-Q100 인증 상태 알려줘", persona: "engineer" },
  { label: "1차 협력사 중 OTD 95% 이상 + 단가 인하 가능 후보",   persona: "buyer" },
  { label: "INC-2026-0412 인시던트 8D 리포트 자동 작성",          persona: "quality" },
  { label: "IRA 2026 발효 시 MX→US lane 재라우팅 시뮬",            persona: "scm" },
  { label: "AMZN-PLANT-001 vibration 임계 초과 센서 + 정비 권고",  persona: "plant" },
  { label: "FC-BGA Gen5 솔더볼 균열 유사 사례 8D",                 persona: "quality" },
  { label: "AutoCockpit C7용 8\" QHD 디스플레이 후보 5개",          persona: "engineer" },
  { label: "EU 수출 100t 강재의 CBAM 부담액 추정",                 persona: "scm" },
  { label: "AMZN-CMP-IC-00001 EOL 대체품 + 단가 비교",              persona: "buyer" },
  { label: "REACH-SVHC 위반 위험 부품 100개",                      persona: "quality" },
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

// Phase chip palette — guardrail bookends + bedrock + per-tool stages.
// Unknown phases (e.g. dynamic tool names) fall through to slate.
const PHASE_META: Record<string, { label: string; tone: string }> = {
  "guardrail":     { label: "입력 가드레일",   tone: "border-rose-500/40   bg-rose-500/10   text-rose-200" },
  "guardrail-out": { label: "응답 가드레일",   tone: "border-rose-500/40   bg-rose-500/10   text-rose-200" },
  "bedrock":       { label: "Sonnet 5.5 추론", tone: "border-orange-500/40 bg-orange-500/10 text-orange-200" },
  "tool_use":      { label: "도구 사용",        tone: "border-cyan-500/40   bg-cyan-500/10   text-cyan-200" },
};

function phaseToneFor(name: string): { label: string; tone: string } {
  if (PHASE_META[name]) return PHASE_META[name];
  if (name.startsWith("tool:")) {
    return { label: name.replace("tool:", "🔧 "), tone: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200" };
  }
  return { label: name, tone: "border-slate-500/40 bg-slate-500/10 text-slate-200" };
}

function newSessionId(persona: Persona): string {
  return `mfg_${persona}_${(globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36))}`;
}

/** Apply `patch` to the trailing assistant placeholder (no-op otherwise). */
function patchLastAssistant(m: ChatMessage[], patch: (last: ChatMessage) => ChatMessage): ChatMessage[] {
  const last = m[m.length - 1];
  if (last?.role !== "assistant") return m;
  return [...m.slice(0, -1), patch(last)];
}

export default function ChatPage() {
  const { active, setActive, ownSwitches } = useActivePersona();
  const [sessionId, setSessionId] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [toolLog, setToolLog] = useState<{ tool: string; input: unknown }[]>([]);
  const [phases, setPhases] = useState<Phase[]>([]);
  const [followups, setFollowups] = useState<string[]>([]);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const cancelRef = useRef<(() => void) | null>(null);
  // Monotonic stream token. Every SSE callback compares against it, so events
  // from a cancelled / superseded stream (late deltas, followups) are dropped.
  const streamIdRef = useRef(0);
  // Sample chip for ANOTHER persona: sent only after the persona effect below
  // has reset the session, so it runs under the new persona + session id.
  const queuedRef = useRef<{ text: string; persona: Persona } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Set by 「중단」: once the input is enabled again, focus moves there (the
  // stop button the user just pressed is replaced by the send button).
  const refocusRef = useRef(false);

  function abortStream() {
    streamIdRef.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
  }

  // A persona switch made here → new session + clean slate so the user sees an
  // honest restart (sample prompts re-appear, no stale followups carrying over).
  // Cleanup cancels the in-flight stream on that switch AND on unmount. A switch
  // followed from another document (Manny's chips, another tab) moves `active`
  // but not `ownSwitches`: the conversation and an answer still streaming stay,
  // and the next question goes out under the new persona.
  useEffect(() => {
    const sid = newSessionId(active);
    setSessionId(sid);
    setMessages([]);
    setToolLog([]);
    setPhases([]);
    setFollowups([]);
    setStreaming(false);
    const queued = queuedRef.current;
    queuedRef.current = null;
    // A new persona starts a new conversation — no history carries over.
    if (queued && queued.persona === active) startStream(queued.text, active, sid, []);
    return abortStream;
    // startStream only touches refs, state setters and its arguments;
    // re-running on its identity would reset the session on every render.
    // `active` is read, not watched — watching it would reset on remote switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownSwitches]);

  // Auto-scroll to bottom as new tokens arrive
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    if (streaming || !refocusRef.current) return;
    refocusRef.current = false;
    inputRef.current?.focus();
  }, [streaming]);

  function sendMessage(text: string) {
    startStream(text, active, sessionId, historyFrom(messages));
  }

  /** "새 대화" — drop the conversation context without switching persona. */
  function resetConversation() {
    abortStream();
    setStreaming(false);
    setMessages([]);
    setToolLog([]);
    setPhases([]);
    setFollowups([]);
    setSessionId(newSessionId(active));
  }

  /** 「중단」 — cancel the in-flight answer and keep what already arrived.
   *  abortStream() bumps the stream token, so the `stop(aborted)` that the
   *  cancelled stream still delivers (and any late delta) is dropped; the turn
   *  is closed here instead. It never becomes `complete`, so historyFrom()
   *  leaves it out of the context of later questions. */
  function stopStream() {
    if (!cancelRef.current) return;
    abortStream();
    refocusRef.current = true;
    setStreaming(false);
    setMessages((m) => patchLastAssistant(m, (last) => {
      // Closes a tool card that was still running (no spinner left behind).
      const steps = applyStepEvent(last.steps ?? [], { type: "stop", reason: "aborted" });
      return { ...last, steps, text: answerText(steps), stopped: true };
    }));
  }

  function sendSample(p: Sample) {
    if (p.persona === active) {
      sendMessage(p.label);
      return;
    }
    queuedRef.current = { text: p.label, persona: p.persona };
    setActive(p.persona);
  }

  function startStream(text: string, persona: Persona, sid: string, history: ChatTurn[]) {
    const trimmed = text.trim();
    if (!trimmed || cancelRef.current) return;
    const streamId = ++streamIdRef.current;
    const userMsg: ChatMessage = { role: "user", text: trimmed };
    setMessages((m) => [...m, userMsg, { role: "assistant", text: "", steps: [], toolLogs: [] }]);
    setInput("");
    setStreaming(true);
    setToolLog([]);
    setPhases([]);
    setFollowups([]);

    let steps: AgentStep[] = [];
    const sessionToolLogs: { tool: string; input: unknown }[] = [];

    cancelRef.current = chatStream(trimmed, sid, persona, (event) => {
      if (streamIdRef.current !== streamId) return; // superseded / cancelled
      const ev = event as { type: string; [k: string]: unknown };

      const nextSteps = applyStepEvent(steps, ev);
      if (nextSteps !== steps) {
        steps = nextSteps;
        setMessages((m) => patchLastAssistant(m, (last) => ({
          ...last, steps, text: answerText(steps), toolLogs: [...sessionToolLogs],
        })));
      }

      // Map MFG event vocabulary → retail-style phase chips + tool log
      if (ev.type === "guardrail") {
        const name = String(ev.name ?? "");
        const phaseName = name === "output_check" ? "guardrail-out" : "guardrail";
        const detail = String(ev.result ?? ev.content ?? "");
        setPhases((p) => [...p, { name: phaseName, detail: detail.slice(0, 60) }]);
      } else if (ev.type === "phase") {
        const phaseName = String(ev.phase ?? "");
        if (phaseName === "thinking") setPhases((p) => [...p, { name: "bedrock" }]);
        else if (phaseName === "tool_use") setPhases((p) => [...p, { name: "tool_use" }]);
        else setPhases((p) => [...p, { name: phaseName }]);
      } else if (ev.type === "tool_call") {
        const tool = String(ev.name ?? "");
        const input = ev.args ?? {};
        setPhases((p) => [...p, { name: `tool:${tool}` }]);
        sessionToolLogs.push({ tool, input });
        setToolLog((logs) => [...logs, { tool, input }]);
        setMessages((m) => patchLastAssistant(m, (last) => ({ ...last, toolLogs: [...sessionToolLogs] })));
      } else if (ev.type === "tool_result") {
        // Update last phase chip's detail with concise result hint
        const result = ev.result;
        const hint = typeof result === "object" && result !== null
          ? `${Object.keys(result).slice(0, 3).join(",")} ✓`
          : "✓";
        setPhases((p) => {
          if (p.length === 0) return p;
          const last = p[p.length - 1];
          return [...p.slice(0, -1), { ...last, detail: hint }];
        });
      } else if (ev.type === "suggested_followups") {
        const items = Array.isArray(ev.items) ? (ev.items as unknown[]).map(String) : [];
        setFollowups(items.slice(0, 3));
      } else if (ev.type === "error") {
        const msg = sseErrorText(ev);
        setMessages((m) => patchLastAssistant(m, (last) => ({
          ...last, error: last.error ? `${last.error}\n${msg}` : msg,
        })));
      } else if (ev.type === "stop" || ev.type === "done") {
        const notice = stopReasonNotice(ev.reason);
        if (notice) {
          setMessages((m) => patchLastAssistant(m, (last) => ({ ...last, error: last.error ?? notice })));
        }
        if (isCompleteStop(ev.reason)) {
          setMessages((m) => patchLastAssistant(m, (last) => ({ ...last, complete: true })));
        }
        cancelRef.current = null;
        setStreaming(false);
      }
    }, history);
  }

  // ─── Export helpers ────────────────────────────────────────────────────

  function buildMarkdown(): string {
    const stamp = new Date().toISOString().replace("T", " ").slice(0, 19);
    const lines: string[] = [
      `# 대화형 에이전트 대화 기록 (MFG)`,
      ``,
      `- 세션: \`${sessionId}\``,
      `- 페르소나: ${PERSONA_LABEL[active]}`,
      `- 추출: ${stamp}`,
      `- 메시지 수: ${messages.length}`,
      ``,
      `---`,
      ``,
    ];
    messages.forEach((m, i) => {
      lines.push(`## ${i + 1}. ${m.role === "user" ? "사용자" : "에이전트"}`);
      lines.push("");
      lines.push(m.text || (m.error ? `> ⚠️ ${m.error}` : m.stopped ? "" : "_(빈 메시지)_"));
      lines.push("");
      if (m.stopped) {
        lines.push("_(사용자가 응답을 중단함)_");
        lines.push("");
      }
      if (m.role === "assistant" && m.toolLogs && m.toolLogs.length > 0) {
        lines.push(`<details><summary>도구 호출 ${m.toolLogs.length}건</summary>`);
        lines.push("");
        m.toolLogs.forEach((t) => {
          lines.push(`- **${t.tool}** \`${JSON.stringify(t.input)}\``);
        });
        lines.push("");
        lines.push(`</details>`);
        lines.push("");
      }
    });
    return lines.join("\n");
  }

  function downloadMarkdown() {
    if (messages.length === 0) return;
    const md = buildMarkdown();
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mfg-chat-${sessionId.replace(/^mfg_/, "")}-${Date.now()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function downloadPdf() {
    if (messages.length === 0 || exporting) return;
    setExportError(null);
    const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
    const sections = messages.map((m, i) => {
      const isUser = m.role === "user";
      const toolFooter =
        !isUser && m.toolLogs && m.toolLogs.length > 0
          ? `도구 호출 ${m.toolLogs.length}건: ` +
            m.toolLogs.map((t) => `${t.tool}(${JSON.stringify(t.input)})`).join(" · ")
          : undefined;
      return {
        badge: `${i + 1}.`,
        title: isUser ? "사용자" : "에이전트",
        body: [m.text || m.error || (m.stopped ? "" : "(빈 메시지)"), m.stopped ? "(사용자가 응답을 중단함)" : ""]
          .filter(Boolean).join("\n\n"),
        footer: toolFooter,
        accentColor: isUser ? "#3b82f6" : "#10b981",
      };
    });

    setExporting(true);
    try {
      await exportToPdf({
        title: `MFG 대화 기록 — ${sessionId}`,
        meta: `${PERSONA_LABEL[active]} · 추출 ${stamp} · 메시지 ${messages.length}`,
        sections,
        footer: `Ontology MFG · 대화형 에이전트 로그 · 합성 데이터 · 생성: ${stamp}`,
        filename: `mfg-chat-${sessionId.replace(/^mfg_/, "")}-${Date.now()}`,
      });
    } catch (e) {
      console.error("chat PDF export failed:", e);
      setExportError(`PDF 생성 실패 — ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  }

  const contextPairs = historyFrom(messages).length / 2;

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader
        scenario="B"
        title="대화형 에이전트"
        tech="Bedrock Converse (Sonnet 5.5) 멀티턴 + Tool-use (search·neptune·kb·compliance·memory) + Guardrails 4토픽 → SSE"
      />

      <div className="flex-1 mx-auto max-w-7xl w-full px-6 py-6 grid lg:grid-cols-[1fr_360px] gap-6">
        {/* ═══ Left: chat column ═══ */}
        <section className="flex flex-col h-[calc(100vh-160px)]">
          <div className="flex items-start gap-3">
            <div className="flex-1">
              <h1 className="text-2xl font-bold text-ink-50">시나리오 B · 대화형 에이전트</h1>
              <p className="text-sm text-ink-400 mb-4">
                Bedrock Converse tool-use (Sonnet 5.5) — 이전 대화를 맥락으로 이어서 답합니다. 우측 패널에 도구 호출이 실시간 표시됩니다.
              </p>
            </div>
            {messages.length > 0 && (
              <div className="flex items-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={resetConversation}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-ink-700 text-ink-300 hover:border-accent-500 hover:text-accent-300 transition"
                  title="대화 맥락을 지우고 새로 시작"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> 새 대화
                </button>
                <button
                  type="button"
                  onClick={downloadMarkdown}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-ink-700 text-ink-300 hover:border-accent-500 hover:text-accent-300 transition"
                  title="대화 기록을 .md 파일로 다운로드"
                >
                  <FileText className="w-3.5 h-3.5" /> MD
                </button>
                <button
                  type="button"
                  onClick={downloadPdf}
                  disabled={exporting}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-ink-700 text-ink-300 hover:border-accent-500 hover:text-accent-300 transition disabled:opacity-50"
                  title="대화 기록을 .pdf 파일로 다운로드"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            )}
          </div>

          {exportError && (
            <div role="alert" className="mb-3 p-2.5 rounded-md bg-red-500/10 text-red-300 border border-red-500/30 text-xs">
              {exportError}
            </div>
          )}

          {/* Input form — pinned to top so layout matches search/insights pages */}
          <form
            onSubmit={(e) => { e.preventDefault(); sendMessage(input); }}
            className="flex gap-2 mb-3"
          >
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={streaming}
              maxLength={CHAT_MSG_MAX}
              aria-label="에이전트에게 보낼 질문"
              placeholder={`${PERSONA_LABEL[active]} 페르소나로 질문하기...`}
              className="flex-1 rounded-lg border border-ink-700 bg-ink-900 px-4 py-2 text-sm text-ink-100 outline-hidden focus:ring-2 focus:ring-accent-500 placeholder:text-ink-500 disabled:opacity-50"
            />
            {/* Distinct keys: without them React reuses the one <button> and flips its type to
                "submit" inside the click, so the browser would submit the form on 「중단」. */}
            {streaming ? (
              <button
                key="stop"
                type="button"
                onClick={stopStream}
                title="응답 생성을 중단합니다. 지금까지 받은 내용은 남습니다."
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg border border-red-500/40 bg-red-500/10 text-red-200 font-semibold hover:bg-red-500/20 transition"
              >
                <Square className="w-3.5 h-3.5" aria-hidden /> 중단
              </button>
            ) : (
              <button
                key="send"
                type="submit"
                disabled={!input.trim()}
                className="px-5 py-2 rounded-lg bg-accent-500 text-ink-950 font-semibold disabled:bg-ink-700 disabled:text-ink-400 hover:bg-accent-400 transition"
              >
                전송
              </button>
            )}
          </form>
          {contextPairs > 0 && (
            <p className="-mt-1 mb-3 text-[11px] text-ink-500" data-testid="chat-context-hint">
              이전 대화 {contextPairs}개를 맥락으로 이어서 답합니다 · 「새 대화」로 초기화
            </p>
          )}

          {/* Streaming phase strip */}
          {(streaming || phases.length > 0) && (
            <div className="mb-4 rounded-lg border border-ink-700 bg-ink-900 p-3">
              <div className="text-[10px] uppercase tracking-wider text-ink-400 font-semibold mb-2 flex items-center gap-2">
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${streaming ? "bg-orange-500 animate-pulse-soft" : "bg-ink-500"}`} />
                {streaming ? "에이전트 진행 중" : "에이전트 단계"} — {phases.length}단계
              </div>
              <ol className="flex flex-wrap items-center gap-2">
                {phases.map((p, i) => {
                  const meta = phaseToneFor(p.name);
                  return (
                    <li
                      key={i}
                      className={`flex items-center gap-1.5 text-[11px] font-mono px-2 py-1 rounded-sm border ${meta.tone}`}
                    >
                      <span className="text-[9px] opacity-60">{i + 1}.</span>
                      <span className="font-semibold">{meta.label}</span>
                      {p.detail && <span className="opacity-70">— {p.detail}</span>}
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

          {/* Suggested prompts — visible only on empty state */}
          {messages.length === 0 && (
            <div className="mb-5">
              <div className="text-xs uppercase tracking-wider text-ink-400 font-semibold mb-2">
                추천 질문 — 클릭하면 바로 전송됩니다
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                {CHAT_SAMPLES.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={streaming}
                    onClick={() => sendSample(p)}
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

          {/* Chat history */}
          <div
            ref={scrollRef}
            role="log"
            aria-live="polite"
            aria-busy={streaming}
            aria-label="대화 내용"
            className="flex-1 overflow-y-auto space-y-4 pr-2"
          >
            {messages.map((m, i) => (
              <div
                key={i}
                className={`p-3 rounded-lg ${
                  m.role === "user"
                    ? "bg-accent-500/10 border border-accent-500/30 ml-12"
                    : "bg-ink-800 border border-ink-700 mr-12"
                }`}
              >
                <div className="text-xs font-semibold mb-1 text-ink-400">
                  {m.role === "user" ? "사용자" : "에이전트"}
                </div>
                {m.role === "user"
                  ? <p className="text-sm whitespace-pre-wrap leading-relaxed text-ink-100">{m.text}</p>
                  : <AgentSteps steps={m.steps ?? []} streaming={streaming && !m.error && i === messages.length - 1} />}
                {m.error && (
                  <div role="alert" className="mt-2 flex items-start gap-1.5 text-xs rounded-sm border border-red-500/30 bg-red-500/10 text-red-300 px-2.5 py-1.5 whitespace-pre-wrap">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{m.error}</span>
                  </div>
                )}
                {m.stopped && (
                  <div data-testid="chat-stopped" className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-400">
                    <Square className="w-3 h-3 shrink-0" aria-hidden />
                    <span>중단됨 (이후 질문의 맥락에서 제외)</span>
                  </div>
                )}
              </div>
            ))}

            {/* Suggested follow-up chips — only after the stream completes and
                the model returned 1–3 items. Click sends as the next turn. */}
            {!streaming && followups.length > 0 && (
              <div className="mr-12 pl-1">
                <div className="text-[10px] uppercase tracking-wider text-ink-400 font-semibold mb-2">
                  이어서 물어볼 만한 질문
                </div>
                <div className="flex flex-wrap gap-2">
                  {followups.map((q, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="text-left text-xs px-3 py-1.5 rounded-full border border-accent-500/40 bg-accent-500/10 text-accent-200 hover:border-accent-400 hover:bg-accent-500/20 transition"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* ═══ Right: tool log ═══ */}
        <aside className="border-l border-ink-700 pl-4 lg:h-[calc(100vh-160px)] lg:overflow-y-auto">
          <h2 className="text-sm font-semibold mb-3 text-ink-100">도구 호출 로그</h2>
          {toolLog.length === 0 && (
            <p className="text-xs text-ink-500 italic">아직 도구 호출이 없습니다.</p>
          )}
          <ul className="space-y-2">
            {toolLog.map((t, i) => (
              <li
                key={i}
                className="p-2 rounded-sm border border-ink-700 bg-ink-900"
              >
                <div className="font-mono text-xs text-accent-300">{t.tool}</div>
                <pre className="text-xs text-ink-400 overflow-x-auto whitespace-pre-wrap break-all mt-1">
                  {JSON.stringify(t.input, null, 2)}
                </pre>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
