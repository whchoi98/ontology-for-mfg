import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PersonaProvider } from "@/lib/persona-context";

const h = vi.hoisted(() => ({
  api: {
    search: vi.fn(), insights: vi.fn(), specMatch: vi.fn(), compliance: vi.fn(),
    lanes: vi.fn(), reroute: vi.fn(), rfm: vi.fn(), esg: vi.fn(), pdm: vi.fn(),
  },
}));

vi.mock("@/lib/api-client", () => ({ api: h.api }));
vi.mock("@/components/CytoscapeView", () => ({ CytoscapeView: () => <div data-testid="cy" /> }));
vi.mock("@/components/SCMMap", () => ({ SCMMap: () => <div data-testid="map" /> }));

import SearchPage from "@/app/search/page";
import InsightsPage from "@/app/insights/page";
import SpecPage from "@/app/spec/page";
import RfmPage from "@/app/rfm/page";
import EsgPage from "@/app/esg/page";
import PdmPage from "@/app/pdm/page";
import CompliancePage from "@/app/compliance/page";
import LanePage from "@/app/lane/page";

const WAIT = { timeout: 3000 };
const boom = () => Promise.reject(new Error("/x → 503"));

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function renderWithPersona(ui: React.ReactElement) {
  return render(<PersonaProvider>{ui}</PersonaProvider>);
}

beforeEach(() => {
  for (const fn of Object.values(h.api)) fn.mockReset();
  localStorage.clear();
});

describe("forms keep to the API's input bounds", () => {
  it("spec does not send an empty requirement", () => {
    renderWithPersona(<SpecPage />);
    const submit = screen.getByRole("button", { name: "매칭" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    const box = screen.getByPlaceholderText(/AEC-Q100 Grade 0/) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "   " } });
    expect(submit.disabled).toBe(true);
    fireEvent.submit(box.closest("form")!);
    expect(h.api.specMatch).not.toHaveBeenCalled();

    h.api.specMatch.mockResolvedValue({ candidates: [], subgraph: { nodes: [], edges: [] } });
    fireEvent.change(box, { target: { value: "5V" } });
    expect(submit.disabled).toBe(false);
  });

  it("text inputs carry the API's max length", () => {
    const spec = renderWithPersona(<SpecPage />);
    expect((screen.getByPlaceholderText(/AEC-Q100 Grade 0/) as HTMLTextAreaElement).maxLength).toBe(2000);
    spec.unmount();
    const search = renderWithPersona(<SearchPage />);
    expect((screen.getByPlaceholderText(/BGA 패키지/) as HTMLInputElement).maxLength).toBe(500);
    search.unmount();
    renderWithPersona(<InsightsPage />);
    expect((screen.getByPlaceholderText(/납기 준수율/) as HTMLInputElement).maxLength).toBe(1000);
  });
});

