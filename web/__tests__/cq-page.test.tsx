import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({
  cqApi: {
    list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setStatus: vi.fn(),
    comment: vi.fn(), run: vi.fn(), runAll: vi.fn(), coverage: vi.fn(), suggest: vi.fn(),
  },
}));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  cqApi: h.cqApi,
}));

import { ApiError } from "@/lib/api-client";
import CqPage from "@/app/cq/page";

const WAIT = { timeout: 3000 };

const EMPTY_CHECK = {
  ok: true, empty: true, read_only: true, blocked_clause: null,
  labels: [], rels: [], params: [], unknown_labels: [], unknown_rels: [], bad_patterns: [], unknown_rel_props: [],
};
const CHECK = {
  ...EMPTY_CHECK, empty: false, labels: ["Component", "Supplier"], rels: ["SUPPLIED_BY"],
};

const APPROVED = {
  id: "CQ-0001", status: "approved", version: 2, author: "system", builtin: true,
  question: "단일 공급사에만 의존하는 부품은 무엇인가", persona: "buyer",
  cypher: "MATCH (c:Component)-[:SUPPLIED_BY]->(s:Supplier) WITH c, count(s) AS n WHERE n = 1 RETURN c.id AS id",
  params: {}, expectation: { kind: "min_rows", value: 1, text: "" }, gaps: [],
  comments: [{ by: "admin@example.com", at: "2026-12-14T09:00:00Z", text: "", kind: "status", to: "approved" }],
  runs: [{ at: "2026-12-14T09:05:00Z", by: "admin@example.com", status: "pass", stage: "data", detail: "12행 (기대: 1행 이상)", row_count: 12, latency_ms: 31, sample: [{ id: "AMZN-CMP-IC-00007" }] }],
  check: CHECK,
  last_run: { at: "2026-12-14T09:05:00Z", by: "admin@example.com", status: "pass", stage: "data", detail: "12행 (기대: 1행 이상)" },
};
const REVIEW = {
  id: "CQ-0006", status: "review", version: 1, author: "system",
  question: "특정 공급사가 공급하는 부품의 평균 리드타임은 얼마인가", persona: null,
  cypher: "MATCH (c:Component)-[r:SUPPLIED_BY]->(s:Supplier {id: $supplier_id}) RETURN avg(r.leadtime) AS d",
  params: { supplier_id: "AMZN-SUP1-050" }, expectation: { kind: "min_rows", value: 1, text: "" }, gaps: [],
  comments: [], runs: [], check: { ...CHECK, params: ["supplier_id"] }, last_run: null,
};
const DRAFT = {
  id: "CQ-0008", status: "draft", version: 1, author: "system",
  question: "창고별 재고가 안전재고 아래인 부품은 무엇인가", persona: "scm",
  cypher: "", params: {}, expectation: { kind: "min_rows", value: 1, text: "" }, gaps: ["재고", "창고"],
  comments: [], runs: [], check: EMPTY_CHECK, last_run: null,
};

const COVERAGE = {
  cq_count: 3, classes_covered: 2, classes_total: 22, relations_covered: 1, relations_total: 27,
  classes: [
    { label: "Component", ko: "부품", group: "bom", entry: true, cqs: ["CQ-0001", "CQ-0006"] },
    { label: "Plant", ko: "공장", group: "plant", entry: true, cqs: [] },
  ],
  relations: [{ rel: "SUPPLIED_BY", src: ["Component"], dst: ["Supplier"], cqs: ["CQ-0001"] }],
  gaps: [{ name: "재고", cqs: ["CQ-0008"] }, { name: "창고", cqs: ["CQ-0008"] }],
};

const SUGGESTION = {
  question: "창고별 재고가 안전재고 아래인 부품은 무엇인가", source: "model",
  classes: [
    { label: "Component", ko: "부품", group: "bom", entry: true, reason: "질문의 대상" },
    { label: "Plant", ko: "공장", group: "plant", entry: true, reason: "창고에 가장 가까운 클래스" },
  ],
  relations: [{ src: "Component", rel: "MADE_AT", dst: "Plant" }],
  entry_class: "Component", gaps: ["안전재고"],
  cypher: "MATCH (c:Component)-[:MADE_AT]->(p:Plant {id: $plant_id}) RETURN c.id AS id LIMIT 20",
  params: { plant_id: "AMZN-PLT-001" },
  check: { ...CHECK, labels: ["Component", "Plant"], rels: ["MADE_AT"], params: ["plant_id"] },
};

