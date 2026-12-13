import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PersonaProvider, useActivePersona } from "@/lib/persona-context";

type Ev = { type: string; [k: string]: unknown };
type Turn = { role: "user" | "assistant"; content: string };
type Stream = {
  msg: string; sessionId: string; persona: string;
  onEvent: (e: Ev) => void; cancel: ReturnType<typeof vi.fn>; history: Turn[];
};

const h = vi.hoisted(() => ({ streams: [] as Stream[], exportToPdf: vi.fn() }));

vi.mock("@/lib/pdf-export", () => ({ exportToPdf: h.exportToPdf }));

vi.mock("@/lib/api-client", () => ({
  chatStream: vi.fn((msg: string, sessionId: string, persona: string, onEvent: (e: Ev) => void,
    history: Turn[] = []) => {
    const cancel = vi.fn();
    h.streams.push({ msg, sessionId, persona, onEvent, cancel, history });
    return cancel;
  }),
}));

import ChatPage from "@/app/chat/page";

function PersonaFlip() {
  const { setActive } = useActivePersona();
  return <button type="button" onClick={() => setActive("plant")}>flip-persona</button>;
}

function renderChat() {
  return render(
    <PersonaProvider>
      <PersonaFlip />
      <ChatPage />
    </PersonaProvider>,
  );
}

const literal = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));

function emit(s: Stream, ev: Ev) {
  act(() => { s.onEvent(ev); });
}

const ENGINEER_SAMPLE = "AMZN-CMP-IC-00001 부품의 AEC-Q100 인증 상태 알려줘";
const BUYER_SAMPLE = "1차 협력사 중 OTD 95% 이상 + 단가 인하 가능 후보";

function questionBox() {
  return screen.getByPlaceholderText(/페르소나로 질문하기/) as HTMLInputElement;
}

function ask(text: string) {
  fireEvent.change(questionBox(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "전송" }));
  return h.streams[h.streams.length - 1];
}

/** What a persona switch in another same-origin document (the page behind the
 *  Manny modal, another tab) causes here. */
function switchPersonaElsewhere(persona: string) {
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key: "ontology-mfg.active-persona", newValue: persona }));
  });
}

beforeEach(() => {
  h.streams.length = 0;
  localStorage.clear();
});

