import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

type Ev = { type: string; [k: string]: unknown };

const h = vi.hoisted(() => ({
  cancel: vi.fn(),
  started: 0,
  onEvent: null as ((e: Ev) => void) | null,
}));

vi.mock("@/lib/api-client", () => ({
  eightDStream: vi.fn((...args: [string, (e: Ev) => void]) => {
    h.started += 1;
    h.onEvent = args[1];
    return h.cancel;
  }),
}));

import EightDPage from "@/app/eight-d/page";

function emit(ev: Ev) {
  act(() => { h.onEvent?.(ev); });
}

function incidentBox() {
  return screen.getByRole("textbox", { name: "인시던트 ID" }) as HTMLInputElement;
}

const runStatus = () => screen.getByTestId("eight-d-run-status").textContent ?? "";

beforeEach(() => {
  h.cancel.mockClear();
  h.started = 0;
  h.onEvent = null;
});

describe("EightDPage", () => {
  it("cancels the in-flight 8D stream on unmount (navigation away)", () => {
    const view = render(<EightDPage />);
    fireEvent.submit(screen.getByDisplayValue("INC-2026-0412").closest("form")!);
    expect(h.started).toBe(1);
    view.unmount();
    expect(h.cancel).toHaveBeenCalled();
  });

  it("reads 완료 with the total time after a finished run", () => {
    render(<EightDPage />);
    fireEvent.click(screen.getByRole("button", { name: "생성" }));
    expect(runStatus()).toContain("에이전트 진행 중");

    emit({ type: "phase", phase: "bedrock", label: "Haiku 4.5 8D 작성" });
    emit({ type: "phase_done", phase: "bedrock", duration_s: 11.8 });
    emit({ type: "result", markdown: "## D1 — 팀 구성\n\n품질팀", sections: [], total_s: 12.3 });
    emit({ type: "stop", reason: "ok" });

    expect(runStatus()).toBe("완료 — 12.3s");
    expect(screen.getByText("품질팀")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "중단" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reads 실패, not 완료, when the stream ends without a report", () => {
    render(<EightDPage />);
    fireEvent.click(screen.getByRole("button", { name: "생성" }));
    emit({ type: "phase", phase: "neptune", label: "지식 그래프 조회" });
    emit({ type: "stop", reason: "stream_end" });

    expect(runStatus()).toBe("실패");
    expect(screen.getByRole("alert").textContent).toContain("연결이 종료");
    expect(screen.getByRole("button", { name: "생성" })).toBeTruthy();
  });
});

describe("EightDPage stop button", () => {
  it("중단 cancels the run, keeps the phases reached so far and frees the form", () => {
    render(<EightDPage />);
    fireEvent.click(screen.getByRole("button", { name: "생성" }));
    expect(h.started).toBe(1);
    // While generating, the submit button is replaced by the stop button.
    expect(screen.queryByRole("button", { name: "생성" })).toBeNull();
    expect(incidentBox().disabled).toBe(true);

    emit({ type: "phase", phase: "neptune", label: "지식 그래프 조회" });
    emit({ type: "phase_done", phase: "neptune", duration_s: 0.4 });
    emit({ type: "phase", phase: "kb", label: "KB 유사 사례 검색" });

    const stopButton = screen.getByRole("button", { name: "중단" });
    fireEvent.click(stopButton);
    // The stop button must be removed, not turned into the submit button: a reused
    // <button> gets type="submit" during the click and a real browser then submits
    // the form (jsdom does not reproduce that, so pin the element identity instead).
    expect(stopButton.isConnected).toBe(false);
    expect(h.cancel).toHaveBeenCalledTimes(1);

    expect(runStatus()).toContain("중단됨");
    expect(screen.getByText("지식 그래프 조회")).toBeTruthy();
    expect(screen.getByText("KB 유사 사례 검색")).toBeTruthy();
    expect(screen.queryByText("다음 단계…")).toBeNull();
    // The phase that was cut off no longer pulses as if it were still running.
    expect(screen.getByText("KB 유사 사례 검색").closest("li")!.className).not.toContain("animate-pulse-soft");
    // A stop is not an error.
    expect(screen.queryByRole("alert")).toBeNull();

    expect(screen.queryByRole("button", { name: "중단" })).toBeNull();
    expect(screen.getByRole("button", { name: "생성" })).toBeTruthy();
    expect(incidentBox().disabled).toBe(false);
    expect(document.activeElement).toBe(incidentBox());
  });

  it("drops everything the cancelled run still delivers", () => {
    render(<EightDPage />);
    fireEvent.click(screen.getByRole("button", { name: "생성" }));
    const cancelled = h.onEvent!;
    fireEvent.click(screen.getByRole("button", { name: "중단" }));

    act(() => {
      cancelled({ type: "phase", phase: "bedrock", label: "Haiku 4.5 8D 작성" });
      cancelled({ type: "result", markdown: "## D1 — 늦게 도착한 보고서", sections: [], total_s: 9 });
      cancelled({ type: "stop", reason: "aborted" });
    });
    expect(screen.queryByText(/늦게 도착한 보고서/)).toBeNull();
    expect(screen.queryByText("Haiku 4.5 8D 작성")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(runStatus()).toContain("중단됨");
  });

  it("a new run after a stop starts clean", () => {
    render(<EightDPage />);
    fireEvent.click(screen.getByRole("button", { name: "생성" }));
    emit({ type: "phase", phase: "neptune", label: "지식 그래프 조회" });
    fireEvent.click(screen.getByRole("button", { name: "중단" }));

    fireEvent.click(screen.getByRole("button", { name: "생성" }));
    expect(h.started).toBe(2);
    expect(runStatus()).toContain("에이전트 진행 중 — 0단계");
    expect(screen.queryByText("지식 그래프 조회")).toBeNull();

    emit({ type: "phase", phase: "bedrock", label: "Haiku 4.5 8D 작성" });
    emit({ type: "phase_done", phase: "bedrock", duration_s: 2.9 });
    emit({ type: "result", markdown: "## D1 — 팀 구성\n\n두 번째 실행", sections: [], total_s: 3 });
    emit({ type: "stop", reason: "ok" });
    expect(screen.getByText("두 번째 실행")).toBeTruthy();
    expect(runStatus()).toBe("완료 — 3.0s");
  });
});
