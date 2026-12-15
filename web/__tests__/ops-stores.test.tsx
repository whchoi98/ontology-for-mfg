import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ opsStores: vi.fn() }));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  opsStores: h.opsStores,
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    <a href={href} {...rest}>{children}</a>,
}));

import type { StoreContents } from "@/lib/api-client";
import { fmtLocal } from "@/components/OpsParts";
import { StoresView } from "@/components/StoresView";

const WAIT = { timeout: 3000 };

function contents(over: Partial<StoreContents> = {}): StoreContents {
  return {
    checked_at: "2026-12-15T04:12:08+00:00",
    cache_ttl_s: 30,
    graph: {
      source: "neptune",
      nodes: 3100,
      edges: 5392,
      // Registry order, as the API sends it: the page sorts by count.
      classes: [
        { label: "Plant", ko: "공장", entry: true, count: 0, sample_id: null },
        { label: "Supplier", ko: "1차 협력사", entry: true, count: 100, sample_id: "SUP-0001" },
        { label: "Component", ko: "부품", entry: true, count: 2958, sample_id: "AMZN-CMP-MLCC-0001" },
        { label: "RootCause", ko: "근본원인", entry: false, count: 42, sample_id: "RC-0001" },
      ],
      relationships: [
        { rel: "HAS_MODULE", sources: ["Product"], targets: ["Module"], count: 392 },
        { rel: "SUPPLIED_BY", sources: ["Component"], targets: ["Supplier"], count: 5000 },
      ],
    },
    search: {
      index: "mfg-search",
      documents: 3058,
      classes: [
        { label: "Component", ko: "부품", count: 2958 },
        { label: "Supplier", ko: "1차 협력사", count: 100 },
      ],
      vector: { field: "embedding", dimension: 1024, method: "hnsw", space_type: "cosinesimil" },
      samples: [
        { id: "AMZN-CMP-MLCC-0001", label: "Component", name: "MLCC 10uF", text: "적층 세라믹 콘덴서, AEC-Q200" },
        { id: "SUP-0001", label: "Supplier", name: "한빛전자", text: "1차 협력사, KR" },
      ],
    },
    documents: {
      store: "postgres",
      total: 16,
      kinds: [{ kind: "cq", count: 9 }, { kind: "metric", count: 7 }],
      cq_status: { draft: 1, review: 2, approved: 6, retired: 0 },
      recent: [
        { kind: "cq", id: "CQ-0009", name: "이 공장의 센서는 어떤 부품을 감시하는가?", version: 3, updated_at: "2026-12-15T03:00:00Z" },
        { kind: "metric", id: "otd_rate", name: "납기 준수율", version: 1, updated_at: "2026-12-14T00:00:00Z" },
      ],
    },
    ...over,
  };
}

async function renderView() {
  await act(async () => {
    render(<StoresView />);
  });
}

const card = (name: string) => screen.findByRole("article", { name }, WAIT);
const rowsOf = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);
/** The figure of a card or a fact list: the `dd` next to the `dt` with this label. */
const figure = (scope: HTMLElement, label: string) =>
  within(scope).getByText(label, { selector: "dt" }).parentElement as HTMLElement;

