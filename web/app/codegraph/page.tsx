"use client";
import { useEffect, useState } from "react";
import { ExternalLink, FileText, Braces, Maximize2, Minimize2 } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";

// The parts of graphify's graph.json this page reads. manifest.json is only a
// per-file hash list, so the counts come from the graph itself.
interface GraphFile {
  nodes?: unknown[];
  links?: unknown[];
  community_labels?: Record<string, unknown>;
  built_at_commit?: string;
}

const STATIC_BASE = "/codegraph";

export default function CodeGraphPage() {
  const [graph, setGraph] = useState<GraphFile | null>(null);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    fetch(`${STATIC_BASE}/graph.json`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.json();
      })
      .then((d) => setGraph(d as GraphFile))
      .catch((e) => setGraphError(e instanceof Error ? e.message : String(e)));
  }, []);

  // ESC exits fullscreen
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFullscreen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  // Best-effort: graphify's schema isn't strictly versioned, so show what is there.
  const stats: Array<[string, string]> = [];
  if (graph) {
    if (Array.isArray(graph.nodes)) stats.push(["노드", graph.nodes.length.toLocaleString()]);
    if (Array.isArray(graph.links)) stats.push(["엣지", graph.links.length.toLocaleString()]);
    if (graph.community_labels && typeof graph.community_labels === "object") {
      stats.push(["커뮤니티", Object.keys(graph.community_labels).length.toLocaleString()]);
    }
    if (typeof graph.built_at_commit === "string") stats.push(["커밋", graph.built_at_commit.slice(0, 8)]);
  }

  const statLine = stats.length > 0 && (
    <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-2xs">
      {stats.map(([k, v]) => (
        <div key={k} className="flex items-center gap-1">
          <dt className="text-ink-500">{k}</dt>
          <dd className="text-ink-100">{v}</dd>
        </div>
      ))}
    </dl>
  );

  // Fullscreen mode: iframe takes the whole viewport with a single dismiss button.
  if (fullscreen) {
    return (
      <div className="fixed inset-0 z-50 bg-ink-950 flex flex-col">
        <div className="h-12 shrink-0 flex items-center gap-4 px-4 border-b border-ink-700">
          <span className="text-sm font-medium text-ink-100">코드 지식 그래프</span>
          {statLine}
          <button
            type="button"
            onClick={() => setFullscreen(false)}
            className="btn btn-secondary btn-sm ml-auto"
          >
            <Minimize2 strokeWidth={1.5} /> 전체 화면 닫기
            <kbd className="tag">Esc</kbd>
          </button>
        </div>
        <iframe
          title="graphify code graph (fullscreen)"
          src={`${STATIC_BASE}/graph.html`}
          className="flex-1 w-full"
          style={{ border: 0 }}
        />
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col">
      <PageHeader
        title="코드 지식 그래프"
        meta="graphify가 AST로 추출한 이 저장소의 함수, 클래스, 파일 관계"
      />

      <div className="flex-1 min-h-0 flex flex-col gap-3 px-6 py-4">
        {/* One compact tool row — keeps the iframe as tall as possible */}
        <div className="flex items-center gap-4 flex-wrap">
          {statLine}
          <p className="text-xs text-ink-500">
            점은 코드 요소, 색은 커뮤니티입니다. 점을 누르면 오른쪽 패널에 정보와 이웃을 표시합니다
          </p>
          <div className="flex items-center gap-2 ml-auto">
            <button type="button" onClick={() => setFullscreen(true)} className="btn btn-secondary btn-sm">
              <Maximize2 strokeWidth={1.5} /> 전체 화면
            </button>
            <a href={`${STATIC_BASE}/graph.html`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
              <ExternalLink strokeWidth={1.5} /> 새 탭
            </a>
            <a href={`${STATIC_BASE}/GRAPH_REPORT.md`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
              <FileText strokeWidth={1.5} /> 리포트
            </a>
            <a href={`${STATIC_BASE}/graph.json`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">
              <Braces strokeWidth={1.5} /> JSON
            </a>
          </div>
        </div>

        {graphError && (
          <p role="alert" className="notice notice-bad">graph.json을 불러오지 못했습니다 ({graphError})</p>
        )}

        <div className="flex-1 min-h-0 rounded-lg border border-ink-700 bg-ink-975 overflow-hidden">
          <iframe
            title="graphify code graph"
            src={`${STATIC_BASE}/graph.html`}
            className="w-full h-full block"
            style={{ border: 0 }}
          />
        </div>
      </div>
    </div>
  );
}
