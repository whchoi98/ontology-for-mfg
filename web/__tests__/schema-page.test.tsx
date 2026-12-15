import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ ontologySchema: vi.fn() }));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  ontologySchema: h.ontologySchema,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    <a href={href} {...rest}>{children}</a>,
}));
// The canvas is Cytoscape's: the page only hands it the class in view.
vi.mock("@/components/SchemaGraph", () => ({
  SchemaGraph: ({ selected, onSelect }: { selected?: string | null; onSelect?: (label: string) => void }) => (
    <div data-testid="schema-graph" data-selected={selected ?? ""}>
      <button type="button" onClick={() => onSelect?.("Supplier")}>그래프의 1차 협력사</button>
    </div>
  ),
}));

import type { OntologySchema, SchemaField } from "@/lib/api-client";
import SchemaPage from "@/app/schema/page";

const WAIT = { timeout: 3000 };

function field(name: string, over: Partial<SchemaField> = {}): SchemaField {
  return { name, type: "str", values: [], required: true, default: null, identifier: false, storage: "node", refs: [], ...over };
}

/** A cut of what the API sends: enough classes to cover every kind of field. */
function schema(): OntologySchema {
  return {
    namespace: "https://example.test/mfg#",
    class_count: 22,
    property_count: 119,
    relation_type_count: 27,
    relation_count: 34,
    classes: [
      {
        label: "Component", ko: "부품", entry: true, reference: false, id_field: "id",
        fields: [
          field("id", { identifier: true }),
          field("name"),
          field("standards", {
            type: "list[str]", required: false, storage: "node_joined",
            refs: [{ rel: "CONFORMS_TO", target: "Standard", outgoing: true, kind: "fk_list" }],
          }),
          field("module_ids", {
            type: "list[str]", required: false, storage: "edge",
            refs: [{ rel: "CONSISTS_OF", target: "Module", outgoing: false, kind: "fk_list" }],
          }),
          field("supply", {
            type: "list[SupplyOffer]", required: false, storage: "edge",
            refs: [{ rel: "SUPPLIED_BY", target: "Supplier", outgoing: true, kind: "objects" }],
          }),
        ],
      },
      {
        label: "Module", ko: "모듈", entry: true, reference: false, id_field: "id",
        fields: [field("id", { identifier: true }), field("category")],
      },
      {
        label: "Supplier", ko: "1차 협력사", entry: true, reference: false, id_field: "id",
        fields: [
          field("id", { identifier: true }),
          field("tier", { type: "int", values: ["1", "2"], required: false, default: "1" }),
        ],
      },
      {
        label: "Standard", ko: "표준", entry: true, reference: true, id_field: "id",
        fields: [field("id", { identifier: true }), field("family", { values: ["JEDEC", "IPC", "AEC-Q"] })],
      },
      {
        label: "Substance", ko: "화학물질", entry: true, reference: true, id_field: "cas_id",
        fields: [field("cas_id", { identifier: true }), field("reach_svhc", { type: "bool", required: false, default: "false" })],
      },
      {
        label: "EightDReport", ko: "8D 리포트", entry: false, reference: false, id_field: "id",
        fields: [field("id", { identifier: true }), field("d1_team")],
      },
    ],
    relations: [
      {
        rel: "CONFORMS_TO", ttl: "conformsTo", sources: ["Component"], targets: ["Standard"], props: [],
        rules: [{ source: "Component", target: "Standard", record: "Component", field: "standards", kind: "fk_list", join_field: "" }],
      },
      {
        rel: "SUPPLIED_BY", ttl: "suppliedBy", sources: ["Component"], targets: ["Supplier"],
        props: ["leadtime", "moq", "otd", "unit_price_usd"],
        rules: [{ source: "Component", target: "Supplier", record: "Component", field: "supply", kind: "objects", join_field: "" }],
      },
      {
        rel: "LOCATED_IN", ttl: "locatedIn", sources: ["Plant", "Supplier"], targets: ["Region"], props: [],
        rules: [
          { source: "Plant", target: "Region", record: "Plant", field: "region", kind: "fk", join_field: "" },
          { source: "Supplier", target: "Region", record: "Supplier", field: "region", kind: "fk", join_field: "" },
        ],
      },
      {
        rel: "SHIPS_VIA", ttl: "shipsVia", sources: ["Plant"], targets: ["TradeLane"], props: [],
        rules: [{ source: "Plant", target: "TradeLane", record: "Plant", field: "region", kind: "join", join_field: "origin_region" }],
      },
    ],
  };
}

