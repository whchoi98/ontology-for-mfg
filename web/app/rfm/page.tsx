"use client";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { KpiStrip } from "@/components/KpiStrip";
import { useLatestRequest } from "@/lib/use-latest-request";
import { ScenarioHeader } from "@/components/ScenarioHeader";

interface RfmRow {
  supplier_id: string; supplier_name?: string; rfm_score?: number;
  recency?: number; frequency?: number; monetary?: number;
}

// Table cells: a muted header row, 36px rows, figures right-aligned in mono.
const TH_RANK = "h-9 w-16 px-4 text-left text-xs text-ink-500 font-normal whitespace-nowrap";
const TH = "h-9 px-4 text-left text-xs text-ink-500 font-normal whitespace-nowrap";
const TH_NUM = "h-9 px-4 text-right text-xs text-ink-500 font-normal whitespace-nowrap";
const TD_NUM = "px-4 text-right font-mono text-xs text-ink-400";

export default function RfmPage() {
  const [tier, setTier] = useState(1);
  const [rows, setRows] = useState<RfmRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beginRequest = useLatestRequest();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Changing the tier and pressing 분석 again must not let the earlier
    // tier's (slower) response overwrite the newer table.
    const isCurrent = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const mapped = await load();
      if (!isCurrent()) return;
      setRows(mapped);
    } catch (err) {
      if (!isCurrent()) return;
      setError(`RFM 분석 실패 — ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  async function load(): Promise<RfmRow[]> {
    // API returns { tier, ranked: [...] } — ranked rows use composite/recency/frequency/monetary
    const r = (await api.rfm(tier)) as { rows?: RfmRow[]; ranked?: RfmRow[] };
    const raw = r.ranked ?? r.rows ?? [];
    // Map API field names: composite → rfm_score (if needed)
    return raw.map((row) => {
      const anyRow = row as unknown as Record<string, unknown>;
      return {
        supplier_id:   String(anyRow.id ?? anyRow.supplier_id ?? ""),
        supplier_name: String(anyRow.name ?? anyRow.supplier_name ?? ""),
        rfm_score:     typeof anyRow.composite  === "number" ? anyRow.composite  :
                       typeof anyRow.rfm_score  === "number" ? anyRow.rfm_score  : undefined,
        recency:       typeof anyRow.recency    === "number" ? anyRow.recency    : undefined,
        frequency:     typeof anyRow.frequency  === "number" ? anyRow.frequency  : undefined,
        monetary:      typeof anyRow.monetary   === "number" ? anyRow.monetary   : undefined,
      } as RfmRow;
    });
  }

  const topRow = rows[0];
  const kpis = topRow ? [
    { label: "Top 공급업체", value: topRow.supplier_name ?? topRow.supplier_id },
    { label: "종합 점수", value: topRow.rfm_score != null ? topRow.rfm_score.toFixed(3) : "—" },
    { label: "신뢰도(OTD)", value: topRow.recency != null ? topRow.recency.toFixed(3) : "—" },
    { label: "일관성", value: topRow.frequency != null ? topRow.frequency.toFixed(3) : "—" },
    { label: "응답성", value: topRow.monetary != null ? topRow.monetary.toFixed(3) : "—" },
  ] : [];

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="I" title="협력사 RFM" tech="Cypher Supplier RFM 정규화 → 합성 점수 (R×F×M geometric mean) + 점수 색상 분류" />
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6 space-y-6">
        <form onSubmit={submit} className="flex gap-2">
          <select
            aria-label="협력사 Tier"
            className="field w-40"
            value={tier}
            onChange={(e) => setTier(Number(e.target.value))}
          >
            <option value={1}>Tier 1</option>
            <option value={2}>Tier 2</option>
            <option value={3}>Tier 3</option>
          </select>
          <button type="submit" className="btn btn-primary">
            {loading ? "분석 중..." : "분석"}
          </button>
        </form>
        {error && <div role="alert" className="notice notice-bad">{error}</div>}
        {kpis.length > 0 && <KpiStrip kpis={kpis} />}
        {rows.length > 0 && (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {["순위","공급업체","RFM","R (신뢰도)","F (일관성)","M (응답성)"].map((h, i) => (
                    <th key={h} className={i === 0 ? TH_RANK : i === 1 ? TH : TH_NUM}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const score = r.rfm_score ?? 0;
                  // The colour is the grade; a row without a score has no grade.
                  const scoreColor = r.rfm_score == null ? "text-ink-500"
                    : score >= 0.85 ? "text-ok"
                    : score >= 0.70 ? "text-warn"
                    : "text-bad";
                  return (
                    <tr key={i} className="h-9 border-t border-ink-700 hover:bg-ink-800 transition-colors">
                      <td className="px-4 font-mono text-xs text-ink-500">{i + 1}</td>
                      <td className="px-4 text-ink-100">{r.supplier_name ?? r.supplier_id}</td>
                      <td className={`px-4 text-right font-mono text-xs font-medium ${scoreColor}`}>{r.rfm_score?.toFixed(3) ?? "—"}</td>
                      <td className={TD_NUM}>{r.recency?.toFixed(3) ?? "—"}</td>
                      <td className={TD_NUM}>{r.frequency?.toFixed(3) ?? "—"}</td>
                      <td className={TD_NUM}>{r.monetary?.toFixed(3) ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
