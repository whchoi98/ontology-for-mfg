'use client';

/** /manny — Manny chat-only popup page.
 *
 *  This route is the chat surface loaded into the popup window
 *  (Firefox/Safari) or in-page iframe modal (Chrome) opened by the
 *  global `FloatingChat` launcher. LayoutShell suppresses the sidebar /
 *  top bar / launcher on this path so the popup window is a clean
 *  full-bleed chat experience.
 *
 *  Reuses the same /api/chat backend as the /chat page — same SSE event
 *  vocabulary, same tool-use loop, same v0.5.3 suggested_followups chips.
 *  Differs from /chat by being chrome-less and persona-switcher-equipped
 *  (since there's no global PersonaSwitch in the popup shell).
 */
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bot, RotateCcw, Square } from 'lucide-react';
import { chatStream } from '@/lib/api-client';
import { type AgentStep, answerText, applyStepEvent } from '@/lib/agent-steps';
import { historyFrom, isCompleteStop } from '@/lib/chat-history';
import { CHAT_MSG_MAX } from '@/lib/input-limits';
import { AgentSteps } from '@/components/AgentSteps';
import { useActivePersona } from '@/lib/persona-context';
import { MANNY_CLOSE_MESSAGE } from '@/lib/manny-bridge';
import { sseErrorText, stopReasonNotice } from '@/lib/sse-events';
import type { Persona } from '@/lib/types';

const PERSONA_LABEL: Record<Persona, string> = {
  buyer: '구매', engineer: 'R&D', quality: '품질', scm: 'SCM', plant: '생산',
};

const SAMPLE_QUERIES_BY_PERSONA: Record<Persona, string[]> = {
  buyer: [
    '1차 협력사 중 OTD 95% 이상 + 단가 인하 가능 후보',
    'AMZN-CMP-IC-00001 EOL 대체품 + 단가 비교',
    '리드타임 8주 이하 + MOQ 1k 이하 협력사 추천',
    'AEC-Q100 인증 + 동등 패키지 Tier-1 후보 5개',
    '이번 분기 단가 인하 협상 우선순위 부품 10개',
  ],
  engineer: [
    'AutoCockpit C7용 8" QHD 디스플레이 후보 5개',
    'AMZN-CMP-IC-00001 부품의 AEC-Q100 인증 상태',
    'FC-BGA Gen5 솔더볼 균열 유사 사례 8D',
    '차량용 -40°C BGA 패키지 동등품 검색',
    'JEDEC JESD22 신뢰성 시험 기준 부품 매핑',
  ],
  quality: [
    'AMZN-PLANT-001 공장의 품질 인시던트 수는?',
    'INC-2026-0412 인시던트 8D 리포트 자동 작성',
    'REACH-SVHC 위반 위험 부품 100개',
    '최근 30일 부적합 발생 Top 5 협력사',
    'IATF 16949 audit finding 미해결 항목',
    'RoHS 6대 물질 검출 부품 리스트',
  ],
  scm: [
    'IRA 2026 발효 시 MX→US lane 재라우팅 시뮬',
    'EU 수출 100t 강재의 CBAM 부담액 추정',
    'USMCA 75% 원산지 룰 충족 부품 비율',
    'FEoC 위험국 경유 lane 식별',
    '상하이 봉쇄 시나리오 대체 lane ETA 비교',
  ],
  plant: [
    'AMZN-PLANT-001 vibration 임계 초과 센서 + 정비 권고',
    '최근 7일 MTBF 하락 라인 식별',
    'OEE 75% 미만 라인의 root cause',
    'PdM 알람 발생 후 24h 내 정비된 비율',
    '온도 센서 이상치 패턴 분석',
  ],
};

type ChatMessage = {
  role: 'user' | 'assistant';
  /** Assistant: every text step joined (lib/agent-steps answerText) — what history replays. */
  text: string;
  /** Assistant: notes / tool calls / answer in stream order. */
  steps?: AgentStep[];
  /** Stream failure notice (`error` event / network drop). */
  error?: string;
  /** Stopped with end_turn — only such answers are replayed as context (lib/chat-history). */
  complete?: boolean;
  /** The user pressed 「중단」: the partial answer stays on screen but is never `complete`. */
  stopped?: boolean;
};

