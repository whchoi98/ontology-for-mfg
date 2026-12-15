import { describe, expect, it } from "vitest";

import type { InfraStatus } from "@/lib/api-client";
import {
  EDGES, FLOWS, MAP_H, MAP_W, NODES, ZONES,
  flowState, flowsOf, liveValues, nodeState, stepState,
  type MapEdge, type MapNode, type Point,
} from "@/lib/architecture-flow";

const nodeOf = (id: string): MapNode => {
  const n = NODES.find((x) => x.id === id);
  if (!n) throw new Error(`no node ${id}`);
  return n;
};
const flowOf = (id: string) => {
  const f = FLOWS.find((x) => x.id === id);
  if (!f) throw new Error(`no flow ${id}`);
  return f;
};

type Segment = { a: Point; b: Point };
const segments = (e: MapEdge): Segment[] => e.points.slice(1).map((b, i) => ({ a: e.points[i], b }));
const horizontal = (s: Segment) => s.a[1] === s.b[1];
const span = (s: Segment, axis: 0 | 1): [number, number] => [Math.min(s.a[axis], s.b[axis]), Math.max(s.a[axis], s.b[axis])];

/** The point is on the outline of the node. */
function onBorder([x, y]: Point, n: MapNode): boolean {
  const withinX = x >= n.x && x <= n.x + n.w;
  const withinY = y >= n.y && y <= n.y + n.h;
  return ((x === n.x || x === n.x + n.w) && withinY) || ((y === n.y || y === n.y + n.h) && withinX);
}

/** The segment runs through the inside of the node (touching its outline is fine). */
function crosses(s: Segment, n: MapNode): boolean {
  if (horizontal(s)) {
    const [x1, x2] = span(s, 0);
    return s.a[1] > n.y && s.a[1] < n.y + n.h && Math.max(x1, n.x) < Math.min(x2, n.x + n.w);
  }
  const [y1, y2] = span(s, 1);
  return s.a[0] > n.x && s.a[0] < n.x + n.w && Math.max(y1, n.y) < Math.min(y2, n.y + n.h);
}

/** Two segments share more than a point, or cross each other. */
function collide(p: Segment, q: Segment): boolean {
  if (horizontal(p) === horizontal(q)) {
    const fixed = horizontal(p) ? 1 : 0;
    const along = horizontal(p) ? 0 : 1;
    if (p.a[fixed] !== q.a[fixed]) return false;
    const [p1, p2] = span(p, along);
    const [q1, q2] = span(q, along);
    return Math.max(p1, q1) < Math.min(p2, q2);
  }
  const [h, v] = horizontal(p) ? [p, q] : [q, p];
  const [x1, x2] = span(h, 0);
  const [y1, y2] = span(v, 1);
  return v.a[0] > x1 && v.a[0] < x2 && h.a[1] > y1 && h.a[1] < y2;
}

describe("architecture map — geometry", () => {
  it("has unique nodes that fit the map and do not overlap", () => {
    expect(new Set(NODES.map((n) => n.id)).size).toBe(NODES.length);
    for (const n of NODES) {
      expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= MAP_W && n.y + n.h <= MAP_H, n.id).toBe(true);
    }
    for (const [i, a] of NODES.entries()) {
      for (const b of NODES.slice(i + 1)) {
        const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
        expect(apart, `${a.id} / ${b.id}`).toBe(true);
      }
    }
  });

  it("keeps every zone inside the map", () => {
    for (const z of ZONES) {
      expect(z.x >= 0 && z.y >= 0 && z.x + z.w <= MAP_W && z.y + z.h <= MAP_H, z.id).toBe(true);
    }
  });

  it("draws every line at right angles, from the outline of one node to the outline of the other", () => {
    expect(new Set(EDGES.map((e) => e.id)).size).toBe(EDGES.length);
    for (const e of EDGES) {
      expect(e.id).toBe(`${e.from}-${e.to}`);
      expect(e.points.length, e.id).toBeGreaterThanOrEqual(2);
      expect(onBorder(e.points[0], nodeOf(e.from)), `${e.id} start`).toBe(true);
      expect(onBorder(e.points[e.points.length - 1], nodeOf(e.to)), `${e.id} end`).toBe(true);
      for (const s of segments(e)) {
        const straight = (s.a[0] === s.b[0]) !== (s.a[1] === s.b[1]);
        expect(straight, `${e.id} ${JSON.stringify(s)}`).toBe(true);
      }
    }
  });

  it("runs no line through a node", () => {
    for (const e of EDGES) {
      for (const s of segments(e)) {
        for (const n of NODES) {
          expect(crosses(s, n), `${e.id} through ${n.id}`).toBe(false);
        }
      }
    }
  });

  it("lets two lines share a path or cross only when they leave the same node", () => {
    for (const [i, a] of EDGES.entries()) {
      for (const b of EDGES.slice(i + 1)) {
        if (a.from === b.from) continue;
        for (const p of segments(a)) {
          for (const q of segments(b)) {
            expect(collide(p, q), `${a.id} / ${b.id}`).toBe(false);
          }
        }
      }
    }
  });
});

