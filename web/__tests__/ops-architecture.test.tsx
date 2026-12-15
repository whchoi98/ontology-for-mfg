import { Suspense } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ opsResources: vi.fn() }));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  opsResources: h.opsResources,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/architecture" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    <a href={href} {...rest}>{children}</a>,
}));

import type { InfraStatus } from "@/lib/api-client";
import { FLOWS, NODES, STEP_MS } from "@/lib/architecture-flow";
import OpsPage from "@/app/ops/[area]/page";
import { ArchitectureView } from "@/components/ArchitectureFlow";

const WAIT = { timeout: 3000 };
const PREFIX = "ontology-mfg-dev";

function status(over: Partial<InfraStatus> = {}): InfraStatus {
  return {
    checked_at: "2026-12-15T00:39:33+00:00",
    cache_ttl_s: 30,
    compute: {
      cluster: `${PREFIX}-cluster`,
      services: [
        { name: `${PREFIX}-api`, status: "ACTIVE", desired: 2, running: 2, pending: 0 },
        { name: `${PREFIX}-web`, status: "ACTIVE", desired: 2, running: 2, pending: 0 },
      ],
    },
    graph: { status: "available", capacity_unit: "NCU", current_capacity: 2.5 },
    documents: { status: "available", capacity_unit: "ACU", current_capacity: 0.5 },
    search: { status: "ACTIVE", index: "mfg-search", doc_count: 4370 },
    edge: { status: "Deployed", enabled: true, aliases: [] },
    auth: { estimated_users: 2 },
    ai: {
      chat_model: "global.anthropic.claude-sonnet-5-5", chat_effort: "low",
      haiku_model: "global.anthropic.claude-haiku-5-5", embed_model: "amazon.titan-embed-text-v2:0",
      rerank_model: null, guardrail_id: "gr-test", guardrail_version: "3", kb_id: null,
    },
    ...over,
  };
}

const never = () => new Promise<InfraStatus>(() => {});
// The map is SVG; testing-library's `within` is typed for HTML elements only.
const node = (id: string) => document.querySelector(`[data-node="${id}"]`) as unknown as HTMLElement;
const edge = (id: string) => document.querySelector(`[data-edge="${id}"]`) as unknown as HTMLElement;
const stateOf = (el: Element) => el.getAttribute("data-state");
const detail = () => within(screen.getByRole("status"));
const flowOf = (id: string) => FLOWS.find((f) => f.id === id)!;

