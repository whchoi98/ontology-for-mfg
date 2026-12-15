"use client";

// The ontology schema, three views of one declaration:
//   그래프          the classes and their relationships as a graph, the class
//                   in view (description, relationships, properties) and the
//                   class register by domain
//   클래스와 속성   every class with its property table
//   관계            every relationship type with the classes it joins
//
// Names, descriptions, domains, node counts and the class relationships come
// from lib/ontology-meta.ts, so the graph tab renders without the API.
// Properties and the relationship details are GET /api/ontology/schema
// (ontology/registry.py joined with data/schemas.py), fetched once for all tabs.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Search as SearchIcon } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { DomainGlyph } from "@/components/DomainGlyph";
import { SchemaGraph } from "@/components/SchemaGraph";
import { ClassTables, FieldList, RelationTable } from "@/components/SchemaViews";
import { ontologySchema, type OntologySchema } from "@/lib/api-client";
import {
  CLASSES, DOMAINS, RELATIONS, RELATION_TYPES, TOTAL_EDGES, TOTAL_NODES,
  classMeta, classesIn, domainOf, relationsOf,
} from "@/lib/ontology-meta";
import { useLatestRequest } from "@/lib/use-latest-request";

// ── The one request behind the three tabs ────────────────────────────────

interface Load {
  state: "loading" | "ready" | "failed";
  data: OntologySchema | null;
  error: string | null;
}

function useSchema(): Load & { reload: () => void } {
  const [load, setLoad] = useState<Load>({ state: "loading", data: null, error: null });
  const begin = useLatestRequest();

  const request = useCallback(() => {
    const isLatest = begin();
    ontologySchema()
      .then((data) => { if (isLatest()) setLoad({ state: "ready", data, error: null }); })
      .catch((e) => {
        if (isLatest()) setLoad({ state: "failed", data: null, error: e instanceof Error ? e.message : String(e) });
      });
  }, [begin]);

  // The first request needs no state change: the page starts out loading.
  useEffect(() => { request(); }, [request]);

  const reload = useCallback(() => {
    setLoad({ state: "loading", data: null, error: null });
    request();
  }, [request]);

  return { ...load, reload };
}

function Loading({ what }: { what: string }) {
  return (
    <p className="flex items-center gap-2 text-xs text-ink-400" role="status">
      <span className="live-dot" aria-hidden />
      {what} 불러오는 중
    </p>
  );
}

function Failed({ what, error, onRetry }: { what: string; error: string | null; onRetry: () => void }) {
  return (
    <div role="alert" className="notice notice-bad flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1">
        {what} 불러오지 못했습니다{error ? ` (${error})` : ""}
      </span>
      <button type="button" onClick={onRetry} className="btn btn-secondary btn-sm shrink-0">다시 시도</button>
    </div>
  );
}

// ── 그래프 ───────────────────────────────────────────────────────────────

/** One relationship of the class in view: `TYPE` and the class at the other end. */
function RelationRow({ type, other, onPick }: { type: string; other: string; onPick: (label: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onPick(other)}
        className="-mx-2 w-[calc(100%+1rem)] h-8 px-2 rounded-md flex items-center gap-2 text-left hover:bg-ink-800 transition-colors"
      >
        <span className="font-mono text-2xs text-ink-400 truncate">{type}</span>
        <span className="ml-auto flex items-center gap-2 text-xs text-ink-100 shrink-0">
          <DomainGlyph domain={domainOf(other)} />
          {classMeta(other)?.ko ?? other}
        </span>
      </button>
    </li>
  );
}

