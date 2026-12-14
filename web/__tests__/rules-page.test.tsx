import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ rulesApi: { list: vi.fn(), run: vi.fn() } }));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  rulesApi: h.rulesApi,
}));

import { ApiError } from "@/lib/api-client";
import RulesPage from "@/app/rules/page";

const WAIT = { timeout: 3000 };

const RULES = [
  {
    id: "RANGE-SUPPLIED_BY", kind: "range", title: "SUPPLIED_BY는 Component에서 Supplier로 향한다", severity: "violation",
    labels: ["Component", "Supplier"], rels: ["SUPPLIED_BY"],
    cypher: "MATCH (a)-[:SUPPLIED_BY]->(b) WHERE NOT a:Component RETURN a.id AS source",
    sparql: "SELECT ?source WHERE { ?source mfg:suppliedBy ?target }",
    shacl: "mfg:SuppliedByShape a sh:NodeShape .",
  },
  {
    id: "CARD-Component-SUPPLIED_BY-out-MIN2", kind: "cardinality", title: "부품은 공급사를 둘 이상 둔다", severity: "warning",
    labels: ["Component"], rels: ["SUPPLIED_BY"],
    cypher: "MATCH (c:Component) RETURN c.id AS id", sparql: "SELECT ?id WHERE { }", shacl: "sh:minCount 2 .",
  },
  {
    id: "BIZ-OPEN-INCIDENT-8D", kind: "custom", title: "심각 품질 이슈에는 8D 보고서가 있다", severity: "violation",
    labels: ["QualityIncident"], rels: ["HAS_8D"],
    cypher: "MATCH (q:QualityIncident) RETURN q.id AS id", sparql: null, shacl: null,
  },
];

const SYNTHETIC_RUN = {
  graph: "synthetic", _synthetic: true, ran_at: 1797254681, total: 3, pass: 1, fail: 0, warn: 1, skipped: 1, error: 0,
  results: [
    { rule_id: "RANGE-SUPPLIED_BY", status: "pass", violations: 0 },
    {
      rule_id: "CARD-Component-SUPPLIED_BY-out-MIN2", status: "warn", violations: 50, more: true,
      sample: [{ id: "AMZN-CMP-IC-00007", found: 1 }],
    },
    { rule_id: "BIZ-OPEN-INCIDENT-8D", status: "skipped", violations: 0, detail: "그래프에 연결해야 실행합니다." },
  ],
};

beforeEach(() => {
  for (const fn of Object.values(h.rulesApi)) fn.mockReset();
});

describe("/rules", () => {
  it("lists the rules and says nothing has run yet", async () => {
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: null });
    render(<RulesPage />);
    expect(await screen.findByText("부품은 공급사를 둘 이상 둔다", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("RANGE-SUPPLIED_BY")).toBeTruthy();
    expect(screen.getByText("3 / 3건")).toBeTruthy();
    expect(screen.getByText("아직 실행하지 않았습니다")).toBeTruthy();
    // No run: no figures and no synthetic notice — not a row of zeros.
    expect(screen.queryByText("전체 규칙")).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect((screen.getByLabelText("실행 결과") as HTMLSelectElement).disabled).toBe(true);
  });

  it("says a run was on the generated dataset and shows a capped count as 50+", async () => {
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: null });
    h.rulesApi.run.mockResolvedValue(SYNTHETIC_RUN);
    render(<RulesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "규칙 실행" }, WAIT));

    const notice = await screen.findByRole("status", {}, WAIT);
    expect(notice.textContent).toContain("생성 데이터셋으로 평가했습니다");
    expect(notice.textContent).toContain("적재된 그래프의 결과가 아닙니다");
    expect(screen.getByText(/대상 생성 데이터셋/)).toBeTruthy();
    expect(screen.getByText("50+")).toBeTruthy();

    // The rule that needs attention is listed first; a skipped rule has no count.
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("경고")).toBeTruthy();
    const skipped = rows.find((r) => within(r).queryByText("BIZ-OPEN-INCIDENT-8D"))!;
    expect(within(skipped).getByText("건너뜀")).toBeTruthy();
    expect(within(skipped).getByText("—")).toBeTruthy();
  });

  it("shows no dataset notice for a run on Neptune", async () => {
    h.rulesApi.list.mockResolvedValue({
      rules: RULES, count: 3,
      last_run: { ...SYNTHETIC_RUN, graph: "neptune", _synthetic: false },
    });
    render(<RulesPage />);
    expect(await screen.findByText(/대상 Neptune/, {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("전체 규칙")).toBeTruthy();
  });

  it("opens a rule to its three forms and its sample violations", async () => {
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: SYNTHETIC_RUN });
    render(<RulesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "CARD-Component-SUPPLIED_BY-out-MIN2 펼치기" }, WAIT));
    expect(screen.getByText("MATCH (c:Component) RETURN c.id AS id")).toBeTruthy();
    expect(screen.getByText("위반 예시 1건 (전체 50+건 중 일부)")).toBeTruthy();
    expect(screen.getByText("AMZN-CMP-IC-00007").className).toContain("part-tag");
    fireEvent.click(screen.getByRole("tab", { name: "SPARQL" }));
    expect(screen.getByText("SELECT ?id WHERE { }")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "SHACL" }));
    expect(screen.getByText("sh:minCount 2 .")).toBeTruthy();
  });

  it("says a hand-written rule has no SPARQL form instead of showing an empty block", async () => {
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: SYNTHETIC_RUN });
    render(<RulesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "BIZ-OPEN-INCIDENT-8D 펼치기" }, WAIT));
    expect(screen.getByText("그래프에 연결해야 실행합니다.")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "SPARQL" }));
    expect(screen.getByText(/직접 작성한 규칙은 SPARQL 형태가 없습니다/)).toBeTruthy();
  });

  it("filters by kind", async () => {
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: null });
    render(<RulesPage />);
    await screen.findByText("3 / 3건", {}, WAIT);
    fireEvent.change(screen.getByLabelText("규칙 종류"), { target: { value: "custom" } });
    expect(screen.getByText("1 / 3건")).toBeTruthy();
    expect(screen.queryByText("RANGE-SUPPLIED_BY")).toBeNull();
  });

  it("keeps the list and reports a failed run", async () => {
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: null });
    h.rulesApi.run.mockRejectedValue(new ApiError(503, "저장소에 연결할 수 없습니다"));
    render(<RulesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "규칙 실행" }, WAIT));
    const alert = await screen.findByRole("alert", {}, WAIT);
    expect(alert.textContent).toContain("규칙을 실행하지 못했습니다");
    expect(screen.getByText("RANGE-SUPPLIED_BY")).toBeTruthy();
  });

  it("offers a retry when the list cannot be loaded", async () => {
    h.rulesApi.list.mockRejectedValueOnce(new Error("/rules → 502"));
    h.rulesApi.list.mockResolvedValue({ rules: RULES, count: 3, last_run: null });
    render(<RulesPage />);
    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toContain("규칙 목록을 불러오지 못했습니다");
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("3 / 3건", {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
