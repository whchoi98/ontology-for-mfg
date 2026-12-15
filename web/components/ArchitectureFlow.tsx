"use client";

// /ops/architecture — what is deployed and how a request moves through it.
// The map, the flows and every sentence come from lib/architecture-flow.ts; this
// file only turns the state those functions return into SVG.
import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowUpRight, Binary, BookOpen, ChevronLeft, ChevronRight, Database, FileJson, Globe,
  KeyRound, MessagesSquare, Monitor, PackageOpen, PanelsTopLeft, Pause, PenLine, Play,
  Search, Server, ShieldCheck, Split, SquareFunction, Waypoints, type LucideIcon,
} from "lucide-react";

import { opsResources, type InfraStatus } from "@/lib/api-client";
import {
  EDGES, FLOWS, MAP_H, MAP_W, NODES, STEP_MS, ZONES,
  flowState, flowsOf, liveValues, nodeState, stepState,
  type EdgeState, type FlowId, type LiveTone, type MapEdge, type MapNode, type NodeId, type Point,
} from "@/lib/architecture-flow";
import { Section, fmtLocal } from "@/components/OpsParts";

const ICON: Record<NodeId, LucideIcon> = {
  browser: Monitor, edge: SquareFunction, cloudfront: Globe, cognito: KeyRound, alb: Split,
  web: PanelsTopLeft, api: Server, neptune: Waypoints, aoss: Search, aurora: Database,
  dataset: FileJson, loader: PackageOpen, guardrail: ShieldCheck, sonnet: MessagesSquare,
  haiku: PenLine, kb: BookOpen, titan: Binary,
};

const EDGE_CLASS: Record<EdgeState, string> = {
  dim: "stroke-ink-700 transition-colors",
  on: "stroke-ink-400 transition-colors",
  fwd: "stroke-accent-400 flow-fwd",
  back: "stroke-accent-400 flow-back",
};
const ARROW_CLASS: Record<EdgeState, string> = {
  dim: "fill-ink-700 transition-colors",
  on: "fill-ink-400 transition-colors",
  fwd: "fill-accent-400",
  back: "fill-accent-400",
};
/** Lit lines are drawn last, so a line that shares a path with a dimmed one stays on top. */
const EDGE_RANK: Record<EdgeState, number> = { dim: 0, on: 1, fwd: 2, back: 2 };

const LIVE_FILL: Record<LiveTone, string> = {
  ok: "fill-ok", warn: "fill-warn", bad: "fill-bad", muted: "fill-ink-500",
};
const LIVE_TEXT: Record<LiveTone, string> = {
  ok: "text-ok", warn: "text-warn", bad: "text-bad", muted: "text-ink-400",
};

const pathOf = (points: Point[]) => points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");

/** The arrowhead at the end of a line: its tip on `tip`, pointing away from `from`. */
function arrowOf(from: Point, tip: Point): string {
  const dx = Math.sign(tip[0] - from[0]);
  const dy = Math.sign(tip[1] - from[1]);
  const base: Point = [tip[0] - dx * 7, tip[1] - dy * 7];
  return [
    tip,
    [base[0] - dy * 3.5, base[1] + dx * 3.5],
    [base[0] + dy * 3.5, base[1] - dx * 3.5],
  ].map(([x, y]) => `${x},${y}`).join(" ");
}