const tab = (name: string) => screen.getByRole("tab", { name });
const panel = () => screen.getByRole("complementary");

/** Pick a class from the register under the graph. */
function pick(ko: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${ko}`) }));
}

beforeEach(() => {
  h.ontologySchema.mockReset();
  h.ontologySchema.mockResolvedValue(schema());
});

describe("/schema — graph tab", () => {
  it("opens on the graph with three tabs and one request", async () => {
    render(<SchemaPage />);
    expect(tab("그래프").getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["그래프", "클래스와 속성", "관계"]);
    expect(screen.getByTestId("schema-graph")).toBeTruthy();
    expect(within(panel()).getByText("클래스를 선택하세요")).toBeTruthy();
    await vi.waitFor(() => expect(h.ontologySchema).toHaveBeenCalledTimes(1));
  });

  it("shows the properties of the class in view, with what each one is", async () => {
    render(<SchemaPage />);
    pick("부품");
    const p = within(panel());
    // The relationships come from the web's own metadata.
    expect(p.getByText("나가는 관계")).toBeTruthy();
    // The properties come from the API.
    expect(await p.findByText("속성 5개", {}, WAIT)).toBeTruthy();

    const row = (name: string) => p.getByText(name).closest("li") as HTMLElement;
    expect(within(row("id")).getByText("식별자")).toBeTruthy();
    expect(within(row("id")).getByText("필수")).toBeTruthy();
    expect(within(row("standards")).getByText("list[str]")).toBeTruthy();
    expect(within(row("standards")).queryByText("필수")).toBeNull();
    expect(within(row("standards")).getByText("노드 속성(쉼표로 연결)과 관계")).toBeTruthy();
    expect(within(row("supply")).getByText("관계로만 저장")).toBeTruthy();
    // A plain scalar says nothing about storage: a node property is the default.
    expect(within(row("name")).queryByText("노드 속성")).toBeNull();

    // Direction is in the accessible name, not only in the arrow.
    expect(within(row("standards")).getByRole("button", { name: "CONFORMS_TO 관계, 도착 클래스 표준" })).toBeTruthy();
    expect(within(row("module_ids")).getByRole("button", { name: "CONSISTS_OF 관계, 출발 클래스 모듈" })).toBeTruthy();
    expect(p.getByRole("link", { name: /부품 객체 탐색/ }).getAttribute("href")).toBe("/objects/Component");
  });

  it("follows a property's relationship to the class at the other end", async () => {
    render(<SchemaPage />);
    pick("부품");
    fireEvent.click(await within(panel()).findByRole("button", { name: "CONFORMS_TO 관계, 도착 클래스 표준" }, WAIT));
    const p = within(panel());
    expect(p.getByRole("heading", { name: "표준" })).toBeTruthy();
    expect(p.getByText("허용 값")).toBeTruthy();
    expect(p.getByText("JEDEC, IPC, AEC-Q")).toBeTruthy();
    expect(screen.getByTestId("schema-graph").getAttribute("data-selected")).toBe("Standard");
  });

  it("takes a class picked on the canvas, and says when the id sits in another field", async () => {
    render(<SchemaPage />);
    fireEvent.click(screen.getByRole("button", { name: "그래프의 1차 협력사" }));
    expect(await within(panel()).findByText("속성 2개", {}, WAIT)).toBeTruthy();
    expect(within(panel()).queryByText(/id 속성에도 저장합니다/)).toBeNull();

    pick("화학물질");
    expect(within(panel()).getByText("cas_id 값을 노드의 id 속성에도 저장합니다")).toBeTruthy();
  });

  it("says so when the API has no properties for a class", async () => {
    render(<SchemaPage />);
    pick("공장");
    expect(await within(panel()).findByText("API 스키마에 이 클래스의 속성이 없습니다", {}, WAIT)).toBeTruthy();
  });

  it("keeps the graph and the relationships when the API fails, and retries", async () => {
    h.ontologySchema.mockRejectedValueOnce(new Error("/ontology/schema → 503"));
    render(<SchemaPage />);
    pick("부품");
    const p = within(panel());
    const alert = await p.findByRole("alert", {}, WAIT);
    expect(alert.textContent).toContain("속성을 불러오지 못했습니다 (/ontology/schema → 503)");
    expect(p.getByText("나가는 관계")).toBeTruthy();
    expect(screen.getByTestId("schema-graph")).toBeTruthy();

    fireEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));
    expect(await p.findByText("속성 5개", {}, WAIT)).toBeTruthy();
    expect(p.queryByRole("alert")).toBeNull();
    expect(h.ontologySchema).toHaveBeenCalledTimes(2);
  });
});

describe("/schema — every class with its properties", () => {
  async function open() {
    render(<SchemaPage />);
    fireEvent.click(tab("클래스와 속성"));
    await screen.findByRole("heading", { name: "부품" }, WAIT);
  }
  const card = (ko: string) => screen.getByRole("region", { name: ko });

  it("lists the classes by domain with the figures of the schema", async () => {
    await open();
    expect(tab("클래스와 속성").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByTestId("schema-graph")).toBeNull();
    expect(screen.getByText("22개")).toBeTruthy();
    expect(screen.getByText("119개")).toBeTruthy();
    // Web domain order (BOM, supply, standards, quality), not the order of the API.
    expect(screen.getAllByRole("region").map((r) => within(r).getByRole("heading").textContent)).toEqual(
      ["모듈", "부품", "1차 협력사", "표준", "화학물질", "8D 리포트"],
    );
  });

  it("gives each property its type, storage and relationship", async () => {
    await open();
    const c = within(card("부품"));
    expect(c.getByText("Component")).toBeTruthy();
    expect(c.getByText("진입 클래스")).toBeTruthy();
    expect(c.getByText("속성 5개, 노드 2,958개")).toBeTruthy();
    expect(c.getByRole("link", { name: "객체 탐색" }).getAttribute("href")).toBe("/objects/Component");
    expect(c.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["속성", "타입", "저장", "관계"]);

    const row = (name: string) => within(c.getByText(name).closest("tr") as HTMLElement);
    expect(row("id").getByText("식별자")).toBeTruthy();
    expect(row("name").getByText("노드 속성")).toBeTruthy();
    expect(row("name").getByText("—")).toBeTruthy();
    expect(row("supply").getByText("list[SupplyOffer]")).toBeTruthy();
    expect(row("supply").getByText("관계로만 저장")).toBeTruthy();
    expect(row("supply").getByRole("button", { name: "SUPPLIED_BY 관계, 도착 클래스 1차 협력사" })).toBeTruthy();

    const tier = within(within(card("1차 협력사")).getByText("tier").closest("tr") as HTMLElement);
    expect(tier.getByText("1, 2")).toBeTruthy();
    expect(tier.getByText("기본값")).toBeTruthy();

    expect(within(card("표준")).getByText("기준 데이터")).toBeTruthy();
    expect(within(card("8D 리포트")).queryByText("진입 클래스")).toBeNull();
    expect(within(card("화학물질")).getByText("cas_id 값을 노드의 id 속성에도 저장합니다")).toBeTruthy();
  });

  it("filters by class or property name, and a relationship clears the filter", async () => {
    await open();
    const box = screen.getByRole("textbox", { name: "클래스와 속성 필터" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "supply" } });
    expect(screen.getAllByRole("region").map((r) => r.getAttribute("id"))).toEqual(["class-Component"]);

    fireEvent.change(box, { target: { value: "없는 이름" } });
    expect(screen.getByText("일치하는 클래스가 없습니다")).toBeTruthy();

    fireEvent.change(box, { target: { value: "부품" } });
    fireEvent.click(within(card("부품")).getByRole("button", { name: "SUPPLIED_BY 관계, 도착 클래스 1차 협력사" }));
    expect(box.value).toBe("");
    expect(card("1차 협력사")).toBeTruthy();
  });
});

describe("/schema — every relationship type", () => {
  async function open() {
    render(<SchemaPage />);
    fireEvent.click(tab("관계"));
    await screen.findByText("SUPPLIED_BY", {}, WAIT);
  }
  const row = (rel: string) => within(screen.getByText(rel).closest("tr") as HTMLElement);

  it("lists each type with its classes, source field, edge properties and TTL name", async () => {
    await open();
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(
      ["관계 유형", "출발 클래스", "도착 클래스", "근거 필드", "관계 속성", "TTL 속성"],
    );
    expect(screen.getByText("27개")).toBeTruthy();
    expect(screen.getByText("34개")).toBeTruthy();
    expect(screen.getByText("1개")).toBeTruthy(); // types that carry edge properties

    const supplied = row("SUPPLIED_BY");
    expect(supplied.getByText("부품")).toBeTruthy();
    expect(supplied.getByText("1차 협력사")).toBeTruthy();
    expect(supplied.getByText("Component.supply")).toBeTruthy();
    expect(supplied.getByText("객체 목록")).toBeTruthy();
    expect(supplied.getByText("leadtime, moq, otd, unit_price_usd")).toBeTruthy();
    expect(supplied.getByText("mfg:suppliedBy")).toBeTruthy();

    // One type, two class pairs: a line for each.
    const located = row("LOCATED_IN");
    expect(located.getByText("Plant.region")).toBeTruthy();
    expect(located.getByText("Supplier.region")).toBeTruthy();
    expect(located.getAllByText("지역")).toHaveLength(2);

    // A join names both sides.
    expect(row("SHIPS_VIA").getByText("Plant.region = TradeLane.origin_region")).toBeTruthy();
    expect(row("SHIPS_VIA").getByText("같은 값")).toBeTruthy();
    expect(screen.getByText("mfg: = https://example.test/mfg#")).toBeTruthy();
  });

  it("filters by type or class name", async () => {
    await open();
    const box = screen.getByRole("textbox", { name: "관계 필터" });
    fireEvent.change(box, { target: { value: "운송" } });
    expect(screen.getAllByRole("row").slice(1).map((r) => r.querySelector("td")?.textContent)).toEqual(["SHIPS_VIA"]);
    fireEvent.change(box, { target: { value: "conforms" } });
    expect(screen.getAllByRole("row").slice(1)).toHaveLength(1);
    fireEvent.change(box, { target: { value: "없는 이름" } });
    expect(screen.getByText("일치하는 관계가 없습니다")).toBeTruthy();
  });
});

describe("/schema — the one request", () => {
  it("serves all three tabs", async () => {
    render(<SchemaPage />);
    fireEvent.click(tab("클래스와 속성"));
    await screen.findByRole("heading", { name: "부품" }, WAIT);
    fireEvent.click(tab("관계"));
    await screen.findByText("SUPPLIED_BY", {}, WAIT);
    fireEvent.click(tab("그래프"));
    expect(screen.getByTestId("schema-graph")).toBeTruthy();
    expect(h.ontologySchema).toHaveBeenCalledTimes(1);
  });

  it("keeps the class in view across tabs", async () => {
    render(<SchemaPage />);
    pick("부품");
    fireEvent.click(tab("관계"));
    await screen.findByText("SUPPLIED_BY", {}, WAIT);
    fireEvent.click(tab("그래프"));
    expect(screen.getByTestId("schema-graph").getAttribute("data-selected")).toBe("Component");
    expect(within(panel()).getByRole("heading", { name: "부품" })).toBeTruthy();
  });

  it("says it is loading, then that it failed, on the table tabs", async () => {
    let fail: (e: Error) => void = () => {};
    h.ontologySchema.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    render(<SchemaPage />);
    fireEvent.click(tab("관계"));
    expect(screen.getByRole("status").textContent).toContain("스키마를 불러오는 중");

    fail(new Error("/ontology/schema → 500"));
    const alert = await screen.findByRole("alert", {}, WAIT);
    expect(alert.textContent).toContain("스키마를 불러오지 못했습니다 (/ontology/schema → 500)");
    expect(screen.queryByRole("table")).toBeNull();

    fireEvent.click(within(alert).getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByText("SUPPLIED_BY", {}, WAIT)).toBeTruthy();
  });
});
