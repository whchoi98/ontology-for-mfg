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

// Real SUPPLIED_BY rows only carry price / lead time / OTD / MOQ (each may be
// null); stock, defect ppm and price delta exist only on synthetic offers.
type Num = number | null | undefined;
interface Offer {
  supplier_id: string; supplier_name: string; region?: string | null;
  leadtime_days?: Num; otd?: Num;
  unit_price_usd?: Num; price_delta_pct?: Num;
  moq?: Num; stock_units?: Num; stock_status?: string | null;
  defect_ppm?: Num; tier?: Num;
  composite_score?: Num;
}

interface PriceResponse {
  original: { id: string; name: string; category: string;
              current_supplier: string | null; current_unit_price_usd: number | null;
              monthly_demand_units: number };
  offers: Offer[];
  subgraph: { nodes: Array<{ data: { id: string; label?: string; [k: string]: unknown } }>;
              edges: Array<{ data: { id: string; source: string; target: string; type?: string } }> };
  summary: { supplier_count: number; min_leadtime_days: number; max_leadtime_days: number;
              min_unit_price_usd: number; max_unit_price_usd: number; avg_otd: number;
              // false → the min/max/avg above are 0 placeholders, not data
              price_available?: boolean; leadtime_available?: boolean;
              best_supplier_id: string | null; best_supplier_name: string | null };
  _summary?: string;
}

type Sample = { label: string; persona: Persona; cid: string };
const SAMPLES: Sample[] = [
  { label: "AMZN-CMP-IC-00001 3개 협력사 단가 비교",        persona: "buyer", cid: "AMZN-CMP-IC-00001" },
  { label: "AMZN-CMP-PCB-00180 KR vs CN 비교",              persona: "buyer", cid: "AMZN-CMP-PCB-00180" },
  { label: "AMZN-CMP-DIS-00098 OTD 95% 이상 추천",          persona: "scm",   cid: "AMZN-CMP-DIS-00098" },
  { label: "AMZN-CMP-MOT-00686 긴급 조달 (lead time ≤7d)",  persona: "buyer", cid: "AMZN-CMP-MOT-00686" },
];
const PERSONA_LABEL: Record<Persona, string> = { buyer:"Buyer 구매", engineer:"Engineer R&D", quality:"Quality 품질", scm:"SCM 공급망", plant:"Plant 생산" };

const DASH = "—";
const NO_DATA = "정보 없음";

/** Finite number or null — guards missing / null / non-numeric fields. */
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
const fmtInt = (v: unknown) => { const n = num(v); return n === null ? DASH : n.toLocaleString(); };
const fmtUsd = (v: unknown) => { const n = num(v); return n === null ? DASH : `$${n.toFixed(2)}`; };
const fmtPct = (v: unknown) => { const n = num(v); return n === null ? DASH : `${(n * 100).toFixed(1)}%`; };
/** Older responses lack `*_available`; fall back to scanning the offers. */
const hasAny = (offers: Offer[], key: keyof Offer) => offers.some((o) => num(o[key]) !== null);

// Stock status is a state; anything not listed (주문생산, …) stays neutral.
const STOCK_BADGE: Record<string, string> = {
  "충분":     "badge badge-ok",
  "부족":     "badge badge-warn",
  "긴급재고": "badge badge-bad",
};

const MATRIX_COLUMNS: { label: string; numeric?: boolean }[] = [
  { label: "협력사" },
  { label: "지역" },
  { label: "단가", numeric: true },
  { label: "Δ%", numeric: true },
  { label: "MOQ", numeric: true },
  { label: "재고", numeric: true },
  { label: "리드타임", numeric: true },
  { label: "OTD", numeric: true },
  { label: "결함 ppm", numeric: true },
  { label: "점수", numeric: true },
];

