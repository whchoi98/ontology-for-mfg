"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, Search as SearchIcon } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { DomainGlyph } from "@/components/DomainGlyph";
import { SchemaGraph } from "@/components/SchemaGraph";
import {
  CLASSES, DOMAINS, RELATIONS, RELATION_TYPES, TOTAL_EDGES, TOTAL_NODES,
  classMeta, classesIn, domainOf, relationsOf,
} from "@/lib/ontology-meta";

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

export default function SchemaPage() {
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);

  // A pick from the list below brings the panel (and the graph) back into view.
  const pickFromList = (label: string) => {
    setSelected(label);
    panelRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const f = filter.trim().toLowerCase();
  const matches = (label: string, ko: string, desc: string) =>
    !f || label.toLowerCase().includes(f) || ko.toLowerCase().includes(f) || desc.toLowerCase().includes(f);
  const visible = CLASSES.filter((c) => matches(c.label, c.ko, c.desc));

  const meta = selected ? classMeta(selected) : undefined;
  const relations = selected ? relationsOf(selected) : null;

  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader
        title="온톨로지 스키마"
        meta={`클래스 ${CLASSES.length}개, 관계 유형 ${RELATION_TYPES}개, 클래스 간 관계 ${RELATIONS.length}개 (ontology/registry.py)`}
      />

      <div className="flex-1 mx-auto w-full max-w-7xl px-6 pt-6 pb-20">
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
          <SchemaGraph selected={selected} onSelect={setSelected} height={600} />

          {/* The class in view: what it is, how many nodes, what it connects to. */}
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
                        <RelationRow key={`${type}-${target}`} type={type} other={target} onPick={setSelected} />
                      ))}
                    </ul>
                  </div>
                )}
                {relations.in.length > 0 && (
                  <div className="mt-4">
                    <div className="label mb-1">들어오는 관계</div>
                    <ul>
                      {relations.in.map(([source, type]) => (
                        <RelationRow key={`${source}-${type}`} type={type} other={source} onPick={setSelected} />
                      ))}
                    </ul>
                  </div>
                )}

                <Link href={`/objects/${meta.label}`} className="btn btn-secondary btn-sm mt-4 w-full">
                  {meta.ko} 객체 탐색
                  <ArrowRight strokeWidth={1.5} />
                </Link>
              </>
            ) : (
              <>
                <h2 className="text-sm font-medium text-ink-100">클래스를 선택하세요</h2>
                <p className="mt-2 text-xs leading-5 text-ink-400">
                  그래프나 아래 목록에서 클래스를 누르면 설명과 관계를 표시합니다.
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
      </div>
    </div>
  );
}