/** Copy with `code` spans: the text between backticks is set in mono. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("`").map((part, i) =>
        i % 2 ? (
          <code key={i} className="rounded-sm border bg-ink-800 px-1 py-px font-mono text-2xs text-ink-200">
            {part}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function ArchitectureView() {
  const [flowId, setFlowId] = useState<FlowId>("request");
  const [step, setStep] = useState<number | null>(null);
  const [nodeId, setNodeId] = useState<NodeId | null>(null);
  const [playing, setPlaying] = useState(false);
  const [status, setStatus] = useState<InfraStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);

  const flow = FLOWS.find((f) => f.id === flowId) ?? FLOWS[0];
  const last = flow.steps.length - 1;

  // The map is complete without the status; the values on the nodes are an extra.
  useEffect(() => {
    let alive = true;
    opsResources()
      .then((s) => { if (alive) setStatus(s); })
      .catch(() => { if (alive) setStatusFailed(true); });
    return () => { alive = false; };
  }, []);

  // Playing moves one step at a time and stops on the last one.
  useEffect(() => {
    if (!playing || step === null) return;
    const timer = setTimeout(() => {
      if (step + 1 >= last) setPlaying(false);
      setStep(Math.min(step + 1, last));
    }, STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, step, last]);

  const pickFlow = (id: FlowId) => { setFlowId(id); setStep(null); setNodeId(null); setPlaying(false); };
  const pickStep = (i: number | null) => { setStep(i); setNodeId(null); setPlaying(false); };
  const pickNode = (id: NodeId) => { setNodeId((cur) => (cur === id ? null : id)); setPlaying(false); };
  const play = () => { setNodeId(null); setStep(0); setPlaying(true); };
  const prev = () => pickStep(step === null ? 0 : Math.max(step - 1, 0));
  const next = () => pickStep(step === null ? 0 : Math.min(step + 1, last));

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowRight") { e.preventDefault(); next(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); prev(); }
    else if (e.key === "Escape") pickStep(null);
  };

  const state = nodeId ? nodeState(nodeId) : step !== null ? stepState(flow, step) : flowState(flow);
  const focused = nodeId !== null || step !== null;
  const live = liveValues(status);
  const selectedNode = nodeId ? NODES.find((n) => n.id === nodeId) : undefined;
  const stepNo = step ?? 0;
  const currentStep = step !== null ? flow.steps[step] : undefined;

  return (
    <div className="space-y-6">
      <div className="max-w-3xl space-y-2 text-sm leading-6 text-ink-400">
        <p>
          이 데모가 배포된 구성과 요청 하나가 처리되는 순서입니다. 접속 경로는 CloudFront, ALB, ECS Fargate의
          web과 api 순서입니다.
        </p>
        <p>
          api는 세 저장소를 읽습니다. Neptune(지식 그래프), OpenSearch Serverless(검색 인덱스), Aurora
          PostgreSQL(문서 저장소)입니다. 모델과 Guardrails는 Amazon Bedrock에서 호출합니다. 데이터는 일회성
          loader task가 적재합니다.
        </p>
      </div>

      <Section title="동작 방식">
        <div className="space-y-3" onKeyDown={onKeyDown}>
          <div role="group" aria-label="흐름 선택" className="flex flex-wrap gap-2">
            {FLOWS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={f.id === flowId}
                onClick={() => pickFlow(f.id)}
                className={f.id === flowId ? "btn btn-secondary btn-sm" : "btn btn-ghost btn-sm"}
              >
                {f.title}
              </button>
            ))}
          </div>

          {/* The controls sit above the map: a step is picked and seen on one screen. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex shrink-0 items-center gap-2">
              {playing ? (
                <button key="pause" type="button" onClick={() => setPlaying(false)} className="btn btn-primary btn-sm">
                  <Pause strokeWidth={1.5} />
                  멈춤
                </button>
              ) : (
                <button key="play" type="button" onClick={play} className="btn btn-primary btn-sm">
                  <Play strokeWidth={1.5} />
                  처음부터 재생
                </button>
              )}
              <button
                type="button" onClick={prev} disabled={step === null || step === 0}
                aria-label="이전 단계" className="btn btn-secondary btn-sm"
              >
                <ChevronLeft strokeWidth={1.5} />
              </button>
              <button
                type="button" onClick={next} disabled={step === last}
                aria-label="다음 단계" className="btn btn-secondary btn-sm"
              >
                <ChevronRight strokeWidth={1.5} />
              </button>
            </div>
            <div data-caption className="flex min-w-0 items-baseline gap-2 text-sm">
              {selectedNode ? (
                <>
                  <span className="shrink-0 font-mono text-2xs text-ink-500">구성 요소</span>
                  <span className="min-w-0 truncate text-ink-100">{selectedNode.title}</span>
                </>
              ) : currentStep ? (
                <>
                  <span className="shrink-0 font-mono text-2xs text-accent-300">{stepNo + 1} / {flow.steps.length}</span>
                  <span className="min-w-0 truncate text-ink-100">{currentStep.title}</span>
                </>
              ) : (
                <span className="font-mono text-2xs text-ink-500">흐름 전체, {flow.steps.length}단계</span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border bg-ink-975 p-4">
            <svg
              viewBox={`0 0 ${MAP_W} ${MAP_H}`}
              role="group"
              aria-label="아키텍처 지도"
              className="block h-auto w-full min-w-240 select-none"
            >
              {ZONES.map((z) => (
                <g key={z.id}>
                  <rect
                    x={z.x} y={z.y} width={z.w} height={z.h} rx={12}
                    className="fill-none stroke-ink-700" strokeDasharray="4 4"
                  />
                  <text x={z.x + 12} y={z.y + 19} className="fill-ink-500 text-2xs">{z.title}</text>
                </g>
              ))}

              {[...EDGES].sort((a, b) => EDGE_RANK[state.edges[a.id]] - EDGE_RANK[state.edges[b.id]]).map((e) => (
                <EdgeLine key={e.id} edge={e} state={state.edges[e.id]} />
              ))}

              {NODES.map((n) => (
                <NodeBox
                  key={n.id}
                  node={n}
                  lit={state.nodes[n.id] === "on"}
                  focused={focused}
                  selected={n.id === nodeId}
                  live={live[n.id]}
                  onPick={() => pickNode(n.id)}
                />
              ))}
            </svg>
          </div>

          <p className="text-2xs leading-4 text-ink-500">
            실선은 요청이 지나는 경로, 점선은 로그인과 엣지 함수 같은 보조 경로입니다. 움직이는 선은 지금 단계의
            호출이고 화살촉이 방향입니다. 노드를 누르면 그 구성 요소의 설명을 봅니다.{" "}
            {status && <>노드의 값은 {fmtLocal(status.checked_at)}에 조회한 자원 상태입니다.</>}
            {statusFailed && <>자원 상태를 불러오지 못해 지도에는 구성만 표시합니다.</>}
          </p>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="card p-4">
              <h3 className="text-sm font-medium text-ink-100">{flow.title}</h3>
              <p className="mt-1 text-xs leading-5 text-ink-400">{flow.summary}</p>

              <ol className="mt-4 space-y-2">
                {flow.steps.map((s, i) => (
                  <li key={s.title}>
                    <button
                      type="button"
                      onClick={() => pickStep(i === step && !nodeId ? null : i)}
                      aria-current={i === step ? "step" : undefined}
                      className={i === step ? "chip border-accent-400 bg-ink-800" : "chip"}
                    >
                      <span className={i === step ? "w-4 shrink-0 font-mono text-2xs text-accent-300" : "w-4 shrink-0 font-mono text-2xs text-ink-500"}>
                        {i + 1}
                      </span>
                      <span className="min-w-0">{s.title}</span>
                    </button>
                  </li>
                ))}
              </ol>
              <p className="mt-3 text-2xs leading-4 text-ink-500">
                왼쪽과 오른쪽 화살표 키로 단계를 옮기고 Esc로 흐름 전체를 봅니다.
              </p>
            </div>

            <div role="status" className="card p-4">
              {selectedNode ? (
                <NodeDetail
                  node={selectedNode}
                  live={live[selectedNode.id]}
                  onFlow={pickFlow}
                  onClose={() => setNodeId(null)}
                />
              ) : currentStep ? (
                <div>
                  <div className="font-mono text-2xs text-ink-500">
                    {flow.title} {stepNo + 1} / {flow.steps.length}
                  </div>
                  <h3 className="mt-1 text-sm font-medium text-ink-100">{currentStep.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-ink-300"><Rich text={currentStep.text} /></p>
                  {currentStep.facts && (
                    <dl className="mt-3 divide-y divide-ink-700 border-t">
                      {currentStep.facts.map((f) => (
                        <div key={f.label} className="flex gap-4 py-2 text-xs">
                          <dt className="w-28 shrink-0 text-ink-500">{f.label}</dt>
                          <dd className="min-w-0 break-words font-mono text-2xs leading-5 text-ink-200">{f.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <FlowLink href={flow.href} label={flow.hrefLabel} />
                </div>
              ) : (
                <div>
                  <div className="font-mono text-2xs text-ink-500">흐름 전체, {flow.steps.length}단계</div>
                  <h3 className="mt-1 text-sm font-medium text-ink-100">{flow.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-ink-300">
                    지도에는 이 흐름이 지나는 구성 요소가 켜져 있습니다. 단계를 누르거나 「처음부터 재생」을 누르면
                    한 단계씩 표시합니다.
                  </p>
                  <FlowLink href={flow.href} label={flow.hrefLabel} />
                </div>
              )}
            </div>
          </div>
        </div>
      </Section>

      <Section title="구성 요소">
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b">
                <th className="h-9 px-4 text-left text-xs font-normal whitespace-nowrap text-ink-500">구성 요소</th>
                <th className="h-9 px-4 text-left text-xs font-normal whitespace-nowrap text-ink-500">하는 일</th>
                <th className="h-9 px-4 text-left text-xs font-normal whitespace-nowrap text-ink-500">정의한 곳</th>
                <th className="h-9 px-4 text-left text-xs font-normal whitespace-nowrap text-ink-500">지금 상태</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {NODES.map((n) => {
                const value = live[n.id];
                return (
                  <tr key={n.id} className={n.id === nodeId ? "bg-ink-800 align-top" : "align-top"}>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="text-ink-100">{n.title}</div>
                      <div className="text-2xs text-ink-500">{n.sub}</div>
                    </td>
                    <td className="px-4 py-3 text-xs leading-5 text-ink-300"><Rich text={n.does} /></td>
                    <td className="px-4 py-3">
                      {n.source.map((path) => (
                        <div key={path} className="font-mono text-2xs leading-5 whitespace-nowrap text-ink-400">{path}</div>
                      ))}
                    </td>
                    <td className="px-4 py-3 font-mono text-2xs leading-5 whitespace-nowrap">
                      {value ? <span className={LIVE_TEXT[value.tone]}>{value.text}</span> : <span className="text-ink-500">—</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

function EdgeLine({ edge, state }: { edge: MapEdge; state: EdgeState }) {
  const moving = state === "fwd" || state === "back";
  const pts = edge.points;
  // The answer comes back along the same line: the arrowhead moves to the other end.
  const arrow = state === "back" ? arrowOf(pts[1], pts[0]) : arrowOf(pts[pts.length - 2], pts[pts.length - 1]);
  return (
    <g data-edge={edge.id} data-state={state}>
      <path
        d={pathOf(pts)}
        fill="none"
        strokeWidth={moving ? 2 : 1.5}
        strokeDasharray={edge.aux && !moving ? "2 4" : undefined}
        className={EDGE_CLASS[state]}
      />
      <polygon points={arrow} className={ARROW_CLASS[state]} />
    </g>
  );
}

function NodeBox({ node: n, lit, focused, selected, live, onPick }: {
  node: MapNode;
  lit: boolean;
  /** A step or a component is being shown, not the flow as a whole. */
  focused: boolean;
  selected: boolean;
  live?: { text: string; tone: LiveTone };
  onPick: () => void;
}) {
  const Icon = ICON[n.id];
  const box = !lit
    ? "fill-ink-950 stroke-ink-700"
    : selected
      ? "fill-ink-800 stroke-accent-300"
      : focused
        ? "fill-ink-800 stroke-accent-400"
        : "fill-ink-900 stroke-ink-600";
  return (
    <g
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={live ? `${n.title}, ${n.sub}, ${live.text}` : `${n.title}, ${n.sub}`}
      data-node={n.id}
      data-state={lit ? "on" : "dim"}
      onClick={onPick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(); }
      }}
      className={lit
        ? "group cursor-pointer opacity-100 outline-hidden transition-opacity"
        : "group cursor-pointer opacity-45 outline-hidden transition-opacity"}
    >
      <rect
        x={n.x} y={n.y} width={n.w} height={n.h} rx={8}
        strokeWidth={selected ? 1.5 : 1}
        strokeDasharray={n.optional ? "4 3" : undefined}
        className={`${box} transition-colors group-hover:fill-ink-800 group-focus-visible:stroke-accent-300`}
      />
      <Icon x={n.x + 10} y={n.y + 11} width={14} height={14} strokeWidth={1.5} aria-hidden className="text-ink-400" />
      <text x={n.x + 30} y={n.y + 22} className="fill-ink-100 text-xs font-medium">{n.title}</text>
      <text x={n.x + 10} y={n.y + 39} className="fill-ink-400 text-2xs">{n.sub}</text>
      {live && (
        <text x={n.x + 10} y={n.y + 55} className={`${LIVE_FILL[live.tone]} font-mono text-2xs`}>{live.text}</text>
      )}
    </g>
  );
}

