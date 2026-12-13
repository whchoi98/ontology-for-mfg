"use client";

import { use, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { PanelRightClose, PanelRightOpen, Search as SearchIcon } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { DomainGlyph } from "@/components/DomainGlyph";
import { getObject, listObjects } from "@/lib/api-client";
import { classMeta, domainOf } from "@/lib/ontology-meta";

const CytoscapeView = dynamic(
  () => import("@/components/CytoscapeView").then((m) => m.CytoscapeView),
  { ssr: false },
);

interface ListItem { id: string; name: string; rank_score?: number; properties?: Record<string, unknown> }
interface ListResponse { type: string; label: string; total: number; items: ListItem[]; _synthetic?: boolean }
interface DetailResponse {
  type: string; label: string; id: string; name: string;
  properties: Record<string, unknown>;
  subgraph: {
    nodes: Array<{ data: { id: string; label?: string; [k: string]: unknown } }>;
    edges: Array<{ data: { id: string; source: string; target: string; type?: string } }>;
  };
  neighbor_summary: Record<string, number>;
}

function formatValue(v: unknown): string {
  if (v == null || v === "") return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

// Next 15+ passes route params as a Promise; client pages unwrap it with
// React `use()` (sync access was removed in Next 16).
export default function ObjectTypePage({ params }: { params: Promise<{ type: string }> }) {
  const { type } = use(params);
  const meta = classMeta(type);
  const typeName = meta?.ko ?? type;
  const domain = domainOf(type);

  const [list, setList] = useState<ListResponse | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailSlug, setDetailSlug] = useState<string>(type);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);

  // List load — refresh when slug changes. Cleanup aborts the request and the
  // `aborted` check drops any response that still lands for the old slug.
  useEffect(() => {
    const ctrl = new AbortController();
    setList(null);
    setListError(null);
    setSelectedId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailSlug(type);
    listObjects<ListResponse>(type, 100, ctrl.signal)
      .then((d) => { if (!ctrl.signal.aborted) setList(d); })
      .catch((e) => {
        if (!ctrl.signal.aborted) setListError(e instanceof Error ? e.message : String(e));
      });
    return () => ctrl.abort();
  }, [type]);

  // Auto-select first item once list arrives
  useEffect(() => {
    if (list && list.items.length && !selectedId) setSelectedId(list.items[0].id);
  }, [list, selectedId]);

  // Detail load — fetch subgraph for current selection. A superseded request
  // (rapid A→B clicks) is aborted and can neither render A's data under B's
  // highlight nor clear B's loading state early.
  useEffect(() => {
    if (!selectedId || !detailSlug) return;
    const ctrl = new AbortController();
    setDetailLoading(true);
    setDetailError(null);
    getObject<DetailResponse>(detailSlug, selectedId, ctrl.signal)
      .then((d) => { if (!ctrl.signal.aborted) setDetail(d); })
      .catch((e) => {
        if (!ctrl.signal.aborted) setDetailError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => { if (!ctrl.signal.aborted) setDetailLoading(false); });
    return () => ctrl.abort();
  }, [selectedId, detailSlug]);

  const filteredItems = useMemo(() => {
    if (!list) return [];
    const f = filter.trim().toLowerCase();
    if (!f) return list.items;
    return list.items.filter(
      (it) => it.name.toLowerCase().includes(f) || it.id.toLowerCase().includes(f),
    );
  }, [list, filter]);

  function handleNodeTap(nodeId: string, nodeLabel: string) {
    if (!nodeId) return;
    setDetailSlug(nodeLabel);
    setSelectedId(nodeId);
    if (!inspectorOpen) setInspectorOpen(true);
  }

  // Neighbour classes of the object in view, in the order the API returns them.
  const neighbors = detail
    ? Object.entries(detail.neighbor_summary).map(([label, count]) => ({
        label, count, ko: classMeta(label)?.ko ?? label, domain: domainOf(label),
      }))
    : [];
  const detailDomain = detail ? domainOf(detail.label) : domain;
  const detailTypeName = detail ? classMeta(detail.label)?.ko ?? detail.label : typeName;

  return (
    <div className="min-h-screen xl:h-screen flex flex-col">
      <PageHeader title={typeName} meta={`MATCH (n:${type}) 과 1-hop 이웃`} />

      <div
        className={[
          "flex-1 min-h-0 grid grid-cols-1 xl:grid-rows-[minmax(0,1fr)]",
          inspectorOpen
            ? "xl:grid-cols-[280px_minmax(0,1fr)_320px]"
            : "xl:grid-cols-[280px_minmax(0,1fr)]",
        ].join(" ")}
      >
        {/* List pane */}
        <aside className="border-b xl:border-b-0 xl:border-r border-ink-700 bg-ink-900 flex flex-col min-h-0 max-h-80 xl:max-h-none">
          <div className="px-4 pt-4 pb-3">
            <div className="flex items-center gap-2 text-xs text-ink-400">
              <DomainGlyph domain={domain} />
              <span>{domain.ko}</span>
              <span className="tag ml-auto">{type}</span>
            </div>
            {meta?.desc && <p className="mt-2 text-xs leading-5 text-ink-500">{meta.desc}</p>}
          </div>
          <div className="px-4 pb-3 border-b border-ink-700">
            <div className="relative">
              <SearchIcon
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500"
                strokeWidth={1.5}
              />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="이름 또는 ID"
                aria-label={`${typeName} 필터`}
                className="field pl-9"
              />
            </div>
            {list && (
              <div className="mt-2 font-mono text-2xs text-ink-500">
                {filteredItems.length.toLocaleString()} / {list.total.toLocaleString()}
                {list._synthetic ? " (데모 데이터)" : ""}
              </div>
            )}
          </div>
          <ul className="flex-1 overflow-y-auto py-1">
            {listError && (
              <li className="notice notice-bad m-3">{listError}</li>
            )}
            {!list && !listError && (
              <li className="text-xs text-ink-500 px-4 py-3">목록을 불러오는 중</li>
            )}
            {list && filteredItems.length === 0 && (
              <li className="text-xs text-ink-500 px-4 py-3">일치하는 객체가 없습니다</li>
            )}
            {filteredItems.map((it) => {
              const active = it.id === selectedId;
              return (
                <li key={it.id} className="px-2">
                  <button
                    onClick={() => { setDetailSlug(type); setSelectedId(it.id); }}
                    aria-current={active ? "true" : undefined}
                    className={[
                      "w-full h-12 px-2 rounded-md text-left flex flex-col justify-center transition-colors",
                      active
                        ? "bg-ink-800 shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]"
                        : "hover:bg-ink-800/60",
                    ].join(" ")}
                  >
                    <span className={`block w-full text-sm truncate ${active ? "text-ink-100 font-medium" : "text-ink-100"}`}>
                      {it.name}
                    </span>
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="font-mono text-2xs text-ink-500 truncate">{it.id}</span>
                      {(it.rank_score ?? 0) > 0 && (
                        <span className="font-mono text-2xs text-ink-500" title="연결 수 기준 순위 점수">{it.rank_score}</span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Graph canvas (1-hop neighborhood) */}
        <section className={`relative min-h-[560px] xl:min-h-0 p-4 flex flex-col gap-3 ${inspectorOpen ? "" : "xl:pr-20"}`}>
          <div className="h-8 flex items-center gap-3 min-w-0">
            {detail ? (
              <>
                <span className="flex items-center gap-2 text-xs text-ink-400 shrink-0">
                  <DomainGlyph domain={detailDomain} />
                  {detailTypeName}
                </span>
                <span className="text-sm font-medium text-ink-100 truncate">{detail.name}</span>
                <span className="part-tag shrink">{detail.id}</span>
              </>
            ) : (
              <span className="text-sm text-ink-500">객체를 선택하세요</span>
            )}
            <button
              type="button"
              onClick={() => setInspectorOpen((v) => !v)}
              aria-expanded={inspectorOpen}
              className="btn btn-secondary btn-sm ml-auto shrink-0"
            >
              {inspectorOpen ? <PanelRightClose strokeWidth={1.5} /> : <PanelRightOpen strokeWidth={1.5} />}
              {inspectorOpen ? "속성 접기" : "속성 펴기"}
            </button>
          </div>

          {detailLoading && (
            <div className="flex-1 flex items-center justify-center text-sm text-ink-400">
              그래프 로딩 중…
            </div>
          )}
          {detailError && !detailLoading && (
            <div className="notice notice-bad">{detailError}</div>
          )}
          {!detailLoading && detail && (
            <div className="flex-1 min-h-0">
              <CytoscapeView
                graph={detail.subgraph}
                anchorIds={[selectedId ?? ""]}
                onNodeTap={handleNodeTap}
                height="100%"
                detail={false}
                hint="노드를 누르면 그 객체를 중심으로 다시 표시합니다"
              />
            </div>
          )}
          {!detailLoading && !detail && !detailError && (
            <div className="flex-1 flex items-center justify-center text-sm text-ink-500">
              왼쪽 목록에서 객체를 선택하면 1-hop 관계 그래프를 표시합니다
            </div>
          )}
        </section>

        {/* Inspector pane */}
        {inspectorOpen && (
          <aside className="border-t xl:border-t-0 xl:border-l border-ink-700 bg-ink-900 flex flex-col min-h-0">
            {detail ? (
              <div className="flex-1 overflow-y-auto pb-20">
                <div className="p-4 border-b border-ink-700">
                  <div className="flex items-center gap-2 text-xs text-ink-400">
                    <DomainGlyph domain={detailDomain} />
                    {detailTypeName}
                  </div>
                  <h2 className="mt-1 text-base font-medium text-ink-100 leading-6 wrap-break-word">{detail.name}</h2>
                  <div className="mt-2"><span className="part-tag">{detail.id}</span></div>
                </div>

                {neighbors.length > 0 && (
                  <div className="p-4 border-b border-ink-700">
                    <div className="label mb-2">연결된 객체</div>
                    <ul>
                      {neighbors.map((n) => (
                        <li key={n.label} className="h-7 flex items-center gap-2 text-xs">
                          <DomainGlyph domain={n.domain} />
                          <span className="flex-1 truncate text-ink-100">{n.ko}</span>
                          <span className="font-mono text-2xs text-ink-400">{n.count.toLocaleString()}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="p-4">
                  <div className="label mb-2">속성</div>
                  <dl className="space-y-3">
                    {Object.entries(detail.properties).map(([k, v]) => (
                      <div key={k}>
                        <dt className="font-mono text-2xs text-ink-500">{k}</dt>
                        <dd className="text-xs leading-5 text-ink-100 wrap-break-word">{formatValue(v)}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-ink-500 px-6 text-center">
                선택한 객체의 속성과 연결된 객체 수를 표시합니다
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
