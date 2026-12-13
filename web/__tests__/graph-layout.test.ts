import { describe, expect, it } from "vitest";
import { MAX_SCALE, layoutNeighbourhood, type LayoutEdge, type LayoutNode } from "@/lib/graph-layout";

const WIDE = { width: 900, height: 600 };
const NARROW = { width: 280, height: 640 };

/** A root with `out` nodes it points at and `incoming` nodes that point at it. */
function star(out: number, incoming: number) {
  const nodes: LayoutNode[] = [{ id: "root", group: "Component", label: "IC 부품 1" }];
  const edges: LayoutEdge[] = [];
  for (let i = 0; i < out; i++) {
    nodes.push({ id: `out-${i}`, group: i % 2 ? "Standard" : "Supplier", label: `Standard ${i}` });
    edges.push(["root", `out-${i}`]);
  }
  for (let i = 0; i < incoming; i++) {
    nodes.push({ id: `in-${i}`, group: "Module", label: `Module ${i}` });
    edges.push([`in-${i}`, "root"]);
  }
  return { nodes, edges };
}

function closestPair(positions: Map<string, { x: number; y: number }>): number {
  const all = [...positions.values()];
  let min = Infinity;
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      min = Math.min(min, Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y));
    }
  }
  return min;
}

describe("layoutNeighbourhood", () => {
  it("puts what the root points at on the right and what points at it on the left", () => {
    const { nodes, edges } = star(6, 4);
    const plan = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    expect(plan.direction).toBe("columns");
    expect(plan.positions.get("root")).toEqual({ x: 0, y: 0 });
    for (let i = 0; i < 6; i++) {
      expect(plan.positions.get(`out-${i}`)!.x).toBeGreaterThan(0);
      expect(plan.labels.get(`out-${i}`)).toBe("right");
      expect(plan.levels.get(`out-${i}`)).toBe(1);
    }
    for (let i = 0; i < 4; i++) {
      expect(plan.positions.get(`in-${i}`)!.x).toBeLessThan(0);
      expect(plan.labels.get(`in-${i}`)).toBe("left");
      expect(plan.levels.get(`in-${i}`)).toBe(-1);
    }
  });

  it("places every node, a row apart, however many neighbours there are", () => {
    for (const viewport of [WIDE, NARROW, { width: 560, height: 420 }]) {
      const { nodes, edges } = star(30, 20);
      const plan = layoutNeighbourhood(nodes, edges, ["root"], viewport);
      expect(plan.positions.size).toBe(nodes.length);
      // 28 is the row pitch; the root may sit half a row from the corridor's neighbours.
      expect(closestPair(plan.positions)).toBeGreaterThanOrEqual(28);
    }
  });

  it("wraps a long layer instead of shrinking the drawing to one line", () => {
    const { nodes, edges } = star(48, 0);
    const plan = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    const columns = new Set([...plan.positions.entries()].filter(([id]) => id !== "root").map(([, p]) => p.x));
    expect(columns.size).toBeGreaterThan(1);
    expect(Math.min(WIDE.width / plan.width, WIDE.height / plan.height)).toBeGreaterThan(0.6);
  });

  it("keeps the nodes of a class together around a single root", () => {
    const nodes: LayoutNode[] = [
      { id: "root", group: "Component" },
      { id: "s1", group: "Supplier" }, { id: "s2", group: "Supplier" },
      { id: "t1", group: "Standard" }, { id: "t2", group: "Standard" },
    ];
    const edges: LayoutEdge[] = [["root", "s1"], ["root", "s2"], ["root", "t1"], ["root", "t2"]];
    const plan = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    const y = (id: string) => plan.positions.get(id)!.y;
    expect([y("s1"), y("s2"), y("t1"), y("t2")]).toEqual([...[y("s1"), y("s2"), y("t1"), y("t2")]].sort((a, b) => a - b));
    // The step between the two classes is larger than the step inside one.
    expect(y("t1") - y("s2")).toBeGreaterThan(y("s2") - y("s1"));
  });

  it("puts the labels under the nodes where columns would not fit (a narrow side pane)", () => {
    const nodes: LayoutNode[] = [
      { id: "c", group: "Component", label: "IC 부품 00001" },
      ...[1, 2, 3, 4, 5].map((i) => ({ id: `s${i}`, group: "Supplier", label: `Hanwha Industries ${i}` })),
      ...[1, 2, 3].map((i) => ({ id: `r${i}`, group: "Region", label: `Region ${i}` })),
    ];
    const edges: LayoutEdge[] = [
      ...[1, 2, 3, 4, 5].map((i) => ["c", `s${i}`] as const),
      ["s1", "r1"], ["s2", "r1"], ["s3", "r2"], ["s4", "r3"], ["s5", "r3"],
    ];
    const narrow = layoutNeighbourhood(nodes, edges, ["c"], NARROW);
    expect(narrow.direction).toBe("stacked");
    expect(narrow.levels.get("r2")).toBe(2);
    // Still left to right, one layer per hop, each layer a single line.
    expect(narrow.positions.get("s1")!.x).toBeGreaterThan(0);
    expect(narrow.positions.get("r1")!.x).toBeGreaterThan(narrow.positions.get("s1")!.x);
    expect(new Set([1, 2, 3, 4, 5].map((i) => narrow.positions.get(`s${i}`)!.x)).size).toBe(1);
    expect(narrow.labels.get("s1")).toBe("bottom");
    expect(narrow.bussed.size).toBe(0);
    expect(Math.min(NARROW.width / narrow.width, NARROW.height / narrow.height)).toBeGreaterThan(0.7);

    expect(layoutNeighbourhood(nodes, edges, ["c"], WIDE).direction).toBe("columns");
  });

  it("draws a tree as an indented list where the pane is too narrow for its layers", () => {
    // The price pane: a part, its suppliers, each supplier's region.
    const nodes: LayoutNode[] = [{ id: "part", group: "Component", label: "IC 부품 00001" }];
    const edges: LayoutEdge[] = [];
    for (let i = 0; i < 5; i++) {
      nodes.push({ id: `sup-${i}`, group: "Supplier", label: `BlueOcean Industries ${i}` });
      nodes.push({ id: `reg-${i}`, group: "Region", label: "MX" });
      edges.push(["part", `sup-${i}`], [`sup-${i}`, `reg-${i}`]);
    }
    const pane = { width: 309, height: 677 };
    const plan = layoutNeighbourhood(nodes, edges, ["part"], pane);
    expect(plan.direction).toBe("outline");
    expect(plan.bussed.size).toBe(0);
    // One node per row, every label beside its node.
    const rows = [...plan.positions.entries()].sort((a, b) => a[1].y - b[1].y);
    expect(rows[0][0]).toBe("part");
    for (let i = 1; i < rows.length; i++) expect(rows[i][1].y - rows[i - 1][1].y).toBeGreaterThanOrEqual(30);
    for (const side of plan.labels.values()) expect(side).toBe("right");
    // A child is indented under its parent, on the row after it.
    for (let i = 0; i < 5; i++) {
      const sup = plan.positions.get(`sup-${i}`)!;
      const reg = plan.positions.get(`reg-${i}`)!;
      expect(sup.x).toBe(40);
      expect(reg.x).toBe(80);
      expect(rows.findIndex(([id]) => id === `reg-${i}`)).toBe(rows.findIndex(([id]) => id === `sup-${i}`) + 1);
    }
    // The point of it: the labels are drawn at their full size.
    expect(Math.min(pane.width / plan.width, pane.height / plan.height)).toBeGreaterThan(1);

    // The same tree with room for its layers keeps them.
    expect(layoutNeighbourhood(nodes, edges, ["part"], WIDE).direction).toBe("columns");
    // Two suppliers in one region: no longer a tree, so no list.
    const shared: LayoutEdge[] = [...edges, ["sup-0", "reg-1"]];
    expect(layoutNeighbourhood(nodes, shared, ["part"], pane).direction).not.toBe("outline");
    // Two roots: no list either.
    expect(layoutNeighbourhood(nodes, edges, ["part", "sup-0"], pane).direction).not.toBe("outline");
  });

  it("keeps a corridor at the root's height through a wrapped layer, for the bus edges", () => {
    const { nodes, edges } = star(48, 0);
    const plan = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    const lines = new Map<number, number[]>();
    for (const [id, p] of plan.positions) {
      if (id === "root") continue;
      if (!lines.has(p.x)) lines.set(p.x, []);
      lines.get(p.x)!.push(p.y);
    }
    const xs = [...lines.keys()].sort((a, b) => a - b);
    expect(xs.length).toBeGreaterThan(1);
    // No node of any line within half a row of the root's height…
    for (const ys of lines.values()) {
      expect(Math.min(...ys.map((y) => Math.abs(y)))).toBeGreaterThanOrEqual(14);
    }
    // …and exactly the nodes behind the first line are bussed.
    const first = xs[0];
    for (const [id, p] of plan.positions) {
      if (id === "root") continue;
      expect(plan.bussed.has(id)).toBe(p.x !== first);
    }
    // A layer that fits in one line needs no bus.
    expect(layoutNeighbourhood(star(6, 4).nodes, star(6, 4).edges, ["root"], WIDE).bussed.size).toBe(0);
  });

  it("gives a node no root reaches a place of its own", () => {
    const { nodes, edges } = star(3, 0);
    nodes.push({ id: "island-a", group: "Plant" }, { id: "island-b", group: "Plant" });
    edges.push(["island-a", "island-b"]);
    const plan = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    expect(plan.positions.size).toBe(nodes.length);
    expect(closestPair(plan.positions)).toBeGreaterThanOrEqual(28);
  });

  it("lays out without roots, an unmeasured canvas, or anything to draw", () => {
    const { nodes, edges } = star(4, 4);
    const unrooted = layoutNeighbourhood(nodes, edges, [], { width: 0, height: 0 });
    // The best-connected node becomes the middle.
    expect(unrooted.levels.get("root")).toBe(0);
    expect(unrooted.positions.size).toBe(nodes.length);
    expect(layoutNeighbourhood(nodes, edges, ["not-in-the-graph"], WIDE).levels.get("root")).toBe(0);
    expect(layoutNeighbourhood([], [], [], WIDE).positions.size).toBe(0);
  });

  it("is deterministic and never plans beyond the scale cap", () => {
    const { nodes, edges } = star(12, 9);
    const a = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    const b = layoutNeighbourhood(nodes, edges, ["root"], WIDE);
    expect([...a.positions.entries()]).toEqual([...b.positions.entries()]);
    expect(MAX_SCALE).toBeLessThanOrEqual(1.2);
  });
});
