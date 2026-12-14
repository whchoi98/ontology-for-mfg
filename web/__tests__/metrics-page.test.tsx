import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({
  metricsApi: {
    list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), validate: vi.fn(), run: vi.fn(),
  },
}));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  metricsApi: h.metricsApi,
}));

import { ApiError } from "@/lib/api-client";
import MetricsPage from "@/app/metrics/page";

const WAIT = { timeout: 3000 };

const CHECK = {
  ok: true, empty: false, read_only: true, blocked_clause: null,
  labels: ["Component", "Supplier"], rels: ["SUPPLIED_BY"], params: ["supplier_id"],
  unknown_labels: [], unknown_rels: [], bad_patterns: [], unknown_rel_props: [],
};

const DELIVERY = {
  id: "supplier_delivery", name: "공급사 납기 현황", description: "공급사가 공급하는 부품의 리드타임", unit: "일",
  cypher: "MATCH (c:Component)-[r:SUPPLIED_BY]->(s:Supplier {id: $supplier_id}) RETURN s.name AS supplier, avg(r.leadtime) AS avg_leadtime",
  params: [{ name: "supplier_id", type: "string", required: true, default: null, description: "공급사 id", example: "AMZN-SUP1-050" }],
  keywords: ["납기", "리드타임"], version: 1, owner: "system", builtin: true, check: CHECK,
};
const SEVERITY = {
  id: "incidents_by_severity", name: "심각도별 품질 이슈", description: "", unit: "건",
  cypher: "MATCH (q:QualityIncident) RETURN q.severity AS severity, count(q) AS incidents",
  params: [], keywords: [], version: 2, owner: "system", builtin: true,
  check: { ...CHECK, labels: ["QualityIncident"], rels: [], params: [] },
};

function list(store: "postgres" | "memory" = "postgres") {
  return { metrics: [SEVERITY, DELIVERY], count: 2, store };
}

beforeEach(() => {
  for (const fn of Object.values(h.metricsApi)) fn.mockReset();
});