function newSessionId(persona: Persona): string {
  return `mfg_manny_${persona}_${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`;
}

/** Apply `patch` to the trailing assistant placeholder (no-op otherwise). */
function patchLastAssistant(m: ChatMessage[], patch: (last: ChatMessage) => ChatMessage): ChatMessage[] {
  const last = m[m.length - 1];
  if (last?.role !== 'assistant') return m;
  return [...m.slice(0, -1), patch(last)];
}

export default function MannyPopupPage() {
  const { active, setActive, ownSwitches } = useActivePersona();
  const [sessionId, setSessionId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [followups, setFollowups] = useState<string[]>([]);
  const cancelRef = useRef<(() => void) | null>(null);
  // Monotonic stream token — callbacks of a cancelled / superseded stream
  // compare against it and become no-ops (no late deltas or followups).
  const streamIdRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Set by 「중단」: once the input is enabled again, focus moves back to it.
  const refocusRef = useRef(false);

  function abortStream() {
    streamIdRef.current += 1;
    cancelRef.current?.();
    cancelRef.current = null;
  }

  // A persona switch made here → fresh session. Cleanup cancels the in-flight
  // stream on that switch and on unmount. A switch followed from another
  // document (the page behind this modal, another tab) moves `active` but not
  // `ownSwitches`: the conversation and an answer still streaming stay, and the
  // next question goes out under the new persona.
  useEffect(() => {
    setSessionId(newSessionId(active));
    setMessages([]);
    setFollowups([]);
    setStreaming(false);
    return abortStream;
    // `active` is read, not watched — watching it would reset on remote switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownSwitches]);

  // Inside FloatingChat's iframe modal focus stays in this document, so the
  // parent never sees ESC — forward it (same-origin only, ADR-010).
  useEffect(() => {
    if (window.parent === window) return; // standalone popup window
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        window.parent.postMessage({ type: MANNY_CLOSE_MESSAGE }, window.location.origin);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, streaming]);

  useEffect(() => {
    if (streaming || !refocusRef.current) return;
    refocusRef.current = false;
    inputRef.current?.focus();
  }, [streaming]);

  function send(text: string) {
    const t = text.trim();
    if (!t || cancelRef.current) return;
    const streamId = ++streamIdRef.current;
    const history = historyFrom(messages); // completed turns before this question
    setMessages((m) => [...m, { role: 'user', text: t }, { role: 'assistant', text: '', steps: [] }]);
    setInput('');
    setStreaming(true);
    setFollowups([]);

    let steps: AgentStep[] = [];

    cancelRef.current = chatStream(t, sessionId, active, (event) => {
      if (streamIdRef.current !== streamId) return; // superseded / cancelled
      const ev = event as { type: string; [k: string]: unknown };
      const next = applyStepEvent(steps, ev);
      if (next !== steps) {
        steps = next;
        setMessages((m) => patchLastAssistant(m, (last) => ({ ...last, steps, text: answerText(steps) })));
      }
      if (ev.type === 'suggested_followups') {
        const items = Array.isArray(ev.items) ? (ev.items as unknown[]).map(String) : [];
        setFollowups(items.slice(0, 3));
      } else if (ev.type === 'error') {
        const msg = sseErrorText(ev);
        setMessages((m) => patchLastAssistant(m, (last) => ({
          ...last, error: last.error ? `${last.error}\n${msg}` : msg,
        })));
      } else if (ev.type === 'stop' || ev.type === 'done') {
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

  /** 「중단」 — cancel the in-flight answer and keep what already arrived.
   *  abortStream() bumps the stream token, so the cancelled stream's own
   *  `stop(aborted)` and any late delta are dropped; the turn is closed here.
   *  It never becomes `complete`, so later questions don't replay it. */
  function stopStream() {
    if (!cancelRef.current) return;
    abortStream();
    refocusRef.current = true;
    setStreaming(false);
    setMessages((m) => patchLastAssistant(m, (last) => {
      const steps = applyStepEvent(last.steps ?? [], { type: 'stop', reason: 'aborted' });
      return { ...last, steps, text: answerText(steps), stopped: true };
    }));
  }

  function reset() {
    abortStream();
    setStreaming(false);
    setMessages([]);
    setFollowups([]);
    setSessionId(newSessionId(active));
  }

  const personas: Persona[] = ['buyer', 'engineer', 'quality', 'scm', 'plant'];

  return (
    <div className="h-screen w-screen flex flex-col bg-ink-950">
      {/* Header — one 56px row, like PageHeader on the standard pages. */}
      <header className="h-14 shrink-0 flex items-center gap-3 px-4 border-b border-ink-700">
        <Bot className="w-4 h-4 shrink-0 text-ink-400" strokeWidth={1.5} aria-hidden />
        <div className="text-base font-medium text-ink-100 whitespace-nowrap">Manny</div>
        <p className="min-w-0 flex-1 truncate text-2xs text-ink-500">
          {PERSONA_LABEL[active]} 톤 · 도구 5개 · Sonnet 5.5
        </p>
        {messages.length > 0 && (
          <button
            type="button"
            onClick={reset}
            className="btn btn-ghost btn-sm shrink-0"
            title="대화 맥락을 지우고 새로 시작"
          >
            <RotateCcw strokeWidth={1.5} aria-hidden /> 새로
          </button>
        )}
      </header>

      {/* Persona switcher — popup has no global PersonaSwitch, so wire it here. */}
      <div className="h-11 shrink-0 flex items-center gap-2 px-4 border-b border-ink-700">
        <span className="label mr-1">부서</span>
        {personas.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setActive(p)}
            className={[
              'h-7 px-2 rounded-md border text-xs transition-colors',
              active === p
                ? 'bg-ink-800 text-ink-100 border-ink-600'
                : 'text-ink-400 border-ink-700 hover:border-ink-600 hover:text-ink-100',
            ].join(' ')}
          >
            {PERSONA_LABEL[p]}
          </button>
        ))}
      </div>

      {/* Message scroll */}
      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        aria-busy={streaming}
        aria-label="Manny 대화 내용"
        className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0"
      >
        {messages.length === 0 && (
          <div className="space-y-6">
            <div>
              <div className="text-lg font-medium text-ink-100">제조 온톨로지에 질문하기</div>
              <p className="mt-2 text-sm text-ink-400 leading-relaxed">
                22 클래스 제조 온톨로지 (BOM · 협력사 · 인증 · 8D · ESG) 위에서
                자연어로 물어보세요. 부서 페르소나 시점으로 분석해 드립니다.
                상단 부서 칩으로 어조와 KPI를 바꿀 수 있습니다.
              </p>
            </div>
            <div>
              <div className="label mb-2">추천 질문</div>
              <div className="grid sm:grid-cols-2 gap-2">
                {(SAMPLE_QUERIES_BY_PERSONA[active] ?? []).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => send(q)}
                    disabled={streaming}
                    className="chip"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {messages.map((m, i) => (
          <div
            key={i}
            className={[
              'p-3 rounded-lg border border-ink-700 text-sm leading-relaxed text-ink-100',
              m.role === 'user' ? 'ml-8 bg-ink-800' : 'bg-ink-900',
            ].join(' ')}
          >
            {m.role === 'user' ? (
              <span className="whitespace-pre-wrap">{m.text}</span>
            ) : (
              <AgentSteps
                steps={m.steps ?? []}
                streaming={streaming && !m.error && i === messages.length - 1}
              />
            )}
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
      </div>

      {/* Followup chips */}
      {followups.length > 0 && !streaming && (
        <div className="px-4 py-3 border-t border-ink-700 shrink-0">
          <div className="label mb-2">이어서 물어볼 만한 질문</div>
          <div className="grid sm:grid-cols-2 gap-2">
            {followups.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => send(q)}
                className="chip"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Input */}
      <form
        onSubmit={(e) => { e.preventDefault(); send(input); }}
        className="flex gap-2 px-4 py-3 border-t border-ink-700 shrink-0"
      >
        <input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming}
          maxLength={CHAT_MSG_MAX}
          aria-label="Manny에게 보낼 질문"
          placeholder="Manny에게 자연어로 질문하세요"
          className="field flex-1 min-w-0"
          autoFocus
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
            <Square strokeWidth={1.5} aria-hidden />
            중단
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
    </div>
  );
}