describe("spec shows the fields the API sends", () => {
  // The page used to read `score` / `standards`; the API sends `rerank_score`
  // and `shared_standards` (synthetic) or `standards` (OpenSearch documents).
  it("renders the rerank score and each candidate's standards", async () => {
    h.api.specMatch.mockResolvedValue({
      candidates: [
        { id: "C1", name: "Alpha MCU", rerank_score: 0.912, shared_standards: ["AEC-Q100"] },
        { id: "C2", name: "Beta MCU", rerank_score: 0.5, standards: ["JESD22"] },
        { id: "C3", name: "Gamma MCU" },
      ],
      subgraph: { nodes: [], edges: [] },
    });
    renderWithPersona(<SpecPage />);
    fireEvent.change(screen.getByPlaceholderText(/AEC-Q100 Grade 0/), { target: { value: "5V" } });
    fireEvent.click(screen.getByRole("button", { name: "매칭" }));

    expect(await screen.findByText(/0\.912/, {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/0\.500/)).toBeTruthy();
    expect(screen.getByText("AEC-Q100")).toBeTruthy();
    expect(screen.getByText("JESD22")).toBeTruthy();
    // No score, no standards: a dash, never a made-up value.
    const bare = screen.getByText("Gamma MCU").closest("li")!;
    expect(within(bare).getAllByText(/—/).length).toBe(2);
  });
});

describe("W4 — failed requests release the loading state and show an error", () => {
  it("search", async () => {
    h.api.search.mockImplementation(boom);
    renderWithPersona(<SearchPage />);
    fireEvent.change(screen.getByPlaceholderText(/BGA 패키지/), { target: { value: "BGA" } });
    fireEvent.click(screen.getByRole("button", { name: "검색" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "검색" })).toBeTruthy();
  });

  it("insights", async () => {
    h.api.insights.mockImplementation(boom);
    renderWithPersona(<InsightsPage />);
    fireEvent.change(screen.getByPlaceholderText(/납기 준수율/), { target: { value: "OTD" } });
    fireEvent.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
  });

  it("spec", async () => {
    h.api.specMatch.mockImplementation(boom);
    renderWithPersona(<SpecPage />);
    fireEvent.change(screen.getByPlaceholderText(/AEC-Q100 Grade 0/), { target: { value: "5V" } });
    fireEvent.click(screen.getByRole("button", { name: "매칭" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "매칭" })).toBeTruthy();
  });

  it("rfm", async () => {
    h.api.rfm.mockImplementation(boom);
    renderWithPersona(<RfmPage />);
    fireEvent.click(screen.getByRole("button", { name: "분석" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "분석" })).toBeTruthy();
  });

  it("esg", async () => {
    h.api.esg.mockImplementation(boom);
    renderWithPersona(<EsgPage />);
    fireEvent.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
  });

  it("pdm", async () => {
    h.api.pdm.mockImplementation(boom);
    renderWithPersona(<PdmPage />);
    fireEvent.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
  });

  it("compliance", async () => {
    h.api.compliance.mockImplementation(boom);
    renderWithPersona(<CompliancePage />);
    fireEvent.change(screen.getByPlaceholderText("예: AMZN-CMP-IC-00001"), { target: { value: "X" } });
    fireEvent.click(screen.getByRole("button", { name: "검사" }));
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "검사" })).toBeTruthy();
  });

  it("lane — initial load and reroute", async () => {
    h.api.lanes.mockImplementation(boom);
    h.api.reroute.mockImplementation(boom);
    renderWithPersona(<LanePage />);
    expect(await screen.findByRole("alert", {}, WAIT)).toBeTruthy();
    expect(screen.queryByText("Lane 데이터 로딩 중...")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /IRA 2026 발효/ }));
    expect(await screen.findByText(/IRA_2026 재경로 계산 실패/, {}, WAIT)).toBeTruthy();
  });
});

describe("W5 — sample chips use their own persona; no overlapping submits", () => {
  it("search", async () => {
    const d = deferred<{ hits: unknown[]; subgraph: unknown }>();
    h.api.search.mockReturnValue(d.promise);
    renderWithPersona(<SearchPage />);
    fireEvent.click(screen.getByRole("button", { name: /차량용 -40°C 보장 BGA 패키지/ }));
    await waitFor(() => expect(h.api.search).toHaveBeenCalledTimes(1), WAIT);
    expect(h.api.search.mock.calls[0][1]).toBe("engineer");

    // Second submit while in flight is ignored.
    fireEvent.click(screen.getByRole("button", { name: "검색 중..." }));
    await new Promise((r) => setTimeout(r, 600));
    expect(h.api.search).toHaveBeenCalledTimes(1);

    d.resolve({ hits: [{ id: "C1", name: "BGA-1" }], subgraph: { nodes: [], edges: [] } });
    expect(await screen.findByText("BGA-1", {}, WAIT)).toBeTruthy();
  });

  it("insights", async () => {
    const d = deferred<Record<string, unknown>>();
    h.api.insights.mockReturnValue(d.promise);
    renderWithPersona(<InsightsPage />);
    fireEvent.click(screen.getByRole("button", { name: /Plant별 Scope/ }));
    await waitFor(() => expect(h.api.insights).toHaveBeenCalledTimes(1), WAIT);
    expect(h.api.insights.mock.calls[0][1]).toBe("scm");

    fireEvent.click(screen.getByRole("button", { name: "조회 중..." }));
    await new Promise((r) => setTimeout(r, 400));
    expect(h.api.insights).toHaveBeenCalledTimes(1);

    d.resolve({ summary: "Scope 3 비중이 가장 큼" });
    expect(await screen.findByText("Scope 3 비중이 가장 큼", {}, WAIT)).toBeTruthy();
  });
});