describe("architecture map — flows", () => {
  const nodeIds = new Set<string>(NODES.map((n) => n.id));
  const edgeById = new Map<string, MapEdge>(EDGES.map((e) => [e.id, e]));

  it("names only nodes and lines that exist, and a step's lines join its own nodes", () => {
    expect(new Set(FLOWS.map((f) => f.id)).size).toBe(FLOWS.length);
    for (const f of FLOWS) {
      expect(f.steps.length, f.id).toBeGreaterThanOrEqual(4);
      expect(f.steps.length, f.id).toBeLessThanOrEqual(7);
      for (const [i, s] of f.steps.entries()) {
        const where = `${f.id} step ${i + 1}`;
        expect(s.title.trim(), where).not.toBe("");
        expect(s.text.trim(), where).not.toBe("");
        expect(s.nodes.length, where).toBeGreaterThan(0);
        for (const id of s.nodes) expect(nodeIds.has(id), `${where}: ${id}`).toBe(true);
        for (const e of s.edges) {
          const edge = edgeById.get(e.id);
          expect(edge, `${where}: ${e.id}`).toBeTruthy();
          expect(s.nodes.includes(edge!.from) && s.nodes.includes(edge!.to), `${where}: ${e.id}`).toBe(true);
        }
      }
    }
  });

  it("uses every node and every line in at least one flow", () => {
    const usedNodes = new Set(FLOWS.flatMap((f) => f.steps.flatMap((s) => s.nodes)));
    const usedEdges = new Set(FLOWS.flatMap((f) => f.steps.flatMap((s) => s.edges.map((e) => e.id))));
    expect(NODES.filter((n) => !usedNodes.has(n.id)).map((n) => n.id)).toEqual([]);
    expect(EDGES.filter((e) => !usedEdges.has(e.id)).map((e) => e.id)).toEqual([]);
  });

  it("says where each component is defined and what it does", () => {
    for (const n of NODES) {
      expect(n.does.trim(), n.id).not.toBe("");
      expect(n.source.length, n.id).toBeGreaterThan(0);
    }
  });

  it("keeps the copy plain: no dash, arrow, middle dot or exclamation mark", () => {
    const copy = [
      ...NODES.flatMap((n) => [n.title, n.sub, n.does]),
      ...ZONES.map((z) => z.title),
      ...FLOWS.flatMap((f) => [
        f.title, f.summary, f.hrefLabel ?? "",
        ...f.steps.flatMap((s) => [s.title, s.text, ...(s.facts ?? []).flatMap((x) => [x.label, x.value])]),
      ]),
    ];
    for (const text of copy) {
      expect(text).not.toMatch(/[—–→·!]/);
      // A comma never follows a connective ending.
      expect(text).not.toMatch(/(고|며|지만|면서),/);
    }
  });
});

describe("architecture map — state", () => {
  it("lights one step: its nodes on, its lines moving, the rest dimmed", () => {
    const chat = flowOf("chat");
    const state = stepState(chat, 1);
    expect(state.nodes.api).toBe("on");
    expect(state.nodes.guardrail).toBe("on");
    expect(state.nodes.sonnet).toBe("dim");
    expect(state.nodes.browser).toBe("dim");
    expect(state.edges["api-guardrail"]).toBe("fwd");
    expect(state.edges["api-sonnet"]).toBe("dim");
    expect(Object.keys(state.nodes).length).toBe(NODES.length);
    expect(Object.keys(state.edges).length).toBe(EDGES.length);
  });

  it("shows the answer coming back as the reverse direction", () => {
    const chat = flowOf("chat");
    const last = stepState(chat, chat.steps.length - 1);
    expect(last.edges["alb-api"]).toBe("back");
    expect(last.edges["browser-cloudfront"]).toBe("back");
  });

  it("lights a whole flow without motion, also for a step that does not exist", () => {
    const load = flowOf("load");
    for (const state of [flowState(load), stepState(load, -1), stepState(load, 99)]) {
      expect(state.nodes.loader).toBe("on");
      expect(state.nodes.titan).toBe("on");
      expect(state.nodes.api).toBe("dim");
      expect(state.edges["loader-neptune"]).toBe("on");
      expect(state.edges["alb-api"]).toBe("dim");
      expect(Object.values(state.edges)).not.toContain("fwd");
      expect(Object.values(state.edges)).not.toContain("back");
    }
  });

  it("lights a component with what it is connected to", () => {
    const state = nodeState("loader");
    expect(state.nodes.loader).toBe("on");
    for (const id of ["dataset", "neptune", "aoss", "titan"] as const) expect(state.nodes[id]).toBe("on");
    expect(state.nodes.api).toBe("dim");
    expect(state.edges["loader-aoss"]).toBe("on");
    expect(state.edges["api-aoss"]).toBe("dim");
  });

  it("lists the flows a component takes part in", () => {
    expect(flowsOf("loader").map((f) => f.id)).toEqual(["load"]);
    expect(flowsOf("api").map((f) => f.id)).toEqual(["request", "login", "chat", "search", "eightd", "saved"]);
    expect(flowsOf("kb").map((f) => f.id)).toEqual(["chat", "eightd"]);
  });
});