describe("ChatPage", () => {
  it("sample chip for another persona streams under THAT persona and keeps the turn", () => {
    renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(ENGINEER_SAMPLE) }));

    expect(h.streams).toHaveLength(1);
    const s = h.streams[0];
    expect(s.persona).toBe("engineer");
    expect(s.sessionId).toMatch(/^mfg_engineer_/);

    emit(s, { type: "delta", text: "AEC-Q100 Grade 1 인증 유효" });
    expect(screen.getByText(ENGINEER_SAMPLE)).toBeTruthy();
    expect(screen.getByText("AEC-Q100 Grade 1 인증 유효")).toBeTruthy();

    emit(s, { type: "suggested_followups", items: ["만료일은?"] });
    emit(s, { type: "stop", reason: "end_turn" });
    expect(screen.getByRole("button", { name: "만료일은?" })).toBeTruthy();
  });

  it("switching persona mid-stream cancels the stream and drops its late events", () => {
    renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(BUYER_SAMPLE) }));
    const s = h.streams[0];
    expect(s.persona).toBe("buyer");
    // While streaming, the send button is replaced by the stop button.
    expect(screen.getByRole("button", { name: "중단" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "전송" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "flip-persona" }));
    expect(s.cancel).toHaveBeenCalled();
    // Streaming state is released immediately — the form is usable again.
    expect(screen.queryByRole("button", { name: "중단" })).toBeNull();
    expect((screen.getByPlaceholderText(/페르소나로 질문하기/) as HTMLInputElement).disabled).toBe(false);

    // Late events from the cancelled stream must not leak into the new session.
    emit(s, { type: "delta", text: "늦게 도착한 토큰" });
    emit(s, { type: "suggested_followups", items: ["이전 세션 칩"] });
    emit(s, { type: "stop", reason: "aborted" });
    expect(screen.queryByText("늦게 도착한 토큰")).toBeNull();
    expect(screen.queryByRole("button", { name: "이전 세션 칩" })).toBeNull();
  });

  it("a persona switch in another document keeps the conversation and the running answer", () => {
    renderChat();
    const s = ask("IC-00001 협력사는?");
    expect(s.persona).toBe("buyer");
    emit(s, { type: "delta", text: "SUP-0007" });

    switchPersonaElsewhere("quality");
    expect(s.cancel).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "중단" })).toBeTruthy(); // still streaming
    emit(s, { type: "delta", text: ", SUP-0019" });
    emit(s, { type: "stop", reason: "end_turn" });
    expect(screen.getByText(/SUP-0007, SUP-0019/)).toBeTruthy();

    // The next question continues the same conversation under the new persona.
    const next = ask("두 번째 협력사는?");
    expect(next.persona).toBe("quality");
    expect(next.sessionId).toBe(s.sessionId);
    expect(next.history).toEqual([
      { role: "user", content: "IC-00001 협력사는?" },
      { role: "assistant", content: "SUP-0007, SUP-0019" },
    ]);
  });

  it("limits the question to what the API accepts", () => {
    renderChat();
    expect(questionBox().maxLength).toBe(4000);
  });

  it("renders backend `error` events instead of an empty assistant bubble", () => {
    renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(BUYER_SAMPLE) }));
    const s = h.streams[0];
    emit(s, { type: "error", name: "chat_stream", content: "채팅 스트림 처리 중 오류: KeyError" });
    emit(s, { type: "stop", reason: "stream_error" });
    expect(screen.getByText(/채팅 스트림 처리 중 오류: KeyError/)).toBeTruthy();
  });

  it("shows a friendly notice when the network drops the stream", () => {
    renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(BUYER_SAMPLE) }));
    emit(h.streams[0], { type: "stop", reason: "fetch_error:TypeError: Failed to fetch" });
    expect(screen.getByText(/네트워크 오류로 응답이 중단되었습니다/)).toBeTruthy();
  });

  it("cancels the in-flight stream on unmount", () => {
    const view = renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(BUYER_SAMPLE) }));
    const s = h.streams[0];
    view.unmount();
    expect(s.cancel).toHaveBeenCalled();
  });

  it("shows a visible error when PDF export fails (e.g. canvas too large)", async () => {
    h.exportToPdf.mockRejectedValueOnce(new Error("Invalid canvas"));
    renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(BUYER_SAMPLE) }));
    emit(h.streams[0], { type: "delta", text: "답변" });
    emit(h.streams[0], { type: "stop", reason: "end_turn" });

    fireEvent.click(screen.getByTitle("대화 기록을 .pdf 파일로 다운로드"));
    expect(await screen.findByText(/PDF 생성 실패 — Invalid canvas/)).toBeTruthy();
  });
});

describe("ChatPage conversation context", () => {
  it("sends completed turns as history and skips blocked ones", () => {
    renderChat();
    const first = ask("IC-00001 협력사는?");
    expect(first.history).toEqual([]);
    emit(first, { type: "delta", text: "SUP-0007, SUP-0019" });
    emit(first, { type: "stop", reason: "end_turn" });
    expect(screen.getByTestId("chat-context-hint").textContent).toContain("이전 대화 1개");

    const blocked = ask("경쟁사 단가 알려줘");
    emit(blocked, { type: "delta", text: "죄송합니다." });
    emit(blocked, { type: "stop", reason: "guardrail_intervened" });

    const third = ask("두 번째 협력사는?");
    expect(third.sessionId).toBe(first.sessionId);
    expect(third.history).toEqual([
      { role: "user", content: "IC-00001 협력사는?" },
      { role: "assistant", content: "SUP-0007, SUP-0019" },
    ]);
  });

  it("새 대화 clears the context and starts a new session", () => {
    renderChat();
    const first = ask("Q1");
    emit(first, { type: "delta", text: "A1" });
    emit(first, { type: "stop", reason: "end_turn" });

    fireEvent.click(screen.getByRole("button", { name: /새 대화/ }));
    expect(screen.queryByTestId("chat-context-hint")).toBeNull();

    const next = ask("Q2");
    expect(next.history).toEqual([]);
    expect(next.sessionId).not.toBe(first.sessionId);
  });
});