function list(store: "postgres" | "memory" = "postgres", cqs: unknown[] = [APPROVED, REVIEW, DRAFT]) {
  return { cqs, count: cqs.length, store };
}

const cypherBox = () => screen.getByLabelText("검증 질의") as HTMLTextAreaElement;

beforeEach(() => {
  for (const fn of Object.values(h.cqApi)) fn.mockReset();
  h.cqApi.coverage.mockResolvedValue(COVERAGE);
});

describe("/cq — register", () => {
  it("lists the questions with status and last verification, and opens the first", async () => {
    h.cqApi.list.mockResolvedValue(list());
    render(<CqPage />);
    const register = await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    const rows = within(register).getAllByRole("button");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText("CQ-0001")).toBeTruthy();
    expect(within(rows[0]).getByText("승인")).toBeTruthy();
    expect(within(rows[0]).getByText("검증 통과")).toBeTruthy();
    expect(within(rows[1]).getByText("검토 중")).toBeTruthy();
    expect(within(rows[1]).getByText("미검증")).toBeTruthy();
    expect(within(rows[2]).getByText("초안")).toBeTruthy();

    // The first one is open: its query, its ontology link and its run history.
    expect(cypherBox().value).toContain("SUPPLIED_BY");
    expect(screen.getByText("온톨로지 검사 통과")).toBeTruthy();
    expect(screen.getByText("부품 · Component")).toBeTruthy();
    expect(screen.getByText("12행 (기대: 1행 이상)")).toBeTruthy();
    expect(screen.queryByText(/메모리 저장소로 동작합니다/)).toBeNull();
  });

  it("warns that nothing is kept only when the API answers from memory", async () => {
    h.cqApi.list.mockResolvedValue(list("memory"));
    render(<CqPage />);
    expect(await screen.findByText(/메모리 저장소로 동작합니다/, {}, WAIT)).toBeTruthy();
  });

  it("shows coverage: classes without a CQ and the concepts the ontology lacks", async () => {
    h.cqApi.list.mockResolvedValue(list());
    render(<CqPage />);
    const coverage = await screen.findByRole("region", { name: "온톨로지 커버리지" }, WAIT);
    expect(coverage.textContent).toContain("2 / 22");
    expect(coverage.textContent).toContain("1 / 27");
    expect(within(coverage).getByText("CQ가 없는 클래스 1개")).toBeTruthy();
    expect(within(coverage).getByText("공장")).toBeTruthy();
    expect(within(coverage).getByText("재고")).toBeTruthy();
    expect(within(coverage).getAllByText("CQ-0008")).toHaveLength(2);
  });

  it("filters the register by status", async () => {
    h.cqApi.list.mockResolvedValue(list());
    render(<CqPage />);
    const register = await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.change(screen.getByLabelText("상태 필터"), { target: { value: "draft" } });
    expect(within(register).getAllByRole("button")).toHaveLength(1);
    expect(within(register).getByText("CQ-0008")).toBeTruthy();
  });
});

describe("/cq — figures", () => {
  it("offers the two cycle figures, closed until asked for, each opening full size in a new tab", async () => {
    h.cqApi.list.mockResolvedValue(list());
    render(<CqPage />);
    const figures = screen.getByTestId("cq-figures") as HTMLDetailsElement;
    expect(figures.open).toBe(false);
    expect(within(figures).getByText("그림으로 보기")).toBeTruthy();

    const images = within(figures).getAllByRole("img", { hidden: true }) as HTMLImageElement[];
    expect(images.map((i) => i.getAttribute("src"))).toEqual([
      "/figures/cq-cycle-ko-dark.png",
      "/figures/cq-ontology-link-ko-dark.png",
    ]);
    for (const img of images) {
      expect(img.alt.length).toBeGreaterThan(20);
      // A closed <details> must not pull 1.8 MB of PNG on every visit.
      expect(img.getAttribute("loading")).toBe("lazy");
      const link = img.closest("a") as HTMLAnchorElement;
      expect(link.getAttribute("href")).toBe(img.getAttribute("src"));
      expect(link.target).toBe("_blank");
      expect(link.rel).toContain("noopener");
      expect(link.getAttribute("aria-label")).toMatch(/새 탭에서 크게 보기$/);
    }
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
  });

  it("keeps the figures when the questions cannot be loaded", async () => {
    h.cqApi.list.mockRejectedValue(new ApiError(503, "store unavailable"));
    render(<CqPage />);
    await screen.findByRole("alert", {}, WAIT);
    expect(within(screen.getByTestId("cq-figures")).getAllByRole("img", { hidden: true })).toHaveLength(2);
  });
});