beforeEach(() => {
  h.opsResources.mockReset();
  h.opsResources.mockImplementation(never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("/ops/architecture", () => {
  it("renders under the ops page with its title", async () => {
    await act(async () => {
      render(
        <Suspense fallback={null}>
          <OpsPage params={Promise.resolve({ area: "architecture" })} />
        </Suspense>,
      );
    });

    expect(await screen.findByRole("heading", { name: "아키텍처와 동작 방식" }, WAIT)).toBeTruthy();
    expect(screen.getByRole("group", { name: "아키텍처 지도" })).toBeTruthy();
    expect(screen.queryByText(/알 수 없는 ops 영역/)).toBeNull();
  });

  it("opens on the request path as a whole: its components lit, nothing moving", () => {
    render(<ArchitectureView />);

    expect(screen.getByRole("button", { name: "요청 경로" }).getAttribute("aria-pressed")).toBe("true");
    for (const id of ["browser", "cloudfront", "edge", "alb", "web", "api", "cognito"]) {
      expect(stateOf(node(id)), id).toBe("on");
    }
    for (const id of ["loader", "neptune", "sonnet"]) expect(stateOf(node(id)), id).toBe("dim");
    expect(document.querySelectorAll('[data-edge][data-state="fwd"], [data-edge][data-state="back"]').length).toBe(0);
    expect(stateOf(edge("alb-api"))).toBe("on");
    expect(detail().getByText(/흐름 전체, 5단계/)).toBeTruthy();
    // Every component is on the map and in the table under it.
    expect(document.querySelectorAll("[data-node]").length).toBe(NODES.length);
    expect(screen.getAllByRole("row").length).toBe(NODES.length + 1);
  });

  it("shows one step: its line moves, the rest is dimmed and the text says what happens", () => {
    render(<ArchitectureView />);

    const stepButton = screen.getByRole("button", { name: /Lambda@Edge가 로그인 쿠키를 확인합니다/ });
    fireEvent.click(stepButton);

    expect(stepButton.getAttribute("aria-current")).toBe("step");
    expect(stateOf(edge("cloudfront-edge"))).toBe("fwd");
    expect(edge("cloudfront-edge").querySelector("path")?.getAttribute("class")).toContain("flow-fwd");
    expect(stateOf(edge("alb-api"))).toBe("dim");
    expect(stateOf(node("edge"))).toBe("on");
    expect(stateOf(node("alb"))).toBe("dim");
    expect(detail().getByText(/요청 경로 2 \/ 5/)).toBeTruthy();
    expect(detail().getByText("mfg_id_token")).toBeTruthy();

    // The same step again goes back to the flow as a whole.
    fireEvent.click(stepButton);
    expect(stepButton.getAttribute("aria-current")).toBeNull();
    expect(stateOf(node("alb"))).toBe("on");
  });

  it("plays the answer back along the same line", () => {
    render(<ArchitectureView />);

    fireEvent.click(screen.getByRole("button", { name: "대화형 에이전트" }));
    fireEvent.click(screen.getByRole("button", { name: /SSE로 화면에 전달합니다/ }));

    expect(stateOf(edge("alb-api"))).toBe("back");
    expect(edge("alb-api").querySelector("path")?.getAttribute("class")).toContain("flow-back");
    // The arrowhead sits on the node the answer returns to: the ALB side of the line.
    expect(edge("alb-api").querySelector("polygon")?.getAttribute("points")?.startsWith("468,176")).toBe(true);
    expect(detail().getByRole("link", { name: /대화형 에이전트 열기/ }).getAttribute("href")).toBe("/chat");
  });

  it("starts another flow from its overview", () => {
    render(<ArchitectureView />);

    fireEvent.click(screen.getByRole("button", { name: /ALB가 CloudFront에서 온 요청만 전달합니다/ }));
    fireEvent.click(screen.getByRole("button", { name: "데이터 적재" }));

    expect(screen.getByRole("button", { name: "데이터 적재" }).getAttribute("aria-pressed")).toBe("true");
    expect(stateOf(node("loader"))).toBe("on");
    expect(stateOf(node("api"))).toBe("dim");
    expect(stateOf(edge("loader-aoss"))).toBe("on");
    expect(detail().getByText(/흐름 전체, 5단계/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /ALB가 CloudFront에서 온 요청만 전달합니다/ })).toBeNull();
  });

  it("plays from the first step and stops on the last one", () => {
    vi.useFakeTimers();
    render(<ArchitectureView />);
    const steps = flowOf("request").steps;

    fireEvent.click(screen.getByRole("button", { name: "처음부터 재생" }));
    expect(detail().getByText(steps[0].title)).toBeTruthy();
    expect(screen.getByRole("button", { name: "멈춤" })).toBeTruthy();

    act(() => { vi.advanceTimersByTime(STEP_MS); });
    expect(detail().getByText(steps[1].title)).toBeTruthy();

    for (let i = 2; i < steps.length; i++) act(() => { vi.advanceTimersByTime(STEP_MS); });
    expect(detail().getByText(steps[steps.length - 1].title)).toBeTruthy();
    expect(screen.getByRole("button", { name: "처음부터 재생" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "멈춤" })).toBeNull();

    // Nothing loops: more time changes nothing.
    act(() => { vi.advanceTimersByTime(STEP_MS * 3); });
    expect(detail().getByText(steps[steps.length - 1].title)).toBeTruthy();
    expect((screen.getByRole("button", { name: "다음 단계" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("stops playing when a step is picked by hand", () => {
    vi.useFakeTimers();
    render(<ArchitectureView />);
    const steps = flowOf("request").steps;

    fireEvent.click(screen.getByRole("button", { name: "처음부터 재생" }));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(steps[3].title) }));
    expect(screen.getByRole("button", { name: "처음부터 재생" })).toBeTruthy();

    act(() => { vi.advanceTimersByTime(STEP_MS * 2); });
    expect(detail().getByText(steps[3].title)).toBeTruthy();
  });

  it("moves between steps with the arrow keys and the buttons", () => {
    render(<ArchitectureView />);
    const steps = flowOf("request").steps;
    const flowButton = screen.getByRole("button", { name: "요청 경로" });

    expect((screen.getByRole("button", { name: "이전 단계" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(flowButton, { key: "ArrowRight" });
    expect(detail().getByText(steps[0].title)).toBeTruthy();
    fireEvent.keyDown(flowButton, { key: "ArrowRight" });
    expect(detail().getByText(steps[1].title)).toBeTruthy();
    fireEvent.keyDown(flowButton, { key: "ArrowLeft" });
    expect(detail().getByText(steps[0].title)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "다음 단계" }));
    expect(detail().getByText(steps[1].title)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "이전 단계" }));
    expect(detail().getByText(steps[0].title)).toBeTruthy();

    fireEvent.keyDown(flowButton, { key: "Escape" });
    expect(detail().getByText(/흐름 전체, 5단계/)).toBeTruthy();
  });

  it("explains a component when its node is picked, and leads to the flows it is in", () => {
    render(<ArchitectureView />);

    const loader = screen.getByRole("button", { name: /^loader task/ });
    fireEvent.click(loader);

    expect(loader.getAttribute("aria-pressed")).toBe("true");
    expect(stateOf(node("loader"))).toBe("on");
    expect(stateOf(node("titan"))).toBe("on");
    expect(stateOf(node("api"))).toBe("dim");
    expect(stateOf(edge("loader-neptune"))).toBe("on");
    expect(detail().getByText("loader/run.sh")).toBeTruthy();
    expect(detail().getByText(/VPC 안에서만 실행합니다/)).toBeTruthy();

    fireEvent.click(detail().getByRole("button", { name: "데이터 적재" }));
    expect(loader.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("group", { name: "흐름 선택" })).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "흐름 선택" }))
      .getByRole("button", { name: "데이터 적재" }).getAttribute("aria-pressed")).toBe("true");
    expect(detail().getByText(/흐름 전체, 5단계/)).toBeTruthy();
  });

  it("keeps the controls and the name of the step above the map", () => {
    render(<ArchitectureView />);

    const map = screen.getByRole("group", { name: "아키텍처 지도" });
    const caption = document.querySelector("[data-caption]")!;
    const before = (el: Element) => Boolean(el.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING);
    // A step is picked and seen on one screen: nothing that drives the map sits under it.
    expect(before(screen.getByRole("button", { name: "처음부터 재생" }))).toBe(true);
    expect(before(screen.getByRole("button", { name: "다음 단계" }))).toBe(true);
    expect(before(caption)).toBe(true);
    expect(caption.textContent).toBe("흐름 전체, 5단계");

    const request = flowOf("request");
    fireEvent.click(screen.getByRole("button", { name: "다음 단계" }));
    fireEvent.click(screen.getByRole("button", { name: "다음 단계" }));
    expect(caption.textContent).toBe(`2 / 5${request.steps[1].title}`);

    fireEvent.click(node("neptune"));
    expect(caption.textContent).toBe("구성 요소Neptune");
  });

  it("picks a node from the keyboard and returns to the flow", () => {
    render(<ArchitectureView />);

    const api = screen.getByRole("button", { name: /^api, FastAPI/ });
    fireEvent.keyDown(api, { key: "Enter" });
    expect(api.getAttribute("aria-pressed")).toBe("true");
    expect(detail().getByText("api/main.py")).toBeTruthy();

    fireEvent.click(detail().getByRole("button", { name: "흐름으로 돌아가기" }));
    expect(api.getAttribute("aria-pressed")).toBe("false");
    expect(detail().getByText(/흐름 전체, 5단계/)).toBeTruthy();
  });

  it("writes the state of each resource on its node once the status arrives", async () => {
    h.opsResources.mockResolvedValue(status());
    render(<ArchitectureView />);

    expect((await screen.findAllByText("태스크 2 / 2", {}, WAIT)).length).toBeGreaterThan(0);
    expect(within(node("neptune")).getByText("available, 2.5 NCU")).toBeTruthy();
    expect(within(node("aoss")).getByText("ACTIVE, 문서 4,370건")).toBeTruthy();
    expect(within(node("kb")).getByText("설정 없음")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Neptune, 지식 그래프, available, 2.5 NCU$/ })).toBeTruthy();
    expect(screen.getByText(/에 조회한 자원 상태입니다/)).toBeTruthy();
    expect(h.opsResources).toHaveBeenCalledTimes(1);
  });

  it("shows why a group was not read on the node, never a zero", async () => {
    h.opsResources.mockResolvedValue(status({
      compute: { services: [], error: "access_denied" },
      graph: { capacity_unit: "NCU", error: "unreachable" },
    }));
    render(<ArchitectureView />);

    expect(await within(node("api")).findByText("권한 없음", {}, WAIT)).toBeTruthy();
    expect(within(node("web")).getByText("권한 없음")).toBeTruthy();
    expect(within(node("neptune")).getByText("응답 없음")).toBeTruthy();
    expect(within(node("api")).queryByText(/0 \/ 0/)).toBeNull();
  });

  it("keeps the map when the status cannot be loaded", async () => {
    h.opsResources.mockRejectedValue(new Error("500"));
    render(<ArchitectureView />);

    expect(await screen.findByText(/자원 상태를 불러오지 못해 지도에는 구성만 표시합니다/, {}, WAIT)).toBeTruthy();
    expect(document.querySelectorAll("[data-node]").length).toBe(NODES.length);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /경로에 따라 web 또는 api로 보냅니다/ }));
    expect(stateOf(edge("alb-web"))).toBe("fwd");
  });
});