function GraphTab({ schema, selected, onSelect }: {
  schema: Load & { reload: () => void };
  selected: string | null;
  onSelect: (label: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const panelRef = useRef<HTMLElement>(null);

  // A pick from the list below brings the panel (and the graph) back into view.
  const pickFromList = (label: string) => {
    onSelect(label);
    panelRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  };

  const f = filter.trim().toLowerCase();
  const matches = (label: string, ko: string, desc: string) =>
    !f || label.toLowerCase().includes(f) || ko.toLowerCase().includes(f) || desc.toLowerCase().includes(f);
  const visible = CLASSES.filter((c) => matches(c.label, c.ko, c.desc));

  const meta = selected ? classMeta(selected) : undefined;
  const relations = selected ? relationsOf(selected) : null;
  const cls = meta ? schema.data?.classes.find((c) => c.label === meta.label) : undefined;

  return (
    <>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <SchemaGraph selected={selected} onSelect={onSelect} height={600} />

        {/* The class in view: what it is, how many nodes, what it connects to, what it holds. */}
        <aside ref={panelRef} className="card p-4 xl:h-[600px] overflow-y-auto scroll-mt-20" aria-live="polite">
          {meta && relations ? (
            <>
              <div className="flex items-center gap-2 text-xs text-ink-400">
                <DomainGlyph domain={domainOf(meta.label)} />
                {domainOf(meta.label).ko}
              </div>
              <h2 className="mt-1 text-base font-medium text-ink-100">{meta.ko}</h2>
              <div className="mt-2 flex items-center gap-2">
                <span className="tag">{meta.label}</span>
                <span className="font-mono text-2xs text-ink-500">노드 {meta.count.toLocaleString()}개</span>
              </div>
              <p className="mt-3 text-xs leading-5 text-ink-400">{meta.desc}</p>

              {relations.out.length > 0 && (
                <div className="mt-4">
                  <div className="label mb-1">나가는 관계</div>
                  <ul>
                    {relations.out.map(([, type, target]) => (
                      <RelationRow key={`${type}-${target}`} type={type} other={target} onPick={onSelect} />
                    ))}
                  </ul>
                </div>
              )}
              {relations.in.length > 0 && (
                <div className="mt-4">
                  <div className="label mb-1">들어오는 관계</div>
                  <ul>
                    {relations.in.map(([source, type]) => (
                      <RelationRow key={`${source}-${type}`} type={type} other={source} onPick={onSelect} />
                    ))}
                  </ul>
                </div>
              )}

              <div className="mt-4">
                <div className="label mb-1">속성{cls ? ` ${cls.fields.length}개` : ""}</div>
                {cls && <FieldList cls={cls} onPick={onSelect} />}
                {!cls && schema.state === "loading" && <Loading what="속성을" />}
                {!cls && schema.state === "ready" && (
                  <p className="text-xs text-ink-500">API 스키마에 이 클래스의 속성이 없습니다</p>
                )}
                {schema.state === "failed" && <Failed what="속성을" error={schema.error} onRetry={schema.reload} />}
              </div>

              <Link href={`/objects/${meta.label}`} className="btn btn-secondary btn-sm mt-4 w-full">
                {meta.ko} 객체 탐색
                <ArrowRight strokeWidth={1.5} />
              </Link>
            </>
          ) : (
            <>
              <h2 className="text-sm font-medium text-ink-100">클래스를 선택하세요</h2>
              <p className="mt-2 text-xs leading-5 text-ink-400">
                그래프나 아래 목록에서 클래스를 누르면 설명, 관계, 속성을 표시합니다.
                색과 모양은 도메인을 나타내고, 화살표는 관계의 방향입니다.
              </p>
              <dl className="mt-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <dt className="text-ink-400">노드</dt>
                  <dd className="font-mono text-ink-100">{TOTAL_NODES.toLocaleString()}</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-ink-400">관계</dt>
                  <dd className="font-mono text-ink-100">{TOTAL_EDGES.toLocaleString()}</dd>
                </div>
              </dl>
              <p className="mt-4 text-xs leading-5 text-ink-500">
                수치는 합성 데이터셋 기준입니다
              </p>
            </>
          )}
        </aside>
      </div>

      <div className="mt-8 flex items-center gap-4">
        <h2 className="label">클래스 목록</h2>
        <div className="relative ml-auto w-full max-w-xs">
          <SearchIcon
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500"
            strokeWidth={1.5}
          />
          <input
            className="field pl-9"
            placeholder="클래스 이름 또는 설명"
            aria-label="클래스 필터"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>

      {visible.length === 0 && (
        <p className="mt-4 text-sm text-ink-500">일치하는 클래스가 없습니다</p>
      )}

      {DOMAINS.map((d) => {
        const items = classesIn(d.id).filter((c) => visible.includes(c));
        if (items.length === 0) return null;
        return (
          <section key={d.id} className="mt-4">
            <div className="h-8 flex items-center gap-2 text-xs text-ink-400">
              <DomainGlyph domain={d} />
              {d.ko}
            </div>
            <ul className="card overflow-hidden divide-y divide-ink-700">
              {items.map((c) => {
                const on = selected === c.label;
                return (
                  <li key={c.label}>
                    <button
                      type="button"
                      onClick={() => pickFromList(c.label)}
                      aria-pressed={on}
                      className={[
                        "w-full h-10 px-4 flex items-center gap-4 text-left transition-colors",
                        on ? "bg-ink-800" : "hover:bg-ink-800/60",
                      ].join(" ")}
                    >
                      <span className="w-28 shrink-0 text-sm text-ink-100 truncate">{c.ko}</span>
                      <span className="w-36 shrink-0 font-mono text-2xs text-ink-400 truncate">{c.label}</span>
                      <span className="min-w-0 flex-1 text-xs text-ink-400 truncate">{c.desc}</span>
                      <span className="w-16 shrink-0 text-right font-mono text-2xs text-ink-400">
                        {c.count.toLocaleString()}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────

type Tab = "graph" | "classes" | "relations";

const TABS: { id: Tab; label: string }[] = [
  { id: "graph", label: "그래프" },
  { id: "classes", label: "클래스와 속성" },
  { id: "relations", label: "관계" },
];

export default function SchemaPage() {
  const [tab, setTab] = useState<Tab>("graph");
  const [selected, setSelected] = useState<string | null>(null);
  const schema = useSchema();

  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader
        title="온톨로지 스키마"
        meta={`클래스 ${CLASSES.length}개, 관계 유형 ${RELATION_TYPES}개, 클래스 간 관계 ${RELATIONS.length}개 (ontology/registry.py, data/schemas.py)`}
      />

      <div className="flex-1 mx-auto w-full max-w-7xl px-6 pt-6 pb-20">
        <div role="tablist" aria-label="온톨로지 스키마 보기" className="flex gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`schema-tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`schema-panel-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`btn btn-sm ${tab === t.id ? "btn-secondary" : "btn-ghost"}`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`schema-panel-${tab}`} aria-labelledby={`schema-tab-${tab}`} className="mt-6">
          {tab === "graph" && <GraphTab schema={schema} selected={selected} onSelect={setSelected} />}
          {tab !== "graph" && schema.state === "failed" && (
            <Failed what="스키마를" error={schema.error} onRetry={schema.reload} />
          )}
          {tab !== "graph" && !schema.data && schema.state === "loading" && <Loading what="스키마를" />}
          {tab === "classes" && schema.data && <ClassTables schema={schema.data} />}
          {tab === "relations" && schema.data && <RelationTable schema={schema.data} />}
        </div>
      </div>
    </div>
  );
}
