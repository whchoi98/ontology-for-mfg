"use client";

// What GET /api/ontology/schema returns, as the schema page shows it:
//   FieldList      the properties of one class (side panel of the graph tab)
//   ClassTables    every class with its property table
//   RelationTable  every relationship type with the classes it joins
// Class names, domains and node counts still come from lib/ontology-meta.ts;
// only the properties and the relationship details are the API's, so nothing
// about a field is typed into the web.

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Search as SearchIcon } from "lucide-react";
import { DomainGlyph } from "@/components/DomainGlyph";
import { KpiStrip } from "@/components/KpiStrip";
import type {
  EdgeKind, FieldStorage, OntologySchema, SchemaClass, SchemaField, SchemaFieldRef, SchemaRelationRule,
} from "@/lib/api-client";
import { DOMAINS, UNKNOWN_DOMAIN, classMeta, classesIn, domainOf, type Domain } from "@/lib/ontology-meta";

const TH = "h-9 px-4 text-left text-xs text-ink-500 font-normal whitespace-nowrap";

/** How the loader keeps a field (`data/load_graph.py`). */
const STORAGE: Record<FieldStorage, string> = {
  node: "노드 속성",
  node_joined: "노드 속성(쉼표로 연결)과 관계",
  edge: "관계로만 저장",
};

/** What the field holds that the relationship is made from. */
const KIND: Record<EdgeKind, string> = {
  fk: "ID 하나",
  fk_list: "ID 목록",
  objects: "객체 목록",
  join: "같은 값",
};

const count = (n: number) => n.toLocaleString("ko-KR");

function ClassName({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <DomainGlyph domain={domainOf(label)} />
      {classMeta(label)?.ko ?? label}
    </span>
  );
}

/** The relationship a field becomes, read aloud: the arrow alone says nothing
 *  to a screen reader. */
function refTitle(ref: SchemaFieldRef): string {
  const other = classMeta(ref.target)?.ko ?? ref.target;
  return ref.outgoing ? `${ref.rel} 관계, 도착 클래스 ${other}` : `${ref.rel} 관계, 출발 클래스 ${other}`;
}

/** `REL → 클래스` for a relationship that leaves this class, `REL ← 클래스` for one
 *  that enters it. A button: the caller decides where the other class is shown. */
function RefButton({ fieldRef, onPick }: { fieldRef: SchemaFieldRef; onPick: (label: string) => void }) {
  const Arrow = fieldRef.outgoing ? ArrowRight : ArrowLeft;
  return (
    <button
      type="button"
      onClick={() => onPick(fieldRef.target)}
      aria-label={refTitle(fieldRef)}
      title={refTitle(fieldRef)}
      className="flex h-6 max-w-full items-center gap-2 text-xs text-ink-400 transition-colors hover:text-ink-100"
    >
      <span className="truncate font-mono text-2xs">{fieldRef.rel}</span>
      <Arrow className="h-3 w-3 shrink-0 text-ink-500" strokeWidth={1.5} aria-hidden />
      <ClassName label={fieldRef.target} />
    </button>
  );
}

function Marks({ field }: { field: SchemaField }) {
  return (
    <>
      {field.identifier && <span className="shrink-0 text-2xs text-ink-400">식별자</span>}
      {field.required && <span className="shrink-0 text-2xs text-ink-400">필수</span>}
    </>
  );
}

/** The application id sits in `id` on every node; a class that names it
 *  otherwise (`cas_id`, `sensor_id`) carries both. */
function idNote(c: SchemaClass): string | null {
  return c.id_field === "id" ? null : `${c.id_field} 값을 노드의 id 속성에도 저장합니다`;
}

// ── The properties of one class (graph tab, side panel) ──────────────────