const PREFIX = "ontology-mfg-dev";

function status(over: Partial<InfraStatus> = {}): InfraStatus {
  return {
    checked_at: "2026-12-15T00:39:33+00:00",
    cache_ttl_s: 30,
    compute: {
      cluster: `${PREFIX}-cluster`,
      services: [
        { name: `${PREFIX}-api`, status: "ACTIVE", desired: 2, running: 2, pending: 0 },
        { name: `${PREFIX}-web`, status: "ACTIVE", desired: 2, running: 1, pending: 1 },
      ],
    },
    graph: { identifier: `${PREFIX}-neptune`, status: "available", capacity_unit: "NCU", current_capacity: 2.5 },
    documents: { identifier: `${PREFIX}-aurora`, status: "modifying", capacity_unit: "ACU", current_capacity: 0.5 },
    search: { collection: `${PREFIX}-search`, status: "ACTIVE", index: "mfg-search", doc_count: 4370 },
    edge: { status: "Deployed", enabled: true, aliases: [] },
    auth: { pool_name: "mfg-pool", estimated_users: 2 },
    ai: {
      chat_model: "global.anthropic.claude-sonnet-5-5", chat_effort: "low",
      haiku_model: "global.anthropic.claude-haiku-5-5", embed_model: "amazon.titan-embed-text-v2:0",
      rerank_model: null, guardrail_id: "gr-test", guardrail_version: "3", kb_id: null,
    },
    ...over,
  };
}

describe("architecture map — live values", () => {
  it("has nothing to say before the status arrives", () => {
    expect(liveValues(null)).toEqual({});
    expect(liveValues(undefined)).toEqual({});
  });

  it("puts the state of each resource on its node", () => {
    const live = liveValues(status());
    expect(live.api).toEqual({ text: "태스크 2 / 2", tone: "ok" });
    expect(live.web).toEqual({ text: "태스크 1 / 2", tone: "warn" });
    expect(live.neptune).toEqual({ text: "available, 2.5 NCU", tone: "ok" });
    expect(live.aurora).toEqual({ text: "modifying, 0.5 ACU", tone: "warn" });
    expect(live.aoss).toEqual({ text: "ACTIVE, 문서 4,370건", tone: "ok" });
    expect(live.cloudfront).toEqual({ text: "Deployed", tone: "ok" });
    expect(live.cognito).toEqual({ text: "사용자 2명", tone: "muted" });
    expect(live.sonnet).toEqual({ text: "effort low", tone: "muted" });
    expect(live.guardrail).toEqual({ text: "버전 3", tone: "muted" });
    expect(live.kb).toEqual({ text: "설정 없음", tone: "muted" });
    expect(live.alb).toBeUndefined();
    expect(live.loader).toBeUndefined();
  });

  it("shows why a group was not read instead of a zero", () => {
    const live = liveValues(status({
      compute: { services: [], error: "access_denied" },
      graph: { capacity_unit: "NCU", error: "unreachable" },
      documents: { capacity_unit: "ACU", error: "not_found" },
      search: { error: "not_configured" },
      edge: { aliases: [], error: "error" },
      auth: { error: "access_denied" },
    }));
    expect(live.api).toEqual({ text: "권한 없음", tone: "warn" });
    expect(live.web).toEqual({ text: "권한 없음", tone: "warn" });
    expect(live.neptune).toEqual({ text: "응답 없음", tone: "warn" });
    expect(live.aurora).toEqual({ text: "찾을 수 없음", tone: "warn" });
    expect(live.aoss).toEqual({ text: "설정 없음", tone: "warn" });
    expect(live.cloudfront).toEqual({ text: "조회 실패", tone: "warn" });
    expect(live.cognito).toEqual({ text: "권한 없음", tone: "warn" });
    for (const v of Object.values(live)) expect(v.text).not.toMatch(/\b0\b/);
  });

  it("keeps the state when only the figure next to it is missing", () => {
    const live = liveValues(status({
      graph: { status: "available", capacity_unit: "NCU", current_capacity: null, current_capacity_error: "access_denied" },
      search: { status: "ACTIVE", doc_count: null, doc_count_error: "not_configured" },
      compute: { services: [{ name: `${PREFIX}-api`, desired: null, running: null }] },
    }));
    expect(live.neptune).toEqual({ text: "available", tone: "ok" });
    expect(live.aoss).toEqual({ text: "ACTIVE", tone: "ok" });
    expect(live.api).toBeUndefined();
    expect(live.web).toBeUndefined();
  });

  it("marks a failed state and a missing guardrail", () => {
    const base = status();
    const live = liveValues(status({
      graph: { status: "failed", capacity_unit: "NCU" },
      ai: { ...base.ai, guardrail_id: null, kb_id: "kb-test" },
    }));
    expect(live.neptune).toEqual({ text: "failed", tone: "bad" });
    expect(live.guardrail).toEqual({ text: "설정 없음", tone: "warn" });
    expect(live.kb).toEqual({ text: "설정됨", tone: "muted" });
  });
});
