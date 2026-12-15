"use client";
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Download, FileText, RotateCcw, Square } from "lucide-react";
import { chatStream } from "@/lib/api-client";
import { type AgentStep, type ToolStatus, type ToolStep, answerText, applyStepEvent } from "@/lib/agent-steps";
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
  // Answered from the metric store (metric_search, then metric_run on incidents_by_severity).
  { label: "AMZN-PLANT-001 공장의 품질 인시던트 수는?",            persona: "quality" },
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

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

// Phase chip labels — guardrail bookends + bedrock + per-tool stages. Unknown
// phases (e.g. dynamic tool names) show their own name.
const PHASE_LABEL: Record<string, string> = {
  "guardrail":     "입력 가드레일",
  "guardrail-out": "응답 가드레일",
  "bedrock":       "Sonnet 5.5 추론",
  "tool_use":      "도구 사용",
};

function phaseLabel(name: string): string {
  if (PHASE_LABEL[name]) return PHASE_LABEL[name];
  return name.startsWith("tool:") ? name.replace("tool:", "") : name;
}

// Tool log status. Only a failed call takes a colour; a running one gets the live dot.
const TOOL_STATUS: Record<ToolStatus, { label: string; className: string }> = {
  running: { label: "실행 중", className: "badge" },
  done:    { label: "완료",    className: "badge" },
  error:   { label: "오류",    className: "badge badge-bad" },
};

function newSessionId(persona: Persona): string {
  return `mfg_${persona}_${(globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36))}`;
}

/** Status of each logged call, read from the tool steps of the same turn —
 *  lib/agent-steps keeps them in call order and skips a call without a name. */