/** Lets the promise callbacks queued by a resolved request run inside act(). */
async function settle() {
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
}

describe("latest request wins — an overlapping older response is dropped", () => {
  it("compliance — a slow first check does not replace the verdict of the second", async () => {
    const first = deferred<Record<string, unknown>>();
    const second = deferred<Record<string, unknown>>();
    h.api.compliance.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderWithPersona(<CompliancePage />);
    const input = screen.getByPlaceholderText("예: AMZN-CMP-IC-00001");

    fireEvent.change(input, { target: { value: "AMZN-CMP-IC-00001" } });
    fireEvent.click(screen.getByRole("button", { name: "검사" }));
    fireEvent.change(input, { target: { value: "AMZN-CMP-IC-00002" } });
    fireEvent.click(screen.getByRole("button", { name: "검사 중..." }));
    await waitFor(() => expect(h.api.compliance).toHaveBeenCalledTimes(2), WAIT);

    second.resolve({ status: "non_compliant", compliant: false, violations: [], component: { id: "AMZN-CMP-IC-00002" } });
    expect(await screen.findByText("부적합 (Non-Compliant)", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "검사" })).toBeTruthy();

    // The first check answers last: its "적합" must not overwrite part 00002's verdict.
    first.resolve({ status: "compliant", compliant: true, violations: [], component: { id: "AMZN-CMP-IC-00001" } });
    await settle();
    expect(screen.queryByText("적합 (Compliant)")).toBeNull();
    expect(screen.getByText("부적합 (Non-Compliant)")).toBeTruthy();
    expect(screen.getByText(/AMZN-CMP-IC-00002/)).toBeTruthy();
  });

  it("compliance — a late failure of the first check does not put an error over the second", async () => {
    const first = deferred<Record<string, unknown>>();
    h.api.compliance
      .mockReturnValueOnce(first.promise.then(() => { throw new Error("/compliance → 504"); }))
      .mockResolvedValueOnce({ status: "compliant", compliant: true, violations: [] });
    renderWithPersona(<CompliancePage />);
    const input = screen.getByPlaceholderText("예: AMZN-CMP-IC-00001");

    fireEvent.change(input, { target: { value: "AMZN-CMP-IC-00001" } });
    fireEvent.click(screen.getByRole("button", { name: "검사" }));
    fireEvent.change(input, { target: { value: "AMZN-CMP-IC-00002" } });
    fireEvent.click(screen.getByRole("button", { name: "검사 중..." }));
    expect(await screen.findByText("적합 (Compliant)", {}, WAIT)).toBeTruthy();

    first.resolve({});
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("적합 (Compliant)")).toBeTruthy();
  });

  it("pdm — the older plant's answer neither shows nor ends the loading state", async () => {
    const first = deferred<Record<string, unknown>>();
    const second = deferred<Record<string, unknown>>();
    h.api.pdm.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderWithPersona(<PdmPage />);

    fireEvent.click(screen.getByRole("button", { name: "조회" }));
    fireEvent.change(screen.getByRole("combobox", { name: "공장 선택" }), { target: { value: "AMZN-PLANT-018" } });
    fireEvent.click(screen.getByRole("button", { name: "조회 중..." }));
    await waitFor(() => expect(h.api.pdm).toHaveBeenCalledTimes(2), WAIT);
    expect(h.api.pdm.mock.calls.map((c) => c[0])).toEqual(["AMZN-PLANT-001", "AMZN-PLANT-018"]);

    first.resolve({ sensors: [{ sensor_id: "SENSOR-OLD", metric: "rpm", unit: "rpm", plant_id: "AMZN-PLANT-001" }], alerts: [] });
    await settle();
    expect(screen.queryByText("SENSOR-OLD")).toBeNull();
    expect(screen.getByRole("button", { name: "조회 중..." })).toBeTruthy();

    second.resolve({ sensors: [{ sensor_id: "SENSOR-NEW", metric: "rpm", unit: "rpm", plant_id: "AMZN-PLANT-018" }], alerts: [] });
    expect(await screen.findByText("SENSOR-NEW", {}, WAIT)).toBeTruthy();
    expect(screen.queryByText("SENSOR-OLD")).toBeNull();
    expect(screen.getByRole("button", { name: "조회" })).toBeTruthy();
  });

  it("rfm — the earlier tier's ranking does not overwrite the newer one", async () => {
    const first = deferred<Record<string, unknown>>();
    const second = deferred<Record<string, unknown>>();
    h.api.rfm.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    renderWithPersona(<RfmPage />);

    fireEvent.click(screen.getByRole("button", { name: "분석" }));
    fireEvent.change(screen.getByRole("combobox", { name: "협력사 Tier" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "분석 중..." }));
    await waitFor(() => expect(h.api.rfm).toHaveBeenCalledTimes(2), WAIT);

    second.resolve({ tier: 2, ranked: [{ id: "SUP-2", name: "Tier2 협력사", composite: 0.9 }] });
    expect(await screen.findAllByText("Tier2 협력사", {}, WAIT)).not.toHaveLength(0);
    first.resolve({ tier: 1, ranked: [{ id: "SUP-1", name: "Tier1 협력사", composite: 0.8 }] });
    await settle();
    expect(screen.queryByText("Tier1 협력사")).toBeNull();
    expect(screen.getAllByText("Tier2 협력사")).not.toHaveLength(0);
  });
});

