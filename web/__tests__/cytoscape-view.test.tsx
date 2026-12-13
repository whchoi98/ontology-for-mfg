import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { CytoscapeGraph } from "@/lib/types";

type Handler = (evt: { target: unknown }) => void;

const h = vi.hoisted(() => {
  const state = {
    created: 0,
    destroyed: 0,
    anchored: [] as string[],
    unanchored: [] as string[],
    faded: 0,
    fitted: 0,
    box: null as null | { x1: number; y1: number; x2: number; y2: number; w: number; h: number },
    nodeTap: null as null | ((evt: { target: unknown }) => void),
  };
  /** A collection stand-in: the members given in `own`, and any other method
   *  returns a fresh empty collection (so chained calls never throw). */
  function coll(own: Record<string, unknown> = {}): Record<string, unknown> {
    const target: Record<string, unknown> = { length: 0, forEach: () => {}, ...own };
    return new Proxy(target, {
      get(t, prop: string) {
        if (prop in t) return t[prop];
        if (prop === "then") return undefined;
        return () => coll();
      },
    });
  }
  function factory() {
    state.created += 1;
    const core = {
      ready: (cb: () => void) => cb(),
      batch: (fn: () => void) => fn(),
      fit: () => {},
      zoom: () => 1,
      center: () => {},
      resize: () => {},
      width: () => 800,
      height: () => 600,
      on: (ev: string, selOrCb: string | Handler, cb?: Handler) => {
        if (ev === "tap" && selOrCb === "node" && cb) state.nodeTap = cb;
      },
      getElementById: (id: string) => coll({
        length: 1,
        addClass: () => { state.anchored.push(id); },
      }),
      nodes: () => coll({ removeClass: () => { state.unanchored.push("*"); } }),
      edges: () => coll(),
      viewport: () => { state.fitted += 1; },
      elements: () => coll({
        not: () => coll({ addClass: () => { state.faded += 1; } }),
        ...(state.box ? { boundingBox: () => state.box } : {}),
      }),
      destroy: () => { state.destroyed += 1; },
    };
    return core;
  }
  return { state, factory };
});

vi.mock("cytoscape", () => ({ default: h.factory }));

import { CytoscapeView } from "@/components/CytoscapeView";

const GRAPH: CytoscapeGraph = {
  nodes: [{ data: { id: "A", label: "Component" } }, { data: { id: "B", label: "Supplier" } }],
  edges: [{ data: { id: "e1", source: "A", target: "B", type: "SUPPLIED_BY" } }],
};

beforeEach(() => {
  h.state.created = 0;
  h.state.destroyed = 0;
  h.state.anchored = [];
  h.state.unanchored = [];
  h.state.faded = 0;
  h.state.fitted = 0;
  h.state.box = null;
  h.state.nodeTap = null;
});

describe("CytoscapeView", () => {
  it("does not recreate the graph on parent re-renders with the default anchorIds", () => {
    const { rerender } = render(<CytoscapeView graph={GRAPH} />);
    rerender(<CytoscapeView graph={GRAPH} />);
    rerender(<CytoscapeView graph={GRAPH} />);
    expect(h.state.created).toBe(1);
    expect(h.state.destroyed).toBe(0);
  });

  it("does not recreate the graph when an inline anchorIds array keeps the same ids", () => {
    const { rerender } = render(<CytoscapeView graph={GRAPH} anchorIds={["A"]} />);
    rerender(<CytoscapeView graph={GRAPH} anchorIds={["A"]} />);
    expect(h.state.created).toBe(1);
    expect(h.state.anchored).toContain("A");
  });

  it("does not recreate the graph when a node is tapped (inspector state update)", () => {
    render(<CytoscapeView graph={GRAPH} />);
    const node = { data: () => ({ id: "B", label: "Supplier" }) };
    act(() => { h.state.nodeTap?.({ target: node }); });
    expect(h.state.created).toBe(1);
  });

  it("re-anchors without rebuilding when only anchorIds change", () => {
    const { rerender } = render(<CytoscapeView graph={GRAPH} anchorIds={["A"]} />);
    rerender(<CytoscapeView graph={GRAPH} anchorIds={["B"]} />);
    expect(h.state.created).toBe(1);
    expect(h.state.anchored).toContain("B");
  });

  it("rebuilds when the graph itself changes, and destroys on unmount", () => {
    const { rerender, unmount } = render(<CytoscapeView graph={GRAPH} />);
    rerender(<CytoscapeView graph={{ ...GRAPH }} />);
    expect(h.state.created).toBe(2);
    expect(h.state.destroyed).toBe(1);
    unmount();
    expect(h.state.destroyed).toBe(2);
  });

  it("lists the classes in the graph as a legend, in domain order, with counts", () => {
    render(<CytoscapeView graph={GRAPH} />);
    const rows = screen.getAllByRole("button", { pressed: false }).map((b) => b.textContent);
    expect(rows).toEqual(["부품1", "1차 협력사1"]);
  });

  it("fades the other classes when a legend row is picked, without rebuilding", () => {
    render(<CytoscapeView graph={GRAPH} />);
    const row = screen.getByRole("button", { name: /1차 협력사/ });
    fireEvent.click(row);
    expect(row.getAttribute("aria-pressed")).toBe("true");
    expect(h.state.faded).toBeGreaterThan(0);
    expect(h.state.created).toBe(1);
  });

  it("offers zoom and fit controls", () => {
    render(<CytoscapeView graph={GRAPH} />);
    for (const name of ["확대", "축소", "화면에 맞춤"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(h.state.created).toBe(1);
  });

  it("fits the drawing on mount, on a new anchor and on the fit button", () => {
    h.state.box = { x1: 0, y1: 0, x2: 400, y2: 300, w: 400, h: 300 };
    const { rerender } = render(<CytoscapeView graph={GRAPH} anchorIds={["A"]} />);
    expect(h.state.fitted).toBe(1);
    rerender(<CytoscapeView graph={GRAPH} anchorIds={["A"]} />);
    expect(h.state.fitted).toBe(1);
    rerender(<CytoscapeView graph={GRAPH} anchorIds={["B"]} />);
    expect(h.state.fitted).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "화면에 맞춤" }));
    expect(h.state.fitted).toBe(3);
  });

  it("names a node the API made up for the request, not its raw label", () => {
    render(
      <CytoscapeView
        graph={{ nodes: [{ data: { id: "SPEC-VIRTUAL", label: "Spec" } }, ...GRAPH.nodes], edges: [] }}
      />,
    );
    expect(screen.getByRole("button", { name: /요구사항/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Spec/ })).toBeNull();
  });

  it("shows the tapped node in a detail card, unless the page has its own inspector", () => {
    const node = { data: () => ({ id: "B", label: "Supplier", name_ko: "Alpha Corp", region: "KR" }) };
    const first = render(<CytoscapeView graph={GRAPH} />);
    act(() => { h.state.nodeTap?.({ target: node }); });
    expect(screen.getByText("Alpha Corp")).toBeTruthy();
    expect(screen.getByText("KR")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "노드 상세 닫기" }));
    expect(screen.queryByText("Alpha Corp")).toBeNull();
    first.unmount();

    render(<CytoscapeView graph={GRAPH} detail={false} />);
    act(() => { h.state.nodeTap?.({ target: node }); });
    expect(screen.queryByText("Alpha Corp")).toBeNull();
  });

  it("says so when the graph is empty instead of showing a blank canvas", () => {
    render(<CytoscapeView graph={{ nodes: [], edges: [] }} />);
    expect(screen.getByText("표시할 관계가 없습니다")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "확대" })).toBeNull();
  });
});
