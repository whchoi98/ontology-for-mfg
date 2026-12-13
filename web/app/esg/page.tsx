"use client";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { KpiStrip } from "@/components/KpiStrip";
import { DEMO_PLANTS } from "@/lib/demo-plants";
import { useLatestRequest } from "@/lib/use-latest-request";
import { ScenarioHeader } from "@/components/ScenarioHeader";

// POST /api/esg → { plants: { <plant id>: { region, scope_1, scope_2, scope_3 } },
//                    cbam_steel_per_100t_eur, _synthetic }
// Scope values are tCO₂e. A plant can lack a scope row, so every number is
// read through `num` and missing values render as "—", never as 0.
interface PlantScopes {
  region?: string | null;
  scope_1?: number | null;
  scope_2?: number | null;
  scope_3?: number | null;
}
interface EsgResponse {
  plants?: Record<string, PlantScopes> | null;
  cbam_steel_per_100t_eur?: number | null;
  _synthetic?: boolean;
}
interface PlantRow {
  id: string;
  region: string | null;
  scope1: number | null;
  scope2: number | null;
  scope3: number | null;
  total: number | null;
}
interface EsgResult {
  rows: PlantRow[];
  cbamSteelEur: number | null;
  synthetic: boolean;
}

const UNIT = "tCO₂e";

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Sum of the values that exist; null when none does (so "—", not 0). */
function sum(values: (number | null)[]): number | null {
  const present = values.filter((v): v is number => v !== null);
  return present.length ? present.reduce((a, b) => a + b, 0) : null;
}

function fmtTons(v: number | null): string {
  return v === null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function toResult(r: EsgResponse): EsgResult {
  const rows = Object.entries(r.plants ?? {}).map(([id, p]) => {
    const scope1 = num(p?.scope_1);
    const scope2 = num(p?.scope_2);
    const scope3 = num(p?.scope_3);
    return { id, region: p?.region || null, scope1, scope2, scope3, total: sum([scope1, scope2, scope3]) };
  });
  return { rows, cbamSteelEur: num(r.cbam_steel_per_100t_eur), synthetic: Boolean(r._synthetic) };
}

export default function EsgPage() {
  const [plantId, setPlantId] = useState("");
  const [result, setResult] = useState<EsgResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beginRequest = useLatestRequest();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Switching the plant and pressing 조회 again must not let the earlier
    // (slower) response overwrite the newer one.
    const isCurrent = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const r = toResult((await api.esg(plantId || undefined)) as EsgResponse);
      if (!isCurrent()) return;
      setResult(r);
    } catch (err) {
      if (!isCurrent()) return;
      setError(`ESG 조회 실패 — ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  const rows = result?.rows ?? [];
  const scopeNote = rows.length > 1 ? `공장 ${rows.length}곳 합계` : undefined;
  const kpis = result && rows.length > 0 ? [
    { label: "Scope 1 (직접 배출)", value: `${fmtTons(sum(rows.map((r) => r.scope1)))} ${UNIT}`, delta: scopeNote },
    { label: "Scope 2 (간접 전력)", value: `${fmtTons(sum(rows.map((r) => r.scope2)))} ${UNIT}`, delta: scopeNote },
    { label: "Scope 3 (공급망)", value: `${fmtTons(sum(rows.map((r) => r.scope3)))} ${UNIT}`, delta: scopeNote },
    {
      label: "CBAM 환산 (철강 100 t 수입 기준)",
      value: result.cbamSteelEur === null ? "—" : `€${result.cbamSteelEur.toLocaleString("en-US")}`,
      delta: "EU CBAM 2026",
    },
  ] : [];

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="K" title="ESG / CBAM" tech="Cypher Plant·CarbonScope → Scope 1/2/3 합산 + CBAM 환산 (K-ETS 매핑)" />
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6">
        <h1 className="text-2xl font-bold text-ink-50 mb-1">탄소 배출 / ESG</h1>
        <p className="text-sm text-ink-400 mb-4">공장별 Scope 1/2/3 배출량 + EU CBAM 2026 환산 예시</p>
        <form onSubmit={submit} className="flex gap-2 mb-6">
          <select
            aria-label="공장 선택"
            className="bg-ink-800 border border-ink-700 rounded-md px-3 py-2.5 text-sm text-ink-100 outline-hidden focus:border-accent-500"
            value={plantId}
            onChange={(e) => setPlantId(e.target.value)}
          >
            <option value="">전체 공장</option>
            {DEMO_PLANTS.map((p) => (
              <option key={p.id} value={p.id}>{p.id} ({p.name})</option>
            ))}
          </select>
          <button
            type="submit"
            className="bg-accent-500 hover:bg-accent-400 text-ink-950 font-semibold px-4 py-2 rounded-md text-sm transition"
          >
            {loading ? "조회 중..." : "조회"}
          </button>
        </form>
        {error && <div role="alert" className="mb-4 p-3 rounded-md bg-red-500/10 text-red-300 border border-red-500/30 text-sm">{error}</div>}

        {result?.synthetic && (
          <div role="status" className="mb-4 p-3 rounded-md bg-amber-500/10 text-amber-200 border border-amber-500/30 text-sm">
            그래프에서 배출량을 읽지 못해 합성 값으로 표시합니다.
          </div>
        )}

        {result && rows.length === 0 && (
          <div className="p-4 rounded-lg border border-ink-700 bg-ink-900 text-sm text-ink-300">
            조회된 공장 배출 데이터가 없습니다.
          </div>
        )}

        {kpis.length > 0 && <div className="mb-6"><KpiStrip kpis={kpis} /></div>}

        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-ink-700 bg-ink-900">
            <table className="w-full text-sm">
              <thead className="bg-ink-800">
                <tr>
                  {["공장", "지역", "Scope 1", "Scope 2", "Scope 3", `합계 (${UNIT})`].map((h) => (
                    <th key={h} className="border-b border-ink-700 px-4 py-3 text-left text-xs text-ink-300 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-ink-800 hover:bg-ink-800/60 transition">
                    <td className="px-4 py-3 font-mono text-xs text-ink-200">{r.id}</td>
                    <td className="px-4 py-3 text-ink-300">{r.region ?? "—"}</td>
                    <td className="px-4 py-3 text-ink-200 font-mono">{fmtTons(r.scope1)}</td>
                    <td className="px-4 py-3 text-ink-200 font-mono">{fmtTons(r.scope2)}</td>
                    <td className="px-4 py-3 text-ink-200 font-mono">{fmtTons(r.scope3)}</td>
                    <td className="px-4 py-3 text-ink-50 font-mono font-semibold">{fmtTons(r.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