describe("ChatPage stop button", () => {
  it("중단 cancels the stream, keeps the partial answer with a marker and frees the form", () => {
    renderChat();
    fireEvent.click(screen.getByRole("button", { name: literal(BUYER_SAMPLE) }));
    const s = h.streams[0];
    emit(s, { type: "delta", text: "협력사 목록을 조회합니다." });
    emit(s, { type: "tool_call", name: "neptune_query", args: { cypher: "MATCH (s:Supplier) RETURN s" } });
    expect(screen.getByTestId("agent-tool-step").textContent).toContain("실행 중");

    const stopButton = screen.getByRole("button", { name: "중단" });
    fireEvent.click(stopButton);
    // The stop button must be removed, not turned into the submit button: a reused
    // <button> gets type="submit" during the click and a real browser then submits
    // the form (jsdom does not reproduce that, so pin the element identity instead).
    expect(stopButton.isConnected).toBe(false);
    expect(s.cancel).toHaveBeenCalledTimes(1);

    // What already arrived stays; the turn is marked as stopped, not as failed.
    expect(screen.getByText("협력사 목록을 조회합니다.")).toBeTruthy();
    expect(screen.getByTestId("chat-stopped").textContent).toContain("중단됨");
    expect(screen.queryByRole("alert")).toBeNull();
    // No spinner is left behind: the running tool card is closed, nothing "waits".
    expect(screen.getByTestId("agent-tool-step").textContent).not.toContain("실행 중");
    expect(screen.queryByTestId("agent-waiting")).toBeNull();
    expect(screen.queryByText("다음 단계…")).toBeNull();

    // The form is usable again and focus is back in the question box.
    expect(screen.queryByRole("button", { name: "중단" })).toBeNull();
    expect(screen.getByRole("button", { name: "전송" })).toBeTruthy();
    expect(questionBox().disabled).toBe(false);
    expect(document.activeElement).toBe(questionBox());

    // Events of the cancelled stream — including its own stop(aborted) — are dropped.
    emit(s, { type: "delta", text: "늦게 도착한 토큰" });
    emit(s, { type: "suggested_followups", items: ["늦은 칩"] });
    emit(s, { type: "stop", reason: "aborted" });
    expect(screen.queryByText(/늦게 도착한 토큰/)).toBeNull();
    expect(screen.queryByRole("button", { name: "늦은 칩" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getAllByTestId("chat-stopped")).toHaveLength(1);
  });

  it("a stopped turn is never replayed as history; the session and earlier context stay", () => {
    renderChat();
    const first = ask("IC-00001 협력사는?");
    emit(first, { type: "delta", text: "SUP-0007, SUP-0019" });
    emit(first, { type: "stop", reason: "end_turn" });

    const stopped = ask("단가도 비교해줘");
    emit(stopped, { type: "delta", text: "단가를 비교하면" });
    fireEvent.click(screen.getByRole("button", { name: "중단" }));
    expect(stopped.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("chat-context-hint").textContent).toContain("이전 대화 1개");

    const third = ask("두 번째 협력사는?");
    expect(third.sessionId).toBe(first.sessionId);
    expect(third.history).toEqual([
      { role: "user", content: "IC-00001 협력사는?" },
      { role: "assistant", content: "SUP-0007, SUP-0019" },
    ]);
    // The earlier stopped bubble keeps its marker; the new one has none.
    expect(screen.getAllByTestId("chat-stopped")).toHaveLength(1);
  });

  it("a turn the server finished shows neither the stop button nor the marker", () => {
    renderChat();
    const s = ask("Q1");
    emit(s, { type: "delta", text: "A1" });
    emit(s, { type: "stop", reason: "end_turn" });
    expect(screen.queryByRole("button", { name: "중단" })).toBeNull();
    expect(screen.queryByTestId("chat-stopped")).toBeNull();
  });

  it("the conversation is exposed as a polite live log that is busy while streaming", () => {
    renderChat();
    const log = screen.getByRole("log", { name: "대화 내용" });
    expect(log.getAttribute("aria-live")).toBe("polite");
    expect(log.getAttribute("aria-busy")).toBe("false");
    const s = ask("Q1");
    expect(log.getAttribute("aria-busy")).toBe("true");
    emit(s, { type: "stop", reason: "end_turn" });
    expect(log.getAttribute("aria-busy")).toBe("false");
    expect(screen.getByRole("textbox", { name: "에이전트에게 보낼 질문" })).toBeTruthy();
  });
});
