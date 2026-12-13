"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, Search as SearchIcon } from "lucide-react";

import { api } from "@/lib/api-client";
import { ScenarioHeader } from "@/components/ScenarioHeader";
import { useActivePersona } from "@/lib/persona-context";
import type { Persona } from "@/lib/types";

const CytoscapeView = dynamic(
  () => import("@/components/CytoscapeView").then((m) => m.CytoscapeView),
  { ssr: false },
);

interface SampleComponent { id: string; name: string; category: string; leadtime_days?: number; unit_price_usd?: number }

interface SubCandidate {
  id: string; name: string; category: string;
  supplier_id: string; supplier_name: string;
  unit_price_usd: number; price_delta_pct: number;
  leadtime_days: number; leadtime_delta_days: number;
  rohs_compliant: boolean;
  shared_standards: string[]; spec_tags: string[];
  stock_status: string; score: number;
}

interface SubResponse {
  original: { id: string; name: string; category: string; supplier_name: string;
              unit_price_usd: number; leadtime_days: number; rohs_compliant: boolean;
              standards: string[]; stock_status: string };
  candidates: SubCandidate[];
  subgraph: { nodes: Array<{ data: { id: string; label?: string; [k: string]: unknown } }>;
              edges: Array<{ data: { id: string; source: string; target: string; type?: string } }> };
  summary: { min_price_delta_pct: number; max_price_delta_pct: number; rohs_compliant_count: number; fastest_leadtime_days: number };
}

type Sample = { label: string; persona: Persona; cid: string };
const SAMPLES: Sample[] = [
  { label: "AMZN-CMP-IC-00001 EOL 대체",         persona: "engineer", cid: "AMZN-CMP-IC-00001" },
  { label: "AMZN-CMP-PCB-00030 동일사양",       persona: "buyer",    cid: "AMZN-CMP-PCB-00030" },
  { label: "AMZN-CMP-DIS-00022 단종 대체",       persona: "engineer", cid: "AMZN-CMP-DIS-00022" },
  { label: "AMZN-CMP-IC-00585 RoHS 위반 IC 대체", persona: "quality",  cid: "AMZN-CMP-IC-00585" },
];
const PERSONA_LABEL: Record<Persona, string> = { buyer:"Buyer 구매", engineer:"Engineer R&D", quality:"Quality 품질", scm:"SCM 공급망", plant:"Plant 생산" };

// Stock status is a state; anything not listed (주문생산, …) stays neutral.
const STOCK_BADGE: Record<string, string> = {
  "충분":     "badge badge-ok",
  "부족":     "badge badge-warn",
  "긴급재고": "badge badge-bad",
};
const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;