describe("/metrics", () => {
  it("lists the definitions and opens the first one, with its ontology check", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    render(<MetricsPage />);
    expect(await screen.findByRole("button", { name: /공급사 납기 현황/ }, WAIT)).toBeTruthy();
    expect(screen.getByText("정의 2건")).toBeTruthy();
    expect(screen.getByText("supplier_delivery")).toBeTruthy();
    // The first definition is in the editor; its link to the ontology is read from the query.
    expect((screen.getByLabelText("이름") as HTMLInputElement).value).toBe("심각도별 품질 이슈");
    expect(screen.getByText("온톨로지 검사 통과")).toBeTruthy();
    expect(screen.getByText("품질 인시던트 · QualityIncident")).toBeTruthy();
    // Stored in PostgreSQL: no warning about the memory store.
    expect(screen.queryByText(/메모리 저장소로 동작합니다/)).toBeNull();
  });

  it("warns that nothing is kept only when the API answers from memory", async () => {
    h.metricsApi.list.mockResolvedValue(list("memory"));
    render(<MetricsPage />);
    const notice = await screen.findByText(/메모리 저장소로 동작합니다/, {}, WAIT);
    expect(notice.textContent).toContain("데이터베이스에 다시 연결되거나 API를 재시작하면 사라지고");
  });

  it("shows the API's reasons when a save is refused (422) and keeps the draft", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.update.mockRejectedValue(new ApiError(422, "입력을 확인하세요", [
      "쓰기 구문 DELETE는 저장할 수 없습니다 (읽기 전용).",
      "온톨로지에 없는 클래스: Warehouse",
    ]));
    render(<MetricsPage />);
    const cypher = await screen.findByLabelText(/^Cypher/, {}, WAIT) as HTMLTextAreaElement;
    fireEvent.change(cypher, { target: { value: "MATCH (w:Warehouse) DELETE w" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    const alert = await screen.findByRole("alert", {}, WAIT);
    expect(alert.textContent).toContain("입력을 확인하세요");
    expect(within(alert).getByText("쓰기 구문 DELETE는 저장할 수 없습니다 (읽기 전용).")).toBeTruthy();
    expect(within(alert).getByText("온톨로지에 없는 클래스: Warehouse")).toBeTruthy();
    expect(h.metricsApi.update).toHaveBeenCalledWith("incidents_by_severity", expect.objectContaining({
      version: 2, cypher: "MATCH (w:Warehouse) DELETE w",
    }));
    expect(cypher.value).toBe("MATCH (w:Warehouse) DELETE w");
  });

  it("offers a reload when someone else saved first (409)", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.update.mockRejectedValue(new ApiError(409, "다른 사람이 먼저 저장했습니다", [], 3));
    render(<MetricsPage />);
    fireEvent.change(await screen.findByLabelText("단위", {}, WAIT), { target: { value: "건수" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toContain("다른 사람이 먼저 저장했습니다");
    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    await waitFor(() => expect(h.metricsApi.list).toHaveBeenCalledTimes(2));
  });

  it("runs a metric with its declared parameter and renders the rows", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.run.mockResolvedValue({
      metric_id: "supplier_delivery", name: "공급사 납기 현황", unit: "일", version: 1,
      params: { supplier_id: "AMZN-SUP1-050" }, status: "ok",
      columns: ["supplier", "avg_leadtime"], rows: [{ supplier: "Hanbit Semi", avg_leadtime: 21.456789 }],
      row_count: 1, latency_ms: 42,
    });
    render(<MetricsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /공급사 납기 현황/ }, WAIT));
    // The declared example is prefilled, so the metric runs as it stands.
    const run = screen.getByRole("region", { name: "지표 실행" });
    expect((within(run).getByRole("textbox") as HTMLInputElement).value).toBe("AMZN-SUP1-050");
    fireEvent.click(within(run).getByRole("button", { name: "실행" }));

    expect(await within(run).findByText("Hanbit Semi", {}, WAIT)).toBeTruthy();
    expect(within(run).getByText("21.4568")).toBeTruthy();
    expect(within(run).getByText("avg_leadtime")).toBeTruthy();
    expect(within(run).getByText("1행")).toBeTruthy();
    expect(h.metricsApi.run).toHaveBeenCalledWith("supplier_delivery", { supplier_id: "AMZN-SUP1-050" });
  });

  it("renders graph_unavailable as its own state — not an empty table, not a zero", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.run.mockResolvedValue({
      metric_id: "incidents_by_severity", status: "graph_unavailable", columns: [], rows: [], row_count: 0,
    });
    render(<MetricsPage />);
    const run = await screen.findByRole("region", { name: "지표 실행" }, WAIT);
    fireEvent.click(within(run).getByRole("button", { name: "실행" }));

    const state = await within(run).findByRole("status", {}, WAIT);
    expect(state.getAttribute("data-status")).toBe("graph_unavailable");
    expect(state.textContent).toContain("값을 계산하지 못했습니다");
    expect(within(run).queryByRole("table")).toBeNull();
    expect(within(run).queryByText(/0행/)).toBeNull();
  });

  it("says an ok run with no rows is an empty result", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.run.mockResolvedValue({
      metric_id: "incidents_by_severity", status: "ok", unit: "건", columns: ["severity", "incidents"], rows: [], row_count: 0,
    });
    render(<MetricsPage />);
    const run = await screen.findByRole("region", { name: "지표 실행" }, WAIT);
    fireEvent.click(within(run).getByRole("button", { name: "실행" }));
    expect(await within(run).findByText("조건에 맞는 행이 없습니다 (0행)", {}, WAIT)).toBeTruthy();
  });

  it("shows a refused query as an error with the graph's message", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.run.mockResolvedValue({
      metric_id: "incidents_by_severity", status: "query_error", columns: [], rows: [], row_count: 0,
      error: "Invalid input 'RETRUN'",
    });
    render(<MetricsPage />);
    const run = await screen.findByRole("region", { name: "지표 실행" }, WAIT);
    fireEvent.click(within(run).getByRole("button", { name: "실행" }));
    const alert = await within(run).findByRole("alert", {}, WAIT);
    expect(alert.textContent).toContain("Invalid input 'RETRUN'");
  });

  it("shows which parameter a run is missing (422)", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.run.mockRejectedValue(new ApiError(422, "입력을 확인하세요", ["필수 매개변수 supplier_id가 없습니다."]));
    render(<MetricsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /공급사 납기 현황/ }, WAIT));
    const run = screen.getByRole("region", { name: "지표 실행" });
    fireEvent.change(within(run).getByRole("textbox"), { target: { value: "" } });
    fireEvent.click(within(run).getByRole("button", { name: "실행" }));
    expect(await within(run).findByText("필수 매개변수 supplier_id가 없습니다.", {}, WAIT)).toBeTruthy();
    // An empty input is left out, not sent as "".
    expect(h.metricsApi.run).toHaveBeenCalledWith("supplier_delivery", {});
  });

  it("checks a draft without saving it", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.validate.mockResolvedValue({
      ok: false, problems: ["온톨로지에 없는 클래스: Warehouse"],
      check: { ...CHECK, ok: false, labels: ["Warehouse"], rels: [], params: [], unknown_labels: ["Warehouse"] },
    });
    render(<MetricsPage />);
    fireEvent.change(await screen.findByLabelText(/^Cypher/, {}, WAIT), { target: { value: "MATCH (w:Warehouse) RETURN count(w) AS n" } });
    fireEvent.click(screen.getByRole("button", { name: "검사" }));
    expect(await screen.findByText("이 정의는 저장되지 않습니다", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("온톨로지에 없는 클래스: Warehouse")).toBeTruthy();
    expect(screen.getByText("온톨로지에 없는 이름 1건")).toBeTruthy();
    expect(h.metricsApi.update).not.toHaveBeenCalled();
    expect(h.metricsApi.create).not.toHaveBeenCalled();
  });

  it("creates a metric with typed parameter values taken from the query", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    h.metricsApi.create.mockImplementation(async (body: Record<string, unknown>) => ({ ...body, version: 1, check: CHECK }));
    render(<MetricsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "새 지표" }, WAIT));
    fireEvent.change(screen.getByLabelText(/^id/), { target: { value: "top_suppliers" } });
    fireEvent.change(screen.getByLabelText("이름"), { target: { value: "상위 공급사" } });
    fireEvent.change(screen.getByLabelText(/^검색어/), { target: { value: "공급사, 상위 ,공급사" } });
    fireEvent.change(screen.getByLabelText(/^Cypher/), {
      target: { value: "MATCH (s:Supplier) WHERE s.tier = $tier RETURN s.name AS name LIMIT $n" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cypher에서 가져오기" }));
    fireEvent.change(screen.getByLabelText("매개변수 2 형식"), { target: { value: "integer" } });
    fireEvent.change(screen.getByLabelText("매개변수 2 기본값"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => expect(h.metricsApi.create).toHaveBeenCalledTimes(1));
    const sent = h.metricsApi.create.mock.calls[0][0];
    expect(sent).toMatchObject({ id: "top_suppliers", name: "상위 공급사", keywords: ["공급사", "상위"] });
    expect(sent.params).toEqual([
      { name: "tier", type: "string", required: true, default: null, example: null, description: "" },
      { name: "n", type: "integer", required: true, default: 10, example: null, description: "" },
    ]);
    // The saved definition joins the register and becomes the open one.
    expect(await screen.findByText("정의 3건", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("top_suppliers · v1")).toBeTruthy();
  });

  it("offers no delete on a seeded metric", async () => {
    h.metricsApi.list.mockResolvedValue(list());
    render(<MetricsPage />);
    expect(await screen.findByText("기본 제공 지표는 삭제할 수 없습니다", {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "삭제" })).toBeNull();
  });

  it("deletes only after a second, explicit confirmation", async () => {
    // Only a metric a user created can be deleted.
    const mine = { ...SEVERITY, owner: "me@example.com", builtin: false };
    h.metricsApi.list.mockResolvedValue({ ...list(), metrics: [mine, DELIVERY] });
    h.metricsApi.remove.mockResolvedValue({ deleted: true });
    render(<MetricsPage />);
    fireEvent.click(await screen.findByRole("button", { name: "삭제" }, WAIT));
    expect(h.metricsApi.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "삭제 확인" }));
    await waitFor(() => expect(h.metricsApi.remove).toHaveBeenCalledWith("incidents_by_severity"));
    expect(await screen.findByText("정의 1건", {}, WAIT)).toBeTruthy();
    expect(screen.queryByText("incidents_by_severity")).toBeNull();
  });
});