function NodeDetail({ node: n, live, onFlow, onClose }: {
  node: MapNode;
  live?: { text: string; tone: LiveTone };
  onFlow: (id: FlowId) => void;
  onClose: () => void;
}) {
  return (
    <div>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-2xs text-ink-500">구성 요소</div>
          <h3 className="mt-1 text-sm font-medium text-ink-100">{n.title}</h3>
          <div className="text-xs text-ink-500">{n.sub}</div>
        </div>
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm shrink-0">흐름으로 돌아가기</button>
      </div>
      <p className="mt-2 text-sm leading-6 text-ink-300"><Rich text={n.does} /></p>
      <dl className="mt-3 divide-y divide-ink-700 border-t">
        <div className="flex gap-4 py-2 text-xs">
          <dt className="w-28 shrink-0 text-ink-500">지금 상태</dt>
          <dd className="font-mono text-2xs leading-5">
            {live ? <span className={LIVE_TEXT[live.tone]}>{live.text}</span> : <span className="text-ink-500">—</span>}
          </dd>
        </div>
        <div className="flex gap-4 py-2 text-xs">
          <dt className="w-28 shrink-0 text-ink-500">정의한 곳</dt>
          <dd className="min-w-0">
            {n.source.map((path) => (
              <div key={path} className="font-mono text-2xs leading-5 break-all text-ink-200">{path}</div>
            ))}
          </dd>
        </div>
        <div className="flex gap-4 py-2 text-xs">
          <dt className="w-28 shrink-0 text-ink-500">나오는 흐름</dt>
          <dd className="flex min-w-0 flex-wrap gap-2">
            {flowsOf(n.id).map((f) => (
              <button key={f.id} type="button" onClick={() => onFlow(f.id)} className="btn btn-secondary btn-sm">
                {f.title}
              </button>
            ))}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function FlowLink({ href, label }: { href?: string; label?: string }) {
  if (!href || !label) return null;
  return (
    <Link href={href} className="mt-3 inline-flex items-center gap-1 text-xs text-accent-300 hover:text-accent-200">
      {label}
      <ArrowUpRight size={14} strokeWidth={1.5} aria-hidden />
    </Link>
  );
}