describe("pdm — real API shape and simulated alarms (L)", () => {
  it("marks simulated alarms and renders value / threshold in the sensor's unit", async () => {
    h.api.pdm.mockResolvedValue({
      sensors: [
        { sensor_id: "AMZN-SENSOR-00001", metric: "temp_c", unit: "°C", plant_id: "AMZN-PLANT-001" },
        { sensor_id: "AMZN-SENSOR-00002", metric: "rpm", unit: "rpm", plant_id: "AMZN-PLANT-001" },
        { sensor_id: "AMZN-SENSOR-00003", metric: "vibration_rms_g", unit: "g", plant_id: "AMZN-PLANT-001" },
      ],
      alerts: [
        {
          sensor_id: "AMZN-SENSOR-00001", metric: "temp_c", unit: "°C", plant_id: "AMZN-PLANT-001",
          value: 92.4, threshold: 85, severity: "CRITICAL", simulated: true,
          message: "temp_c 92.4°C — 임계값 85.0°C 초과", ts: "2026-12-13T00:00:00+00:00",
        },
        {
          sensor_id: "AMZN-SENSOR-00003", metric: "vibration_rms_g", unit: "g", plant_id: "AMZN-PLANT-001",
          value: 1.17, threshold: 1.2, severity: "WARNING", simulated: true,
          message: "vibration_rms_g 1.17g — 임계값 1.2g 근접", ts: "2026-12-13T00:00:00+00:00",
        },
      ],
      alerts_simulated: true,
      _synthetic: false,
    });
    renderWithPersona(<PdmPage />);
    fireEvent.click(screen.getByRole("button", { name: "조회" }));

    expect(await screen.findByText("시뮬레이션 값", {}, WAIT)).toBeTruthy();
    // The default option is a real Plant id (AMZN-PLANT-NNN), not the old PLANT-KR-01.
    expect(h.api.pdm).toHaveBeenCalledWith("AMZN-PLANT-001");
    expect(screen.getByText(/실제 설비 상태가 아닙니다/)).toBeTruthy();
    expect(screen.queryByText(/즉시 점검 필요/)).toBeNull();
    expect(screen.getByText("측정값 92.4 °C / 임계값 85 °C")).toBeTruthy();
    expect(screen.getByText("측정값 1.17 g / 임계값 1.2 g")).toBeTruthy();
    expect(screen.getByText("측정값 (시뮬레이션)")).toBeTruthy();

    // Sensor table: alarm state per sensor; a sensor without an alarm has no value.
    const hot = screen.getAllByText("AMZN-SENSOR-00001").map((el) => el.closest("tr")).find(Boolean)!;
    expect(within(hot).getByText("임계 초과")).toBeTruthy();
    expect(within(hot).getByText("92.4 °C")).toBeTruthy();
    const quiet = screen.getByText("AMZN-SENSOR-00002").closest("tr")!;
    expect(within(quiet).getByText("알람 없음")).toBeTruthy();
    expect(within(quiet).getByText("—")).toBeTruthy();
    const near = screen.getAllByText("AMZN-SENSOR-00003").map((el) => el.closest("tr")).find(Boolean)!;
    expect(within(near).getByText("임계 근접")).toBeTruthy();
    // Sensor list came from the graph → no synthetic notice.
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("survives missing alert fields and flags a synthetic sensor list", async () => {
    h.api.pdm.mockResolvedValue({
      sensors: [{ sensor_id: "AMZN-SENSOR-00009", metric: null, unit: null, plant_id: null }],
      alerts: [{ sensor_id: "AMZN-SENSOR-00009", message: "임계값 근접" }],
      _synthetic: true,
    });
    renderWithPersona(<PdmPage />);
    fireEvent.click(screen.getByRole("button", { name: "조회" }));

    expect(await screen.findByRole("status", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("임계값 근접")).toBeTruthy();
    // No simulation flag in this response → no marker, the plain alarm heading.
    expect(screen.queryByText("시뮬레이션 값")).toBeNull();
    expect(screen.getByText(/알람 1건 발생/)).toBeTruthy();
  });
});

describe("esg — real API shape (K)", () => {
  it("sums each scope over the returned plants and lists them, without turning gaps into 0", async () => {
    h.api.esg.mockResolvedValue({
      plants: {
        "AMZN-PLANT-001": { region: "KR", scope_1: 1000.5, scope_2: 2000, scope_3: 300 },
        "AMZN-PLANT-018": { region: "VN", scope_1: 500, scope_2: null, scope_3: 200 },
      },
      cbam_steel_per_100t_eur: 14800,
      _synthetic: false,
    });
    renderWithPersona(<EsgPage />);
    fireEvent.click(screen.getByRole("button", { name: "조회" }));

    expect(await screen.findByText("1,500.5 tCO₂e", {}, WAIT)).toBeTruthy();
    expect(h.api.esg).toHaveBeenCalledWith(undefined); // 전체 공장
    expect(screen.getByText("2,000 tCO₂e")).toBeTruthy();
    expect(screen.getByText("500 tCO₂e")).toBeTruthy();
    expect(screen.getByText("€14,800")).toBeTruthy();

    const row = screen.getByText("AMZN-PLANT-018").closest("tr")!;
    expect(within(row).getByText("VN")).toBeTruthy();
    expect(within(row).getByText("—")).toBeTruthy();   // scope 2 missing
    expect(within(row).getByText("700")).toBeTruthy(); // 500 + 200
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("sends the selected real plant id and flags synthetic values", async () => {
    h.api.esg.mockResolvedValue({
      plants: { "AMZN-PLANT-023": { region: "MX", scope_1: 10, scope_2: 20, scope_3: 30 } },
      cbam_steel_per_100t_eur: null,
      _synthetic: true,
    });
    renderWithPersona(<EsgPage />);
    fireEvent.change(screen.getByRole("combobox", { name: "공장 선택" }), { target: { value: "AMZN-PLANT-023" } });
    fireEvent.click(screen.getByRole("button", { name: "조회" }));

    expect(await screen.findByRole("status", {}, WAIT)).toBeTruthy();
    expect(h.api.esg).toHaveBeenCalledWith("AMZN-PLANT-023");
    expect(screen.getByText("10 tCO₂e")).toBeTruthy();
  });

  it("says so when no plant comes back", async () => {
    h.api.esg.mockResolvedValue({ plants: {}, cbam_steel_per_100t_eur: 14800, _synthetic: false });
    renderWithPersona(<EsgPage />);
    fireEvent.click(screen.getByRole("button", { name: "조회" }));
    expect(await screen.findByText("조회된 공장 배출 데이터가 없습니다.", {}, WAIT)).toBeTruthy();
  });
});