export default function SubstitutePage() {
  const { setActive } = useActivePersona();
  const [samples, setSamples] = useState<SampleComponent[] | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<SubResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sameSupplierOk, setSameSupplierOk] = useState(false);

  useEffect(() => {
    api.substituteSamples(15)
      .then((r) => setSamples((r as { items: SampleComponent[] }).items))
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setLoading(true); setError(null); setResult(null);
    (api.substitute(selected, sameSupplierOk, 8) as Promise<SubResponse>)
      .then((r) => { if (!cancelled) setResult(r); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [selected, sameSupplierOk]);

  const filteredSamples = (samples ?? []).filter((p) => {
    if (!filter.trim()) return true;
    const f = filter.trim().toLowerCase();
    return p.name.toLowerCase().includes(f) || p.id.toLowerCase().includes(f);
  });

  return (
    <div className="min-h-screen xl:h-screen flex flex-col">
      <ScenarioHeader scenario="F" title="대체 부품 추천"
        tech="Cypher CONFORMS_TO 표준 매치 → 동일 카테고리 + 인증 fanout → 가격/리드타임/RoHS 비교" />
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-rows-[minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_384px]">
        {/* Left: component picker */}
        <aside className="border-r border-ink-700 bg-ink-900 flex flex-col min-h-0">
          <div className="p-4 border-b border-ink-700">
            <h2 className="text-sm font-medium text-ink-100">원본 부품</h2>
            <p className="text-xs text-ink-400 mt-1 leading-relaxed">
              표준 fanout 기준 상위 15개. 선택하면 같은 카테고리 + 동일 표준 대안을 점수 순으로 추천합니다.
            </p>
          </div>
          {!selected && (
            <div className="p-4 border-b border-ink-700">
              <div className="label mb-2">추천</div>
              <div className="space-y-2">
                {SAMPLES.map((s, i) => (
                  <button key={i} onClick={() => { setActive(s.persona); setSelected(s.cid); }}
                    className="chip text-xs">
                    <span className="flex-1 min-w-0">{s.label}</span>
                    <span className="tag">{PERSONA_LABEL[s.persona]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="px-3 py-2 border-b border-ink-700 relative">
            <SearchIcon strokeWidth={1.5} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500" />
            <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="부품 필터"
              className="field pl-8" />
          </div>
          <div className="px-4 py-2 border-b border-ink-700 flex items-center gap-2 text-xs">
            <input type="checkbox" id="same-supplier" checked={sameSupplierOk}
              onChange={(e) => setSameSupplierOk(e.target.checked)} className="accent-ink-100" />
            <label htmlFor="same-supplier" className="text-ink-400">같은 협력사 허용</label>
          </div>
          <ul className="flex-1 overflow-y-auto">
            {!samples && <li className="text-xs text-ink-500 p-4">부품 목록을 불러오는 중</li>}
            {filteredSamples.map((p) => {
              const active = p.id === selected;
              return (
                <li key={p.id}>
                  <button onClick={() => setSelected(p.id)}
                    className={["w-full text-left px-4 py-3 border-b border-ink-700 border-l-2 transition-colors",
                      active ? "bg-ink-800 border-l-accent-400" : "border-l-transparent hover:bg-ink-800"].join(" ")}>
                    <div className="text-sm font-medium text-ink-100 truncate">{p.name}</div>
                    <div className="flex items-center gap-2 mt-1 min-w-0 text-2xs text-ink-500 font-mono">
                      <span className="part-tag">{p.id}</span>
                      <span>{p.category}</span>
                      {p.unit_price_usd != null && <span>${p.unit_price_usd.toFixed(2)}</span>}
                      {p.leadtime_days != null && <span>{p.leadtime_days}일</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Centre: original, summary, candidates */}
        <section className="flex flex-col min-h-0 overflow-y-auto px-6 py-6">
          <p className="text-sm text-ink-400 mb-4">같은 카테고리에서 표준이 같고 가격과 리드타임이 가까울수록 점수가 높습니다</p>
          {error && <div className="notice notice-bad mb-4">{error}</div>}
          {loading && (
            <div className="flex items-center gap-2 text-sm text-ink-400">
              <Loader2 strokeWidth={1.5} className="w-4 h-4 animate-spin" />
              분석 중
            </div>
          )}
          {result && (
            <div className="space-y-6">
              <article className="card p-5">
                <div className="label mb-1">Original</div>
                <h2 className="text-lg font-medium text-ink-100">{result.original.name}</h2>
                <div className="mt-2">
                  <span className="part-tag">{result.original.id}</span>
                </div>
                <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-3 text-xs">
                  <Field label="카테고리">{result.original.category}</Field>
                  <Field label="협력사">{result.original.supplier_name}</Field>
                  <Field label="단가"><span className="font-mono">${result.original.unit_price_usd.toFixed(2)}</span></Field>
                  <Field label="리드타임"><span className="font-mono">{result.original.leadtime_days}일</span></Field>
                  <Field label="RoHS">
                    <span className={result.original.rohs_compliant ? "badge badge-ok" : "badge badge-bad"}>
                      {result.original.rohs_compliant ? "통과" : "위반"}
                    </span>
                  </Field>
                  <Field label="재고">
                    <span className={STOCK_BADGE[result.original.stock_status] ?? "badge"}>{result.original.stock_status}</span>
                  </Field>
                </dl>
                {result.original.standards.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-1">
                    {result.original.standards.map((s) => (
                      <span key={s} className="part-tag">{s}</span>
                    ))}
                  </div>
                )}
              </article>

              {result.summary && (
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-2">
                  <Stat label="단가 편차 (min)" value={`${signed(result.summary.min_price_delta_pct)}%`} note="원본 대비" />
                  <Stat label="단가 편차 (max)" value={`${signed(result.summary.max_price_delta_pct)}%`} note="원본 대비" />
                  <Stat label="RoHS 통과" value={`${result.summary.rohs_compliant_count}/${result.candidates.length}`} note="후보 중" />
                  <Stat label="최단 리드타임" value={`${result.summary.fastest_leadtime_days}일`} note={`원본 ${result.original.leadtime_days}일`} />
                </div>
              )}

              <article>
                <h3 className="text-sm font-medium text-ink-100 mb-2">
                  대체 부품 후보 <span className="font-mono font-normal text-ink-500">{result.candidates.length}</span>
                </h3>
                <ul className="space-y-2">
                  {result.candidates.map((c) => (
                    <li key={c.id} className="card p-4">
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="min-w-0 truncate text-sm font-medium text-ink-100">{c.name}</div>
                        <span className="shrink-0 font-mono text-2xs text-ink-500">score {c.score}</span>
                      </div>
                      <div className="mt-2">
                        <span className="part-tag">{c.id}</span>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-400">
                        <span>{c.supplier_name}</span>
                        <span className="font-mono">
                          ${c.unit_price_usd.toFixed(2)}
                          <span className="ml-1 text-ink-500">{signed(c.price_delta_pct)}%</span>
                        </span>
                        <span className="font-mono">
                          {c.leadtime_days}일
                          {c.leadtime_delta_days !== 0 && (
                            <span className="ml-1 text-ink-500">({signed(c.leadtime_delta_days)})</span>
                          )}
                        </span>
                        <span className={c.rohs_compliant ? "badge badge-ok" : "badge badge-bad"}>
                          RoHS {c.rohs_compliant ? "통과" : "위반"}
                        </span>
                        <span className={STOCK_BADGE[c.stock_status] ?? "badge"}>재고 {c.stock_status}</span>
                      </div>
                      {c.shared_standards.length > 0 && (
                        <div className="mt-3 flex flex-wrap items-center gap-1">
                          <span className="mr-1 text-2xs text-ink-500">공통 표준</span>
                          {c.shared_standards.map((s) => (
                            <span key={s} className="part-tag">{s}</span>
                          ))}
                        </div>
                      )}
                      {c.spec_tags && c.spec_tags.length > 0 && (
                        <div className="mt-2 text-2xs text-ink-500">
                          사양 <span className="ml-1 font-mono text-ink-400">{c.spec_tags.join(" · ")}</span>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </article>
            </div>
          )}
          {!result && !loading && !error && (
            <div className="flex-1 flex items-center justify-center text-sm text-ink-500 text-center">
              좌측에서 원본 부품을 선택하세요
            </div>
          )}
        </section>

        {/* Right: graph */}
        {/* The bottom padding keeps the graph clear of the chat launcher. */}
        <aside className="border-l border-ink-700 bg-ink-900 p-3 pb-20 flex flex-col min-h-120 xl:min-h-0">
          {result ? (
            <div className="flex-1 min-h-0">
              <CytoscapeView graph={result.subgraph} anchorIds={[result.original.id]} height="100%" />
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center px-6 text-center text-sm text-ink-500">
              원본 부품을 선택하면 원본, 표준, 대체 후보의 관계 그래프가 표시됩니다
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-2xs text-ink-500">{label}</dt>
      <dd className="mt-1 text-ink-100">{children}</dd>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-ink-500">{label}</div>
      <div className="mt-1 font-mono text-base font-medium text-ink-100">{value}</div>
      {note && <div className="mt-1 text-2xs text-ink-500">{note}</div>}
    </div>
  );
}