describe("/ops/stores — what the data stores hold", () => {
  beforeEach(() => {
    h.opsStores.mockReset();
  });

  it("shows the three stores at once: what each holds, who reads it, its figures", async () => {
    h.opsStores.mockResolvedValue(contents());
    await renderView();

    const graph = await card("Neptune");
    expect(graph.textContent).toContain("지식 그래프");
    expect(graph.textContent).toContain("제조 데이터를 노드로 저장하고");
    expect(figure(graph, "노드").textContent).toContain("3,100");
    expect(figure(graph, "엣지").textContent).toContain("5,392");
    // Plant has no node: three of the four classes hold something.
    expect(figure(graph, "노드가 있는 클래스").textContent).toContain("3");
    expect(figure(graph, "엣지가 있는 관계 유형").textContent).toContain("2");
    expect(within(graph).getByRole("link", { name: /의미 검색/ }).getAttribute("href")).toBe("/search");
    expect(within(graph).getByRole("link", { name: "규칙 검증" }).getAttribute("href")).toBe("/rules");
    // Spec match reads the index only.
    expect(within(graph).queryByRole("link", { name: /스펙 매치/ })).toBeNull();

    const search = await card("OpenSearch Serverless");
    expect(search.textContent).toContain("검색 인덱스");
    expect(figure(search, "인덱스").textContent).toContain("mfg-search");
    expect(figure(search, "문서").textContent).toContain("3,058");
    expect(figure(search, "클래스").textContent).toContain("2");
    expect(figure(search, "벡터 차원").textContent).toContain("1,024");
    expect(within(search).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/search", "/chat", "/spec"]);

    const documents = await card("Aurora PostgreSQL");
    expect(documents.textContent).toContain("문서 저장소");
    expect(figure(documents, "저장 위치").textContent).toContain("Aurora PostgreSQL");
    expect(figure(documents, "문서").textContent).toContain("16");
    expect(figure(documents, "역량 질문").textContent).toContain("9");
    expect(figure(documents, "지표 정의").textContent).toContain("7");
    expect(within(documents).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/cq", "/metrics", "/chat"]);

    // Neptune answered and the database is connected: nothing to caveat.
    expect(screen.queryAllByRole("status")).toHaveLength(0);
    expect(screen.getByText(`확인 시각 ${fmtLocal("2026-12-15T04:12:08+00:00")}`)).toBeTruthy();
  });

  it("lists the classes by size with Korean names, share, a sample id and a link to their objects", async () => {
    h.opsStores.mockResolvedValue(contents());
    await renderView();

    const rows = rowsOf(await screen.findByRole("table", { name: "클래스별 노드 수" }, WAIT));
    expect(rows.map((r) => within(r).getByText(/^[A-Z][A-Za-z]+$/).textContent)).toEqual([
      "Component", "Supplier", "RootCause", "Plant",
    ]);

    const component = rows[0];
    expect(component.textContent).toContain("부품");
    expect(component.textContent).toContain("2,958");
    expect(component.textContent).toContain("95.4%");
    expect(within(component).getByRole("link").getAttribute("href")).toBe("/objects/Component");
    // An entity id wears the part tag.
    expect(within(component).getByText("AMZN-CMP-MLCC-0001").className).toContain("part-tag");

    // The graph has no plant: a real zero, no sample.
    const plant = rows[3];
    expect(plant.textContent).toContain("0.0%");
    expect(within(plant).getByText("—")).toBeTruthy();

    // Entry classes are marked; RootCause is not one.
    expect(rows.map((r) => within(r).queryByText("진입") !== null)).toEqual([true, true, false, true]);

    const rels = rowsOf(screen.getByRole("table", { name: "관계 유형별 엣지 수" }));
    expect(rels[0].textContent).toContain("SUPPLIED_BY");
    expect(rels[0].textContent).toContain("부품");
    expect(rels[0].textContent).toContain("1차 협력사");
    expect(rels[0].textContent).toContain("5,000");
    expect(rels[1].textContent).toContain("HAS_MODULE");

    expect(screen.getByRole("link", { name: "스키마 그래프 보기" }).getAttribute("href")).toBe("/schema");
    expect(screen.getByRole("link", { name: "규칙 검증 보기" }).getAttribute("href")).toBe("/rules");
  });

  it("shows the index (classes, vector field, samples) and the stored definitions", async () => {
    h.opsStores.mockResolvedValue(contents());
    await renderView();

    const classes = rowsOf(await screen.findByRole("table", { name: "클래스별 문서 수" }, WAIT));
    expect(classes[0].textContent).toContain("부품");
    expect(classes[0].textContent).toContain("96.7%");
    expect(screen.getByText("hnsw, cosinesimil")).toBeTruthy();

    const samples = rowsOf(screen.getByRole("table", { name: "검색 인덱스의 예시 문서" }));
    expect(samples).toHaveLength(2);
    expect(within(samples[0]).getByText("AMZN-CMP-MLCC-0001").className).toContain("part-tag");
    expect(samples[0].textContent).toContain("MLCC 10uF");
    expect(samples[0].textContent).toContain("적층 세라믹 콘덴서");
    expect(screen.getByRole("link", { name: "의미 검색 열기" }).getAttribute("href")).toBe("/search");

    const kinds = rowsOf(screen.getByRole("table", { name: "문서 종류별 건수" }));
    expect(within(kinds[0]).getByRole("link", { name: "역량 질문" }).getAttribute("href")).toBe("/cq");
    expect(within(kinds[1]).getByRole("link", { name: "지표 정의" }).getAttribute("href")).toBe("/metrics");
    for (const [status, count] of [["초안", "1"], ["검토 중", "2"], ["승인", "6"], ["폐기", "0"]]) {
      expect(screen.getByText(status, { selector: "dt" }).parentElement?.textContent).toContain(count);
    }

    const recent = rowsOf(screen.getByRole("table", { name: "최근에 바뀐 문서" }));
    expect(recent[0].textContent).toContain("역량 질문");
    expect(recent[0].textContent).toContain("v3");
    expect(recent[0].textContent).toContain(fmtLocal("2026-12-15T03:00:00Z"));
    // A CQ id names a definition, not an entity: plain mono text.
    expect(within(recent[0]).getByText("CQ-0009").className).not.toContain("part-tag");
    expect(recent[1].textContent).toContain("otd_rate");
  });

  it("says when the graph was counted from the generated dataset and the store answers from memory", async () => {
    const base = contents();
    h.opsStores.mockResolvedValue(contents({
      graph: { ...base.graph, source: "dataset", source_reason: "not_configured" },
      documents: { ...base.documents, store: "memory" },
    }));
    await renderView();

    const graph = await card("Neptune");
    expect(within(graph).getByText("생성 데이터셋 기준")).toBeTruthy();
    const documents = await card("Aurora PostgreSQL");
    expect(within(documents).getByText("메모리로 동작 중")).toBeTruthy();
    expect(figure(documents, "저장 위치").textContent).toContain("메모리");

    const notices = screen.getAllByRole("status").map((n) => n.textContent ?? "");
    expect(notices).toHaveLength(2);
    expect(notices[0]).toContain("Neptune에 질의하지 못해 (설정 없음)");
    expect(notices[0]).toContain("생성 데이터셋을 센 값입니다");
    expect(notices[1]).toContain("메모리 저장소로 동작합니다");
    // The dataset's figures are still shown: they are a count, labelled as what they are.
    expect(figure(graph, "노드").textContent).toContain("3,100");
  });

  it("shows a store that was not read as its reason and dashes, never a zero", async () => {
    const base = contents();
    h.opsStores.mockResolvedValue(contents({
      graph: { classes: [], relationships: [], error: "unreachable" },
      search: { index: "mfg-search", classes: [], samples: [], error: "access_denied" },
      documents: { ...base.documents, kinds: [], cq_status: {}, recent: [], store: null, total: null, error: "not_configured" },
    }));
    await renderView();

    const graph = await card("Neptune");
    expect(within(graph).getByRole("status").textContent).toContain("응답 없음");
    for (const label of ["노드", "엣지", "노드가 있는 클래스", "엣지가 있는 관계 유형"]) {
      expect(figure(graph, label).textContent).toBe(`${label}—`);
    }

    const search = await card("OpenSearch Serverless");
    expect(within(search).getByRole("status").textContent).toContain("권한 없음");
    expect(figure(search, "인덱스").textContent).toContain("mfg-search");
    for (const label of ["문서", "클래스", "벡터 차원"]) {
      expect(figure(search, label).textContent).toBe(`${label}—`);
    }

    const documents = await card("Aurora PostgreSQL");
    expect(within(documents).getByRole("status").textContent).toContain("설정 없음");
    for (const label of ["저장 위치", "문서", "역량 질문", "지표 정의"]) {
      expect(figure(documents, label).textContent).toBe(`${label}—`);
    }

    // The detail sections repeat the reason and draw no table.
    expect(screen.queryAllByRole("table")).toHaveLength(0);
    expect(screen.getAllByRole("status")).toHaveLength(6);
  });

  it("marks only the part of the index whose read failed", async () => {
    const base = contents();
    h.opsStores.mockResolvedValue(contents({
      search: {
        ...base.search,
        classes: [], classes_error: "access_denied",
        vector: null, vector_error: "not_found",
        samples: [], samples_error: "unreachable",
      },
    }));
    await renderView();

    const search = await card("OpenSearch Serverless");
    // The index answered: no group reason, and its document count stands.
    expect(within(search).queryByRole("status")).toBeNull();
    expect(figure(search, "문서").textContent).toContain("3,058");
    expect(figure(search, "클래스").textContent).toBe("클래스—권한 없음");
    expect(figure(search, "벡터 차원").textContent).toBe("벡터 차원—찾을 수 없음");

    expect(screen.getByText("— (찾을 수 없음)")).toBeTruthy();
    const notices = screen.getAllByRole("status").map((n) => n.textContent ?? "");
    expect(notices.some((t) => t.startsWith("권한 없음"))).toBe(true);
    expect(notices.some((t) => t.startsWith("응답 없음"))).toBe(true);
    expect(screen.queryByRole("table", { name: "클래스별 문서 수" })).toBeNull();
    expect(screen.queryByRole("table", { name: "검색 인덱스의 예시 문서" })).toBeNull();
    // The other stores are untouched.
    expect(screen.getByRole("table", { name: "클래스별 노드 수" })).toBeTruthy();
  });

  it("keeps the retry reachable when the first load fails, and reads again on refresh", async () => {
    h.opsStores.mockRejectedValueOnce(new Error("503 Service Unavailable"));
    await renderView();

    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toContain("503 Service Unavailable");
    expect(screen.queryByRole("article")).toBeNull();

    h.opsStores.mockResolvedValue(contents());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /새로고침/ }));
    });
    await card("Neptune");
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /새로고침/ }));
    });
    expect(h.opsStores).toHaveBeenCalledTimes(3);
  });
});