describe("/cq — define", () => {
  it("shows the API's reasons when a save is refused (422) and keeps the draft", async () => {
    h.cqApi.list.mockResolvedValue(list());
    h.cqApi.update.mockRejectedValue(new ApiError(422, "입력을 확인하세요", [
      "쓰기 구문 DELETE은 저장할 수 없습니다 (읽기 전용).",
    ]));
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.change(cypherBox(), { target: { value: "MATCH (c:Component) DELETE c" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    const alert = await screen.findByRole("alert", {}, WAIT);
    expect(within(alert).getByText("쓰기 구문 DELETE은 저장할 수 없습니다 (읽기 전용).")).toBeTruthy();
    expect(h.cqApi.update).toHaveBeenCalledWith("CQ-0001", expect.objectContaining({ version: 2 }));
    expect(cypherBox().value).toBe("MATCH (c:Component) DELETE c");
  });

  it("sends one typed value per $param the query uses", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    h.cqApi.update.mockImplementation(async (_id: string, body: Record<string, unknown>) => ({ ...REVIEW, ...body, version: 2 }));
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    expect((screen.getByLabelText("$supplier_id 값") as HTMLInputElement).value).toBe("AMZN-SUP1-050");

    fireEvent.change(cypherBox(), {
      target: { value: "MATCH (c:Component)-[r:SUPPLIED_BY]->(s:Supplier {id: $supplier_id}) WHERE r.leadtime > $days RETURN c.id AS id" },
    });
    fireEvent.change(screen.getByLabelText("$days 값"), { target: { value: "30" } });
    fireEvent.change(screen.getByLabelText("$days 형식"), { target: { value: "number" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => expect(h.cqApi.update).toHaveBeenCalledTimes(1));
    expect(h.cqApi.update.mock.calls[0][1]).toMatchObject({
      version: 1, params: { supplier_id: "AMZN-SUP1-050", days: 30 },
    });
    expect(await screen.findByText("CQ-0006 · v2", {}, WAIT)).toBeTruthy();
  });

  it("applies a suggestion to the editor without saving anything", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [DRAFT]));
    h.cqApi.suggest.mockResolvedValue(SUGGESTION);
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    expect(cypherBox().value).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "온톨로지 연결 제안" }));
    const panel = await screen.findByTestId("cq-suggestion", {}, WAIT);
    expect(h.cqApi.suggest).toHaveBeenCalledWith("창고별 재고가 안전재고 아래인 부품은 무엇인가", "scm");
    expect(within(panel).getByText("모델 제안")).toBeTruthy();
    expect(within(panel).getByText("부품 · Component")).toBeTruthy();
    expect(within(panel).getByText("진입 노드")).toBeTruthy();
    expect(within(panel).getByText("(Component)-[:MADE_AT]->(Plant)")).toBeTruthy();
    expect(within(panel).getByText("안전재고")).toBeTruthy();
    // Nothing reaches the editor until it is applied.
    expect(cypherBox().value).toBe("");

    fireEvent.click(within(panel).getByRole("button", { name: "초안을 편집기에 적용" }));
    expect(cypherBox().value).toBe(SUGGESTION.cypher);
    expect((screen.getByLabelText("$plant_id 값") as HTMLInputElement).value).toBe("AMZN-PLT-001");
    expect((screen.getByLabelText("온톨로지에 없는 개념") as HTMLInputElement).value).toBe("재고, 창고, 안전재고");
    expect(screen.getByText("초안을 편집기에 적용했습니다. 아직 저장하지 않았습니다")).toBeTruthy();
    expect(screen.getByText("저장하지 않은 변경")).toBeTruthy();
    expect(h.cqApi.update).not.toHaveBeenCalled();
    expect(h.cqApi.create).not.toHaveBeenCalled();
  });

  it("labels a rule-based suggestion as such", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [DRAFT]));
    h.cqApi.suggest.mockResolvedValue({ ...SUGGESTION, source: "rules", cypher: "", params: {}, relations: [] });
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.click(screen.getByRole("button", { name: "온톨로지 연결 제안" }));
    const panel = await screen.findByTestId("cq-suggestion", {}, WAIT);
    expect(within(panel).getByText("규칙 기반 제안")).toBeTruthy();
    expect(within(panel).getByText(/검증 질의 초안을 만들지 못했습니다/)).toBeTruthy();
  });

  it("says when the guardrail refused the question and the rules answered instead", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [DRAFT]));
    h.cqApi.suggest.mockResolvedValue({ ...SUGGESTION, source: "rules", guardrail_blocked: true });
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.click(screen.getByRole("button", { name: "온톨로지 연결 제안" }));
    const panel = await screen.findByTestId("cq-suggestion", {}, WAIT);
    const notice = within(panel).getByRole("status");
    expect(notice.textContent).toBe("가드레일이 질문을 차단해 모델을 호출하지 않았습니다. 규칙 기반 제안입니다");
    expect(notice.className).toContain("notice-warn");
    expect(within(panel).getByText("규칙 기반 제안")).toBeTruthy();
  });

  it("shows no guardrail line for an ordinary suggestion", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [DRAFT]));
    h.cqApi.suggest.mockResolvedValue({ ...SUGGESTION, guardrail_blocked: false });
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.click(screen.getByRole("button", { name: "온톨로지 연결 제안" }));
    const panel = await screen.findByTestId("cq-suggestion", {}, WAIT);
    expect(within(panel).queryByRole("status")).toBeNull();
  });

  it("holds 'N행 이하' to 99 and leaves 'N행 이상' at 100", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    h.cqApi.update.mockImplementation(async (_id: string, body: Record<string, unknown>) => ({ ...REVIEW, ...body, version: 2 }));
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    const value = screen.getByLabelText("기대 행 수") as HTMLInputElement;
    fireEvent.change(value, { target: { value: "100" } });
    expect(value.value).toBe("100");
    expect(value.max).toBe("100");

    // Switching to "at most" pulls the value under the cap; typing above it does not stick.
    fireEvent.change(screen.getByLabelText("기대 결과"), { target: { value: "max_rows" } });
    expect(value.value).toBe("99");
    expect(value.max).toBe("99");
    fireEvent.change(value, { target: { value: "100" } });
    expect(value.value).toBe("99");
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    await waitFor(() => expect(h.cqApi.update).toHaveBeenCalledTimes(1));
    expect(h.cqApi.update.mock.calls[0][1].expectation).toEqual({ kind: "max_rows", value: 99, text: "" });
  });

  it("still shows the API's reason if it refuses an expectation (422)", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    h.cqApi.update.mockRejectedValue(new ApiError(422, "입력을 확인하세요", [
      "'행 수 이하' 기대값은 99 이하여야 합니다 (검증은 100행까지만 읽습니다).",
    ]));
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.change(screen.getByLabelText("기대 결과"), { target: { value: "max_rows" } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
    const alert = await screen.findByRole("alert", {}, WAIT);
    expect(within(alert).getByText("'행 수 이하' 기대값은 99 이하여야 합니다 (검증은 100행까지만 읽습니다).")).toBeTruthy();
  });

  it("creates a new question as a draft", async () => {
    h.cqApi.list.mockResolvedValue(list());
    h.cqApi.create.mockImplementation(async (body: Record<string, unknown>) => ({
      ...DRAFT, ...body, id: "CQ-0009", gaps: [], author: "admin@example.com",
    }));
    render(<CqPage />);
    fireEvent.click(await screen.findByRole("button", { name: "새 질문" }, WAIT));
    expect(screen.getByRole("button", { name: "저장" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("질문"), { target: { value: "  CBAM 대상 부품은 무엇인가  " } });
    fireEvent.click(screen.getByRole("button", { name: "저장" }));

    await waitFor(() => expect(h.cqApi.create).toHaveBeenCalledTimes(1));
    expect(h.cqApi.create.mock.calls[0][0]).toEqual({
      question: "CBAM 대상 부품은 무엇인가", persona: null, cypher: "", params: {},
      expectation: { kind: "min_rows", value: 1, text: "" }, gaps: [],
    });
    expect(await screen.findByText("CQ-0009 · v1", {}, WAIT)).toBeTruthy();
    // Coverage is derived from the CQs, so it is read again after a save.
    await waitFor(() => expect(h.cqApi.coverage).toHaveBeenCalledTimes(2));
  });
});

describe("/cq — share and verify", () => {
  it("offers only the transitions the status allows", async () => {
    h.cqApi.list.mockResolvedValue(list());
    render(<CqPage />);
    const share = await screen.findByRole("region", { name: "검토와 공유" }, WAIT);
    // approved → review | retired
    expect(within(share).getAllByRole("button").map((b) => b.textContent)).toEqual(["재검토", "폐기", "의견 등록"]);
    fireEvent.click(screen.getByRole("button", { name: /CQ-0006/ }));
    expect(within(screen.getByRole("region", { name: "검토와 공유" })).getAllByRole("button").map((b) => b.textContent))
      .toEqual(["승인", "초안으로 되돌리기", "폐기", "의견 등록"]);
  });

  it("shows why a status change was refused, next to the buttons", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [DRAFT]));
    h.cqApi.setStatus.mockRejectedValue(new ApiError(422, "입력을 확인하세요", [
      "검증 질의가 없는 CQ는 검토나 승인으로 넘길 수 없습니다.",
    ]));
    render(<CqPage />);
    const share = await screen.findByRole("region", { name: "검토와 공유" }, WAIT);
    fireEvent.change(within(share).getByLabelText("상태 변경 메모"), { target: { value: "검토 부탁드립니다" } });
    fireEvent.click(within(share).getByRole("button", { name: "검토 요청" }));
    expect(await within(share).findByText("검증 질의가 없는 CQ는 검토나 승인으로 넘길 수 없습니다.", {}, WAIT)).toBeTruthy();
    expect(h.cqApi.setStatus).toHaveBeenCalledWith("CQ-0008", "review", "검토 부탁드립니다");
  });

  it("approves a question in review and records the change", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    h.cqApi.setStatus.mockResolvedValue({
      ...REVIEW, status: "approved",
      comments: [{ by: "admin@example.com", at: "2026-12-14T10:00:00Z", text: "데이터 확인", kind: "status", to: "approved" }],
    });
    render(<CqPage />);
    const share = await screen.findByRole("region", { name: "검토와 공유" }, WAIT);
    fireEvent.click(within(share).getByRole("button", { name: "승인" }));
    expect(await within(share).findByText("상태를 승인으로 바꿈: 데이터 확인", {}, WAIT)).toBeTruthy();
    expect(within(share).getByRole("button", { name: "재검토" })).toBeTruthy();
  });

  it("verifies one question and shows a skipped run as skipped, with its reason", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    const run = {
      at: "2026-12-14T11:00:00Z", by: "admin@example.com", status: "skipped", stage: "data",
      detail: "그래프에 연결할 수 없어 데이터 검증을 건너뛰었습니다. 온톨로지 검사는 통과했습니다.",
    };
    h.cqApi.run.mockResolvedValue({ ...REVIEW, runs: [run], last_run: run });
    render(<CqPage />);
    const verify = await screen.findByRole("region", { name: "온톨로지 연결과 검증" }, WAIT);
    expect(within(verify).getByText("아직 검증하지 않았습니다")).toBeTruthy();
    fireEvent.click(within(verify).getByRole("button", { name: "검증 실행" }));

    const history = await within(verify).findByRole("list", { name: "검증 이력" }, WAIT);
    expect(within(history).getByText("검증 건너뜀")).toBeTruthy();
    expect(within(history).getByText("데이터 단계")).toBeTruthy();
    expect(within(history).getByText(/데이터 검증을 건너뛰었습니다/)).toBeTruthy();
    expect(within(history).queryByText("검증 통과")).toBeNull();
  });

  it("does not style a skipped data-stage run as a pass, in the register or the history", async () => {
    const cut = {
      at: "2026-12-14T11:00:00Z", by: "admin@example.com", status: "skipped", stage: "data", row_count: 100,
      detail: "결과가 32KB에서 잘려 '값 포함' 여부를 판정할 수 없습니다.",
    };
    h.cqApi.list.mockResolvedValue(list("postgres", [{ ...REVIEW, runs: [cut], last_run: cut }]));
    render(<CqPage />);
    const register = await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    const badge = within(register).getByText("검증 건너뜀");
    expect(badge.className).toBe("badge");
    const history = screen.getByRole("list", { name: "검증 이력" });
    expect(within(history).getByText("검증 건너뜀").className).toBe("badge");
    expect(within(history).getByText("결과가 32KB에서 잘려 '값 포함' 여부를 판정할 수 없습니다.")).toBeTruthy();
    expect(screen.queryByText("검증 통과")).toBeNull();
  });

  it("opens on the latest three runs and shows the rest on request", async () => {
    const runs = [5, 4, 3, 2, 1].map((n) => ({
      at: `2026-12-1${n}T09:00:00Z`, by: "admin@example.com", status: "pass", stage: "data", detail: `${n}번째 검증`,
    }));
    h.cqApi.list.mockResolvedValue(list("postgres", [{ ...REVIEW, runs, last_run: runs[0] }]));
    render(<CqPage />);
    const history = await screen.findByRole("list", { name: "검증 이력" }, WAIT);
    expect(within(history).getAllByRole("listitem")).toHaveLength(3);
    expect(within(history).getByText("5번째 검증")).toBeTruthy();
    expect(within(history).queryByText("2번째 검증")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "이전 검증 2건 더 보기" }));
    expect(within(history).getAllByRole("listitem")).toHaveLength(5);
    expect(within(history).getByText("1번째 검증")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "최근 3건만 보기" }));
    expect(within(history).getAllByRole("listitem")).toHaveLength(3);
  });

  it("does not verify or move a question with unsaved changes", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    render(<CqPage />);
    await screen.findByRole("list", { name: "역량 질문 목록" }, WAIT);
    fireEvent.change(screen.getByLabelText("질문"), { target: { value: "바뀐 질문" } });
    expect(screen.getByRole("button", { name: "검증 실행" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByRole("button", { name: "승인" }).hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("저장하지 않은 변경이 있으면 상태를 바꾸지 못합니다")).toBeTruthy();
  });

  it("runs every question and reports the counts", async () => {
    h.cqApi.list.mockResolvedValue(list());
    const failed = { at: "2026-12-14T11:00:00Z", by: "a", status: "fail", stage: "ontology", detail: "온톨로지에 없는 이름: Warehouse" };
    h.cqApi.runAll.mockResolvedValue({
      total: 3, pass: 1, fail: 1, skipped: 1, error: 0,
      cqs: [APPROVED, { ...REVIEW, runs: [failed], last_run: failed }, DRAFT],
    });
    render(<CqPage />);
    fireEvent.click(await screen.findByRole("button", { name: "전체 검증" }, WAIT));
    expect(await screen.findByText("3건 중 통과 1, 실패 1, 건너뜀 1, 오류 0", {}, WAIT)).toBeTruthy();
    const register = screen.getByRole("list", { name: "역량 질문 목록" });
    expect(within(within(register).getAllByRole("button")[1]).getByText("검증 실패")).toBeTruthy();
  });

  it("adds a comment", async () => {
    h.cqApi.list.mockResolvedValue(list("postgres", [REVIEW]));
    h.cqApi.comment.mockResolvedValue({
      ...REVIEW, comments: [{ by: "admin@example.com", at: "2026-12-14T12:00:00Z", text: "리드타임 단위를 확인해 주세요", kind: "comment" }],
    });
    render(<CqPage />);
    const share = await screen.findByRole("region", { name: "검토와 공유" }, WAIT);
    fireEvent.change(within(share).getByLabelText("의견"), { target: { value: " 리드타임 단위를 확인해 주세요 " } });
    fireEvent.click(within(share).getByRole("button", { name: "의견 등록" }));
    expect(await within(share).findByText("리드타임 단위를 확인해 주세요", {}, WAIT)).toBeTruthy();
    expect(h.cqApi.comment).toHaveBeenCalledWith("CQ-0006", "리드타임 단위를 확인해 주세요");
    expect((within(share).getByLabelText("의견") as HTMLTextAreaElement).value).toBe("");
  });

  it("offers no delete on a seeded question", async () => {
    h.cqApi.list.mockResolvedValue(list());
    render(<CqPage />);
    expect(await screen.findByText("기본 제공 질문은 삭제하지 않고 폐기합니다", {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "삭제" })).toBeNull();
  });

  it("deletes only after a second, explicit confirmation", async () => {
    // Only a question a user wrote can be deleted.
    const mine = { ...APPROVED, author: "me@example.com", builtin: false };
    h.cqApi.list.mockResolvedValue(list("postgres", [mine, REVIEW, DRAFT]));
    h.cqApi.remove.mockResolvedValue({ deleted: true });
    render(<CqPage />);
    fireEvent.click(await screen.findByRole("button", { name: "삭제" }, WAIT));
    expect(h.cqApi.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "삭제 확인" }));
    await waitFor(() => expect(h.cqApi.remove).toHaveBeenCalledWith("CQ-0001"));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "역량 질문 목록" })).getAllByRole("button")).toHaveLength(2));
  });
});