export function FieldList({ cls, onPick }: { cls: SchemaClass; onPick: (label: string) => void }) {
  const note = idNote(cls);
  return (
    <>
      <ul className="divide-y divide-ink-700/60">
        {cls.fields.map((f) => (
          <li key={f.name} className="py-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="min-w-0 truncate font-mono text-ink-100">{f.name}</span>
              <Marks field={f} />
              <span className="ml-auto shrink-0 font-mono text-2xs text-ink-500">{f.type}</span>
            </div>
            {f.values.length > 0 && (
              <p className="mt-1 truncate text-2xs text-ink-500" title={f.values.join(", ")}>
                허용 값 <span className="font-mono">{f.values.join(", ")}</span>
              </p>
            )}
            {f.storage !== "node" && <p className="mt-1 text-2xs text-ink-500">{STORAGE[f.storage]}</p>}
            {f.refs.map((r) => (
              <RefButton key={`${r.rel}-${r.target}`} fieldRef={r} onPick={onPick} />
            ))}
          </li>
        ))}
      </ul>
      {note && <p className="mt-2 text-2xs leading-4 text-ink-500">{note}</p>}
    </>
  );
}

// ── Shared: a filter box ─────────────────────────────────────────────────

function FilterBox({ value, onChange, placeholder, label }: {
  value: string; onChange: (v: string) => void; placeholder: string; label: string;
}) {
  return (
    <div className="relative w-full max-w-xs">
      <SearchIcon
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500"
        strokeWidth={1.5}
        aria-hidden
      />
      <input
        className="field pl-9"
        placeholder={placeholder}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

const has = (needle: string, ...texts: (string | undefined)[]) =>
  texts.some((t) => t?.toLowerCase().includes(needle));

// ── Every class with its properties ──────────────────────────────────────

function ClassCard({ cls, onPick }: { cls: SchemaClass; onPick: (label: string) => void }) {
  const meta = classMeta(cls.label);
  const note = idNote(cls);
  return (
    <section
      id={`class-${cls.label}`}
      aria-labelledby={`class-${cls.label}-name`}
      className="card overflow-hidden scroll-mt-20"
    >
      <header className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 border-b border-ink-700 px-4 py-2">
        <DomainGlyph domain={domainOf(cls.label)} />
        <h3 id={`class-${cls.label}-name`} className="text-sm font-medium text-ink-100">{cls.ko || cls.label}</h3>
        <span className="tag">{cls.label}</span>
        {cls.entry && <span className="text-2xs text-ink-400" title="탐색을 시작하는 클래스. 이름으로 검색 색인에 들어갑니다">진입 클래스</span>}
        {cls.reference && <span className="text-2xs text-ink-400" title="생성 데이터가 아닌 공개 표준, 규제 데이터">기준 데이터</span>}
        <span className="ml-auto font-mono text-2xs text-ink-500">
          속성 {cls.fields.length}개{meta ? `, 노드 ${count(meta.count)}개` : ""}
        </span>
        <Link href={`/objects/${cls.label}`} className="text-xs text-ink-400 transition-colors hover:text-ink-100">
          객체 탐색
        </Link>
      </header>
      {/* Fixed widths: the columns line up from one card to the next. Below the
          minimum the card scrolls sideways instead of cutting a name. */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] table-fixed text-sm">
          <colgroup>
            <col className="w-[26%]" />
            <col className="w-[22%]" />
            <col className="w-[22%]" />
            <col className="w-[30%]" />
          </colgroup>
          <thead>
            <tr className="border-b border-ink-700">
              <th className={TH}>속성</th>
              <th className={TH}>타입</th>
              <th className={TH}>저장</th>
              <th className={TH}>관계</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-700/60">
            {cls.fields.map((f) => (
              <tr key={f.name} className="align-top">
                <td className="px-4 py-2">
                  <span className="flex min-h-6 items-center gap-2 whitespace-nowrap">
                    <span className="font-mono text-xs text-ink-100">{f.name}</span>
                    <Marks field={f} />
                  </span>
                </td>
                <td className="px-4 py-2">
                  <span className="flex min-h-6 items-center font-mono text-xs text-ink-400">{f.type}</span>
                  {f.values.length > 0 && (
                    <p className="text-2xs leading-4 text-ink-500">
                      허용 값 <span className="font-mono">{f.values.join(", ")}</span>
                    </p>
                  )}
                  {f.default != null && (
                    <p className="text-2xs leading-4 text-ink-500">
                      기본값 <span className="font-mono">{f.default}</span>
                    </p>
                  )}
                </td>
                <td className="px-4 py-2">
                  <span className="flex min-h-6 items-center text-xs text-ink-400">{STORAGE[f.storage]}</span>
                </td>
                <td className="px-4 py-2">
                  {f.refs.length > 0
                    ? f.refs.map((r) => <RefButton key={`${r.rel}-${r.target}`} fieldRef={r} onPick={onPick} />)
                    : <span className="flex min-h-6 items-center text-xs text-ink-500">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {note && <p className="border-t border-ink-700 px-4 py-2 text-2xs text-ink-500">{note}</p>}
    </section>
  );
}

export function ClassTables({ schema }: { schema: OntologySchema }) {
  const [filter, setFilter] = useState("");
  const f = filter.trim().toLowerCase();
  const byLabel = new Map(schema.classes.map((c) => [c.label, c]));

  const matches = (c: SchemaClass) =>
    !f || has(f, c.label, c.ko, classMeta(c.label)?.desc) || c.fields.some((fd) => has(f, fd.name));

  // The domains of the web, then anything the API names that the web does not
  // know (the contract test keeps that list empty).
  const groups: { domain: Domain; items: SchemaClass[] }[] = DOMAINS.map((d) => ({
    domain: d,
    items: classesIn(d.id).flatMap((m) => byLabel.get(m.label) ?? []),
  }));
  groups.push({ domain: UNKNOWN_DOMAIN, items: schema.classes.filter((c) => !classMeta(c.label)) });
  const shown = groups
    .map((g) => ({ ...g, items: g.items.filter(matches) }))
    .filter((g) => g.items.length > 0);

  // A relationship names another class: clear the filter so its card exists, then go to it.
  const goTo = (label: string) => {
    setFilter("");
    requestAnimationFrame(() => {
      document.getElementById(`class-${label}`)?.scrollIntoView?.({ block: "start", behavior: "smooth" });
    });
  };

  return (
    <>
      <KpiStrip
        kpis={[
          { label: "클래스", value: `${count(schema.class_count)}개` },
          { label: "속성", value: `${count(schema.property_count)}개` },
          { label: "진입 클래스", value: `${count(schema.classes.filter((c) => c.entry).length)}개` },
          { label: "기준 데이터 클래스", value: `${count(schema.classes.filter((c) => c.reference).length)}개` },
        ]}
      />
      <div className="mt-6 flex flex-wrap items-start gap-4">
        <p className="min-w-0 max-w-3xl flex-1 text-sm leading-6 text-ink-400">
          클래스마다 속성의 타입과 필수 여부, 그래프에 저장하는 방식, 그 속성에서 만드는 관계를 표시합니다.
          목록형 속성은 관계로 저장하고, API가 노드에서 직접 읽는 목록만 쉼표로 이어 노드에도 저장합니다.
        </p>
        <FilterBox value={filter} onChange={setFilter} placeholder="클래스 또는 속성 이름" label="클래스와 속성 필터" />
      </div>

      {shown.length === 0 && <p className="mt-4 text-sm text-ink-500">일치하는 클래스가 없습니다</p>}

      {shown.map(({ domain, items }) => (
        <section key={domain.ko} className="mt-4">
          <h2 className="flex h-8 items-center gap-2 text-xs font-normal text-ink-400">
            <DomainGlyph domain={domain} />
            {domain.ko}
            <span className="font-mono text-2xs text-ink-500">{items.length}</span>
          </h2>
          <div className="space-y-4">
            {items.map((c) => <ClassCard key={c.label} cls={c} onPick={goTo} />)}
          </div>
        </section>
      ))}
    </>
  );
}

// ── Every relationship type ──────────────────────────────────────────────

/** `Class.field` the relationship is read from; a join names both sides. */
function ruleSource(rule: SchemaRelationRule): string {
  if (rule.kind !== "join") return `${rule.record}.${rule.field}`;
  const other = rule.record === rule.source ? rule.target : rule.source;
  return `${rule.record}.${rule.field} = ${other}.${rule.join_field}`;
}

const LINE = "flex h-6 items-center gap-2 whitespace-nowrap";
const RTH = "h-9 px-3 text-left text-xs text-ink-500 font-normal whitespace-nowrap";

export function RelationTable({ schema }: { schema: OntologySchema }) {
  const [filter, setFilter] = useState("");
  const f = filter.trim().toLowerCase();
  const names = (labels: string[]) => labels.flatMap((l) => [l, classMeta(l)?.ko]);
  const rows = schema.relations.filter(
    (r) => !f || has(f, r.rel, r.ttl, ...names(r.sources), ...names(r.targets)),
  );

  return (
    <>
      <KpiStrip
        kpis={[
          { label: "관계 유형", value: `${count(schema.relation_type_count)}개` },
          { label: "클래스 간 관계", value: `${count(schema.relation_count)}개` },
          { label: "속성이 있는 관계 유형", value: `${count(schema.relations.filter((r) => r.props.length > 0).length)}개` },
        ]}
      />
      <div className="mt-6 flex flex-wrap items-start gap-4">
        <p className="min-w-0 max-w-3xl flex-1 text-sm leading-6 text-ink-400">
          관계 유형마다 연결하는 클래스, 관계를 만드는 근거 필드, 관계에 저장하는 속성, schema.ttl의 속성 이름을 표시합니다.
          관계의 방향은 출발 클래스에서 도착 클래스입니다.
        </p>
        <FilterBox value={filter} onChange={setFilter} placeholder="관계 유형 또는 클래스 이름" label="관계 필터" />
      </div>

      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-ink-500">일치하는 관계가 없습니다</p>
      ) : (
        <div className="card mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-700">
                <th className={RTH}>관계 유형</th>
                <th className={RTH}>출발 클래스</th>
                <th className={RTH}>도착 클래스</th>
                <th className={RTH}>근거 필드</th>
                <th className={RTH}>관계 속성</th>
                <th className={RTH}>TTL 속성</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700/60">
              {rows.map((r) => (
                <tr key={r.rel} className="align-top">
                  <td className="px-3 py-2">
                    <span className={`${LINE} font-mono text-xs text-ink-100`}>{r.rel}</span>
                  </td>
                  <td className="px-3 py-2 text-xs text-ink-400">
                    {r.rules.map((x, i) => <span key={i} className={LINE}><ClassName label={x.source} /></span>)}
                  </td>
                  <td className="px-3 py-2 text-xs text-ink-400">
                    {r.rules.map((x, i) => <span key={i} className={LINE}><ClassName label={x.target} /></span>)}
                  </td>
                  <td className="px-3 py-2">
                    {r.rules.map((x, i) => (
                      <span key={i} className={LINE}>
                        <span className="font-mono text-2xs text-ink-400">{ruleSource(x)}</span>
                        <span className="text-2xs text-ink-500">{KIND[x.kind]}</span>
                      </span>
                    ))}
                  </td>
                  <td className="px-3 py-2">
                    <span className="flex min-h-6 items-center font-mono text-2xs leading-4 text-ink-400">
                      {r.props.length > 0 ? r.props.join(", ") : <span className="text-ink-500">—</span>}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`${LINE} font-mono text-2xs text-ink-400`}>mfg:{r.ttl}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 font-mono text-2xs text-ink-500">mfg: = {schema.namespace}</p>
    </>
  );
}