function toolLogStatuses(toolLog: { tool: string }[], turn: ChatMessage | undefined): (ToolStatus | undefined)[] {
  const steps = (turn?.role === "assistant" ? turn.steps ?? [] : [])
    .filter((st): st is ToolStep => st.kind === "tool");
  let at = 0;
  return toolLog.map((t) => (t.tool ? steps[at++]?.status : undefined));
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
        const keys = typeof result === "object" && result !== null
          ? Object.keys(result).slice(0, 3).join(", ")
          : "";
        const hint = keys || "완료";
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
      lines.push(m.text || (m.error ? `> 오류: ${m.error}` : m.stopped ? "" : "(빈 메시지)"));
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

  const toolStatuses = toolLogStatuses(toolLog, messages[messages.length - 1]);

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader
        scenario="B"
        title="대화형 에이전트"
        tech="Bedrock Converse (Sonnet 5.5) 멀티턴 + Tool-use (search·neptune·kb·compliance·memory) + Guardrails 4토픽 → SSE"
      />

      <div className="flex-1 mx-auto max-w-7xl w-full px-6 py-6 grid lg:grid-cols-[1fr_360px] gap-6">
        {/* ═══ Left: chat column ═══ */}
        <section className="flex flex-col gap-4 h-[calc(100vh-160px)]">
          <div className="flex items-center gap-3 min-h-8">
            <p className="flex-1 min-w-0 text-sm text-ink-400">
              이전 대화를 맥락으로 이어서 답합니다. 우측 패널에 도구 호출이 실시간 표시됩니다.
            </p>
            {messages.length > 0 && (
              <div className="shrink-0 flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetConversation}
                  className="btn btn-secondary btn-sm"
                  title="대화 맥락을 지우고 새로 시작"
                >
                  <RotateCcw strokeWidth={1.5} aria-hidden /> 새 대화
                </button>
                <button
                  type="button"
                  onClick={downloadMarkdown}
                  className="btn btn-secondary btn-sm"
                  title="대화 기록을 .md 파일로 다운로드"
                >
                  <FileText strokeWidth={1.5} aria-hidden /> MD
                </button>
                <button
                  type="button"
                  onClick={downloadPdf}
                  disabled={exporting}
                  className="btn btn-secondary btn-sm"
                  title="대화 기록을 .pdf 파일로 다운로드"
                >
                  <Download strokeWidth={1.5} aria-hidden /> PDF
                </button>
              </div>
            )}
          </div>

          {exportError && (
            <div role="alert" className="notice notice-bad">
              {exportError}
            </div>
          )}

          {/* Input form — pinned to top so layout matches search/insights pages */}
          <div>
            <form
              onSubmit={(e) => { e.preventDefault(); sendMessage(input); }}
              className="flex gap-2"
            >
              <input
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={streaming}
                maxLength={CHAT_MSG_MAX}
                aria-label="에이전트에게 보낼 질문"
                placeholder={`${PERSONA_LABEL[active]} 페르소나로 질문하기`}
                className="field flex-1 min-w-0"
              />
              {/* Distinct keys: without them React reuses the one <button> and flips its type to
                  "submit" inside the click, so the browser would submit the form on 「중단」. */}
              {streaming ? (
                <button
                  key="stop"
                  type="button"
                  onClick={stopStream}
                  title="응답 생성을 중단합니다. 지금까지 받은 내용은 남습니다."
                  className="btn btn-danger"
                >
                  <Square strokeWidth={1.5} aria-hidden /> 중단
                </button>
              ) : (
                <button
                  key="send"
                  type="submit"
                  disabled={!input.trim()}
                  className="btn btn-primary"
                >
                  전송
                </button>
              )}
            </form>
            {contextPairs > 0 && (
              <p className="mt-2 text-2xs text-ink-500" data-testid="chat-context-hint">
                이전 대화 {contextPairs}개를 맥락으로 이어서 답합니다 · 「새 대화」로 초기화
              </p>
            )}
          </div>

          {/* Streaming phase strip */}
          {(streaming || phases.length > 0) && (
            <div className="card p-4">
              <div className="mb-2 flex items-center gap-2 text-xs text-ink-400">
                <span>{streaming ? "에이전트 진행 중" : "에이전트 단계"}</span>
                <span className="font-mono text-2xs text-ink-500">{phases.length}단계</span>
              </div>
              <ol className="flex flex-wrap items-center gap-2">
                {phases.map((p, i) => {
                  // Phases arrive as they start, so the last one is the one running.
                  const live = streaming && i === phases.length - 1;
                  return (
                    <li key={i} className="tag max-w-full">
                      {live ? (
                        <span className="live-dot" aria-hidden />
                      ) : (
                        <Check className="w-3 h-3 shrink-0 text-ink-500" strokeWidth={1.5} aria-hidden />
                      )}
                      <span className="text-ink-500">{i + 1}</span>
                      <span className="text-ink-100">{phaseLabel(p.name)}</span>
                      {p.detail && <span className="min-w-0 truncate">{p.detail}</span>}
                    </li>
                  );
                })}
                {streaming && (
                  <li className="tag text-ink-500">
                    다음 단계…
                  </li>
                )}
              </ol>
            </div>
          )}

          {/* Suggested prompts — visible only on empty state */}
          {messages.length === 0 && (
            <div>
              <div className="label mb-2">추천 질문</div>
              <div className="grid sm:grid-cols-2 gap-2">
                {CHAT_SAMPLES.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={streaming}
                    onClick={() => sendSample(p)}
                    className="chip"
                  >
                    <span className="flex-1 min-w-0">{p.label}</span>
                    <span className="tag">{PERSONA_LABEL[p.persona]}</span>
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
            className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-2"
          >
            {messages.map((m, i) => (
              <div
                key={i}
                className={`p-4 rounded-lg border border-ink-700 ${
                  m.role === "user" ? "ml-12 bg-ink-800" : "mr-12 bg-ink-900"
                }`}
              >
                <div className="label mb-2">
                  {m.role === "user" ? "사용자" : "에이전트"}
                </div>
                {m.role === "user"
                  ? <p className="text-sm whitespace-pre-wrap leading-relaxed text-ink-100">{m.text}</p>
                  : <AgentSteps steps={m.steps ?? []} streaming={streaming && !m.error && i === messages.length - 1} />}
                {m.error && (
                  <div role="alert" className="notice notice-bad mt-2 flex items-start gap-2 whitespace-pre-wrap">
                    <AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden />
                    <span>{m.error}</span>
                  </div>
                )}
                {m.stopped && (
                  <div data-testid="chat-stopped" className="mt-2 flex items-center gap-2 text-xs text-ink-500">
                    <Square className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden />
                    <span>중단됨 (이후 질문의 맥락에서 제외)</span>
                  </div>
                )}
              </div>
            ))}

            {/* Suggested follow-up chips — only after the stream completes and
                the model returned 1–3 items. Click sends as the next turn. */}
            {!streaming && followups.length > 0 && (
              <div className="mr-12">
                <div className="label mb-2">이어서 물어볼 만한 질문</div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {followups.map((q, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => sendMessage(q)}
                      className="chip"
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
        <aside className="card p-4 lg:h-[calc(100vh-160px)] lg:overflow-y-auto">
          <h2 className="text-sm font-medium mb-3 text-ink-100">도구 호출 로그</h2>
          {toolLog.length === 0 && (
            <p className="text-xs text-ink-500">아직 도구 호출이 없습니다.</p>
          )}
          <ul>
            {toolLog.map((t, i) => {
              const status = toolStatuses[i];
              return (
                <li key={i} className="py-3 border-t border-ink-700 first:border-t-0 first:pt-0 last:pb-0">
                  <div className="flex items-center gap-2">
                    <span className="flex-1 min-w-0 truncate font-mono text-xs text-ink-100">{t.tool}</span>
                    {status && (
                      <span className={TOOL_STATUS[status].className}>
                        {status === "running" && (
                          <span className="live-dot" aria-hidden />
                        )}
                        {TOOL_STATUS[status].label}
                      </span>
                    )}
                  </div>
                  <pre className="mt-2 font-mono text-2xs text-ink-400 overflow-x-auto whitespace-pre-wrap break-all">
                    {JSON.stringify(t.input, null, 2)}
                  </pre>
                </li>
              );
            })}
          </ul>
        </aside>
      </div>
    </div>
  );
}