export default function PricePage() {
  const { setActive } = useActivePersona();
  const [samples, setSamples] = useState<SampleComponent[] | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<PriceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.priceSamples(15)
      .then((r) => setSamples((r as { items: SampleComponent[] }).items))
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setLoading(true); setError(null); setResult(null);
    (api.price(selected) as Promise<PriceResponse>)
      .then((r) => { if (!cancelled) setResult(r); })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [selected]);

  const filteredSamples = (samples ?? []).filter((p) => {
    if (!filter.trim()) return true;
    const f = filter.trim().toLowerCase();
    return p.name.toLowerCase().includes(f) || p.id.toLowerCase().includes(f);
  });

  return (
    <div className="min-h-screen xl:h-screen flex flex-col">
      <ScenarioHeader scenario="G" title="단가/재고 비교"
        tech="Cypher SUPPLIED_BY → 협력사별 단가/재고/리드타임 매트릭스 + 종합 점수 (price·leadtime·OTD)" />

      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-rows-[minmax(0,1fr)] xl:grid-cols-[320px_minmax(0,1fr)_384px]">
        {/* Left: component picker */}
        <aside className="border-r border-ink-700 bg-ink-900 flex flex-col min-h-0">
          <div className="p-4 border-b border-ink-700">
            <h2 className="text-sm font-medium text-ink-100">부품 선택</h2>
            <p className="text-xs text-ink-400 mt-1 leading-relaxed">
              부품을 선택하면 협력사별 단가, 재고, 리드타임, OTD를 매트릭스로 비교하고 종합 점수로 추천합니다.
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
                      {num(p.unit_price_usd) !== null && <span>{fmtUsd(p.unit_price_usd)}</span>}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Centre: component, summary, supplier matrix */}
        <section className="flex flex-col min-h-0 overflow-y-auto px-6 py-6">
          <p className="text-sm text-ink-400 mb-4">종합 점수가 가장 높은 협력사를 추천합니다</p>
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
                <div className="label mb-1">Component</div>
                <h2 className="text-lg font-medium text-ink-100 truncate">{result.original.name}</h2>
                <div className="mt-2">
                  <span className="part-tag">{result.original.id}</span>
                </div>
                <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-3 text-xs">
                  <Field label="카테고리">{result.original.category}</Field>
                  <Field label="월 수요"><span className="font-mono">{fmtInt(result.original.monthly_demand_units)}개</span></Field>
                  {result.original.current_supplier && (
                    <Field label="현재 협력사">{result.original.current_supplier}</Field>
                  )}
                  {result.summary.best_supplier_name && (
                    <Field label="추천 협력사">{result.summary.best_supplier_name}</Field>
                  )}
                </dl>
              </article>

              <SummaryStats summary={result.summary} offers={result.offers} />

              <article>
                <h3 className="text-sm font-medium text-ink-100 mb-2">
                  협력사 매트릭스 <span className="font-mono font-normal text-ink-500">{result.offers.length}</span>
                </h3>
                <div className="card overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        {MATRIX_COLUMNS.map((c) => (
                          <th key={c.label}
                            className={`border-b border-ink-700 px-3 py-2 text-2xs text-ink-500 font-medium whitespace-nowrap ${c.numeric ? "text-right" : "text-left"}`}>
                            {c.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.offers.map((o, i) => {
                        const isBest = o.supplier_id === result.summary.best_supplier_id;
                        const delta = num(o.price_delta_pct);
                        const otd = num(o.otd);
                        const ppm = num(o.defect_ppm);
                        const score = num(o.composite_score);
                        const lead = num(o.leadtime_days);
                        return (
                          <tr key={i} className="border-b border-ink-700 last:border-b-0 transition-colors hover:bg-ink-800">
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="flex items-center gap-2 font-medium text-ink-100">
                                {o.supplier_name}
                                {isBest && <span className="badge badge-ok">추천</span>}
                              </div>
                              <div className="mt-1"><span className="part-tag">{o.supplier_id}</span></div>
                            </td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-400 whitespace-nowrap">{o.region || DASH}</td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-100 text-right whitespace-nowrap">{fmtUsd(o.unit_price_usd)}</td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-400 text-right whitespace-nowrap">
                              {delta === null ? DASH : `${delta > 0 ? "+" : ""}${delta}%`}
                            </td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-400 text-right whitespace-nowrap">{fmtInt(o.moq)}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <div className="flex items-center justify-end gap-2">
                                <span className="font-mono text-xs text-ink-100">{fmtInt(o.stock_units)}</span>
                                {o.stock_status && (
                                  <span className={STOCK_BADGE[o.stock_status] ?? "badge"}>{o.stock_status}</span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-100 text-right whitespace-nowrap">{lead === null ? DASH : `${lead}일`}</td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-100 text-right whitespace-nowrap">{fmtPct(otd)}</td>
                            <td className="px-3 py-2 font-mono text-xs text-ink-100 text-right whitespace-nowrap">{ppm === null ? DASH : ppm}</td>
                            <td className="px-3 py-2 font-mono text-xs font-medium text-ink-100 text-right whitespace-nowrap">{score === null ? DASH : score}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </article>
            </div>
          )}
          {!result && !loading && !error && (
            <div className="flex-1 flex items-center justify-center text-sm text-ink-500 text-center">
              좌측에서 부품을 선택하세요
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
              부품을 선택하면 부품, 협력사, 지역의 관계 그래프가 표시됩니다
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function SummaryStats({ summary: s, offers }: { summary: PriceResponse["summary"]; offers: Offer[] }) {
  const priceOk = s.price_available ?? hasAny(offers, "unit_price_usd");
  const leadOk = s.leadtime_available ?? hasAny(offers, "leadtime_days");
  const otdOk = hasAny(offers, "otd");  // avg_otd is 0 when no offer carries OTD
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 2xl:grid-cols-4 gap-2">
      <Stat label="협력사 수" value={`${s.supplier_count ?? offers.length}`} />
      <Stat label="단가 범위 (USD)" value={priceOk ? `${fmtUsd(s.min_unit_price_usd)} – ${fmtUsd(s.max_unit_price_usd)}` : NO_DATA} />
      <Stat label="리드타임 범위" value={leadOk ? `${fmtInt(s.min_leadtime_days)} – ${fmtInt(s.max_leadtime_days)}일` : NO_DATA} />
      <Stat label="평균 OTD" value={otdOk ? fmtPct(s.avg_otd) : NO_DATA} />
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

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-ink-500">{label}</div>
      <div className="mt-1 font-mono text-base font-medium text-ink-100">{value}</div>
    </div>
  );
}
