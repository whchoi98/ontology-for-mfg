"use client";
import { useEffect, useMemo, useState } from "react";
import { FileDown, Loader2, Play, RotateCcw } from "lucide-react";
import { api } from "@/lib/api-client";
import { exportToPdf } from "@/lib/pdf-export";
import { SCMMap } from "@/components/SCMMap";
import type { TradeLane } from "@/lib/types";
import { ScenarioHeader } from "@/components/ScenarioHeader";

interface RerouteResult {
  event: string;
  lanes_to_drop?: TradeLane[];
  new_lanes?: TradeLane[];
  message?: string;
}

const MODES: ("SEA" | "AIR" | "RAIL" | "ROAD")[] = ["SEA", "AIR", "RAIL", "ROAD"];
const REGS = ["IRA-30D", "USMCA-Auto75", "CBAM", "PLAIN"] as const;

const REGION_LABEL_SHORT: Record<string, string> = {
  KR: "한국", CN: "중국", VN: "베트남", MX: "멕시코", PL: "폴란드", US: "미국", IN: "인도",
};

export default function LanePage() {
  const [lanes, setLanes] = useState<TradeLane[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [rerouteBanner, setRerouteBanner] = useState<RerouteResult | null>(null);
  const [droppedIds, setDroppedIds] = useState<string[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [modeFilter, setModeFilter] = useState<Set<string>>(new Set());
  const [regFilter, setRegFilter] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    api.lanes()
      .then((r) => {
        if (cancelled) return;
        const data = r as { lanes?: TradeLane[] } | TradeLane[];
        setLanes(Array.isArray(data) ? data : (data as { lanes?: TradeLane[] }).lanes ?? []);
      })
      .catch((e) => {
        if (!cancelled) setLoadError(`Lane 데이터 로딩 실패 — ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  async function triggerReroute(event: string) {
    setRerouteBanner({ event, message: `${event} 재경로 계산 중...` });
    let r: {
      lanes?: TradeLane[];
      lanes_to_drop?: TradeLane[];
      new_lanes?: TradeLane[];
      message?: string;
    };
    try {
      r = (await api.reroute(event)) as typeof r;
    } catch (e) {
      setRerouteBanner({
        event,
        message: `${event} 재경로 계산 실패 — ${e instanceof Error ? e.message : String(e)}`,
      });
      return;
    }

    const dropped = (r.lanes_to_drop ?? []).map((l) => l.id);
    const added = (r.new_lanes ?? []).map((l) => l.id);
    setDroppedIds(dropped);
    setAddedIds(added);

    if (r.lanes) {
      setLanes((prev) => {
        const byId = new Map(prev.map((l) => [l.id, l]));
        r.lanes!.forEach((l) => byId.set(l.id, l));
        return Array.from(byId.values());
      });
    } else if (r.new_lanes?.length) {
      setLanes((prev) => {
        const byId = new Map(prev.map((l) => [l.id, l]));
        r.new_lanes!.forEach((l) => byId.set(l.id, l));
        return Array.from(byId.values());
      });
    }

    setRerouteBanner({
      event,
      lanes_to_drop: r.lanes_to_drop,
      new_lanes: r.new_lanes,
      message: r.message ?? `${event} 재경로 완료`,
    });
  }

  function clearReroute() {
    setRerouteBanner(null);
    setExportError(null);
    setDroppedIds([]);
    setAddedIds([]);
  }

  async function downloadReroutePdf() {
    if (!rerouteBanner) return;
    setExportError(null);
    const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
    const droppedLanes = rerouteBanner.lanes_to_drop ?? [];
    const addedLanes = rerouteBanner.new_lanes ?? [];

    const fmtLane = (l: TradeLane) =>
      `• ${l.id}  ${l.origin_region} → ${l.dest_region}  ${l.mode}  ` +
      `transit ${l.transit_days ?? "?"}d` +
      (l.regulations?.length ? `  reg: ${l.regulations.join(",")}` : "");

    const sections = [
      {
        badge: "이벤트", title: rerouteBanner.event,
        body: rerouteBanner.message ?? "(no message)",
        accentColor: "#f59e0b",
      },
    ];
    if (droppedLanes.length > 0) {
      sections.push({
        badge: "차단", title: `${droppedLanes.length}개 lane 제외`,
        body: droppedLanes.map(fmtLane).join("\n"),
        accentColor: "#ef4444",
      });
    }
    if (addedLanes.length > 0) {
      sections.push({
        badge: "신규", title: `${addedLanes.length}개 대체 lane`,
        body: addedLanes.map(fmtLane).join("\n"),
        accentColor: "#10b981",
      });
    }
    sections.push({
      badge: "현재 상태",
      title: `Lane ${lanes.length}개 · 모드 ${new Set(lanes.map((l) => l.mode)).size}종`,
      body:
        `총 lane: ${lanes.length}\n` +
        `차단된 lane id: ${droppedIds.join(", ") || "—"}\n` +
        `신규 lane id: ${addedIds.join(", ") || "—"}`,
      accentColor: "#3b82f6",
    });

    try {
      await exportToPdf({
        title: `SCM Reroute — ${rerouteBanner.event}`,
        subtitle: rerouteBanner.message,
        meta: `차단 ${droppedLanes.length}건 · 신규 ${addedLanes.length}건 · 추출 ${stamp}`,
        sections,
        footer: `Ontology MFG · 글로벌 SCM lane 시뮬 · 합성 데이터 · 생성: ${stamp}`,
        filename: `lane-reroute-${rerouteBanner.event.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`,
      });
    } catch (e) {
      console.error("lane PDF export failed:", e);
      setExportError(`PDF 생성 실패 — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  function toggleMode(m: string) {
    setModeFilter((prev) => {
      const next = new Set(prev);
      if (next.has(m)) next.delete(m);
      else next.add(m);
      return next;
    });
  }
  function toggleReg(r: string) {
    setRegFilter((prev) => {
      const next = new Set(prev);
      if (next.has(r)) next.delete(r);
      else next.add(r);
      return next;
    });
  }

  // ── KPIs derived from lanes ────────────────────────────────────────────
  const kpis = useMemo(() => {
    const total = lanes.length;
    const flagged = lanes.filter((l) => (l.regulations ?? []).length > 0).length;
    const avgTransit = lanes.length
      ? Math.round(lanes.reduce((s, l) => s + (l.transit_days ?? 0), 0) / lanes.length)
      : 0;
    const destCounts = new Map<string, number>();
    lanes.forEach((l) => destCounts.set(l.dest_region, (destCounts.get(l.dest_region) ?? 0) + 1));
    const topDest = [...destCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    const modes = new Set(lanes.map((l) => l.mode)).size;
    const status = droppedIds.length || addedIds.length ? "REROUTE" : "STABLE";
    return { total, flagged, avgTransit, topDest, modes, status };
  }, [lanes, droppedIds, addedIds]);

  // ── By-destination bar data ────────────────────────────────────────────
  const destBars = useMemo(() => {
    const m = new Map<string, number>();
    lanes.forEach((l) => m.set(l.dest_region, (m.get(l.dest_region) ?? 0) + 1));
    const rows = [...m.entries()].sort((a, b) => b[1] - a[1]);
    const max = rows[0]?.[1] ?? 1;
    return rows.map(([code, n]) => ({ code, n, pct: (n / max) * 100 }));
  }, [lanes]);

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader
        scenario="H"
        title="글로벌 SCM Lane"
        tech="Cypher TradeLane + IRA/USMCA/CBAM 규제 매핑 → reroute 시뮬 + CBAM 부담액 환산"
      />

      {/* ═══ Reroute notice: a simulation is applied ═══ */}
      {(rerouteBanner || exportError) && (
        <div className="border-b border-ink-700 px-6 py-4 space-y-2">
          {rerouteBanner && (
            <div className="notice notice-warn flex flex-wrap items-center gap-x-3 gap-y-2">
              <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-mono font-medium text-ink-100">{rerouteBanner.event}</span>
                <span>{rerouteBanner.message}</span>
                {rerouteBanner.lanes_to_drop && (
                  <span className="text-bad">
                    {rerouteBanner.lanes_to_drop.length}개 lane 차단
                  </span>
                )}
                {rerouteBanner.new_lanes && rerouteBanner.new_lanes.length > 0 && (
                  <span className="text-ok">
                    {rerouteBanner.new_lanes.length}개 lane 신규
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={downloadReroutePdf}
                className="btn btn-secondary btn-sm"
                title="재경로 결과를 PDF로 다운로드"
              >
                <FileDown strokeWidth={1.5} /> PDF
              </button>
              <button type="button" onClick={clearReroute} className="btn btn-secondary btn-sm">
                <RotateCcw strokeWidth={1.5} /> 초기화
              </button>
            </div>
          )}

          {exportError && (
            <div role="alert" className="notice notice-bad">
              {exportError}
            </div>
          )}
        </div>
      )}

      {/* ═══ KPI row: six cells of one height, split by hairlines ═══ */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px border-b border-ink-700 bg-ink-700">
        <Kpi label="전체 lane">{kpis.total}</Kpi>
        <Kpi label="규제 대상" sub={`전체의 ${Math.round((kpis.flagged / Math.max(1, kpis.total)) * 100)}%`}>
          {kpis.flagged}
        </Kpi>
        <Kpi label="평균 운송일" unit="일">{kpis.avgTransit}</Kpi>
        <Kpi label="최다 도착지" sub={kpis.topDest ? `lane ${kpis.topDest[1]}개` : undefined}>
          {kpis.topDest ? REGION_LABEL_SHORT[kpis.topDest[0]] ?? kpis.topDest[0] : "—"}
        </Kpi>
        <Kpi label="운송 모드" unit="종">{kpis.modes}</Kpi>
        <Kpi label="상태">
          {kpis.status === "REROUTE" ? (
            <span className="badge badge-warn self-center">재경로 적용</span>
          ) : (
            <span className="badge badge-ok self-center">안정</span>
          )}
        </Kpi>
      </div>

      {/* ═══ Main grid: map + right panel ═══ */}
      <div className="flex-1 grid grid-cols-1 xl:grid-cols-[1fr_320px]">
        {/* ─── Map ─── */}
        <div className="p-6 min-h-125">
          {loadError && (
            <div role="alert" className="notice notice-bad mb-4">
              {loadError}
            </div>
          )}
          {loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-sm text-ink-500">
              <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.5} />
              Lane 데이터 로딩 중...
            </div>
          ) : (
            <SCMMap
              lanes={
                lanes.filter((l) => {
                  if (modeFilter.size > 0 && !modeFilter.has(l.mode)) return false;
                  const regs = l.regulations ?? [];
                  const regMatch = regs.length === 0 ? regFilter.has("PLAIN") : regs.some((r) => regFilter.has(r));
                  if (regFilter.size > 0 && !regMatch) {
                    return false;
                  }
                  return true;
                })
              }
              droppedIds={droppedIds}
              addedIds={addedIds}
            />
          )}
        </div>

        {/* ─── Right control panel ─── */}
        <aside className="border-t xl:border-t-0 xl:border-l border-ink-700 bg-ink-900 p-4 space-y-6 overflow-y-auto">
          {/* Reroute simulator */}
          <section>
            <div className="label mb-2">재경로 시뮬레이션</div>
            <div className="space-y-2">
              <RerouteBtn label="IRA 2026 발효" onClick={() => triggerReroute("IRA_2026")} />
              <RerouteBtn label="USMCA 2025 갱신" onClick={() => triggerReroute("USMCA_2025")} />
              <RerouteBtn label="CBAM 2026 발효" onClick={() => triggerReroute("CBAM_2026")} />
            </div>
          </section>

          {/* Filters */}
          <section>
            <div className="flex items-center justify-between mb-2">
              <div className="label">운송 모드</div>
              {modeFilter.size > 0 && (
                <button type="button" onClick={() => setModeFilter(new Set())} className={CLEAR_LINK}>초기화</button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {MODES.map((m) => (
                <FilterChip key={m} active={modeFilter.has(m)} onClick={() => toggleMode(m)}>
                  {m}
                </FilterChip>
              ))}
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between mb-2">
              <div className="label">규제</div>
              {regFilter.size > 0 && (
                <button type="button" onClick={() => setRegFilter(new Set())} className={CLEAR_LINK}>초기화</button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {REGS.map((r) => (
                <FilterChip key={r} active={regFilter.has(r)} onClick={() => toggleReg(r)}>
                  {r}
                </FilterChip>
              ))}
            </div>
          </section>

          {/* By-destination bars */}
          <section>
            <div className="label mb-2">도착지별 lane</div>
            <div className="space-y-2">
              {destBars.map((b) => (
                <div key={b.code} className="flex items-center gap-2 h-4">
                  <span className="w-12 shrink-0 text-xs text-ink-500">
                    {REGION_LABEL_SHORT[b.code] ?? b.code}
                  </span>
                  <div className="flex-1 h-1.5 rounded-sm bg-ink-800 overflow-hidden">
                    <div className="h-full rounded-sm bg-accent-500" style={{ width: `${b.pct}%` }} />
                  </div>
                  <span className="w-8 shrink-0 text-right font-mono text-xs text-ink-100">{b.n}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Reroute detail */}
          {(droppedIds.length > 0 || addedIds.length > 0) && (
            <section>
              <div className="label mb-2">재경로 상세</div>
              {rerouteBanner?.lanes_to_drop && rerouteBanner.lanes_to_drop.length > 0 && (
                <div className="mb-4">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="badge badge-bad">차단</span>
                    <span className="font-mono text-2xs text-ink-500">{rerouteBanner.lanes_to_drop.length}</span>
                  </div>
                  <ul>
                    {rerouteBanner.lanes_to_drop.map((l) => (
                      <li key={l.id} className={DETAIL_ROW}>
                        <span className="min-w-0 truncate text-ink-100">
                          {REGION_LABEL_SHORT[l.origin_region] ?? l.origin_region} → {REGION_LABEL_SHORT[l.dest_region] ?? l.dest_region}
                        </span>
                        <span className="shrink-0 font-mono text-2xs text-ink-500">{l.mode}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {rerouteBanner?.new_lanes && rerouteBanner.new_lanes.length > 0 && (
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span className="badge badge-ok">신규</span>
                    <span className="font-mono text-2xs text-ink-500">{rerouteBanner.new_lanes.length}</span>
                  </div>
                  <ul>
                    {rerouteBanner.new_lanes.map((l) => (
                      <li key={l.id} className={DETAIL_ROW}>
                        <span className="min-w-0 truncate text-ink-100">
                          {REGION_LABEL_SHORT[l.origin_region] ?? l.origin_region} → {REGION_LABEL_SHORT[l.dest_region] ?? l.dest_region}
                        </span>
                        <span className="shrink-0 font-mono text-2xs text-ink-500">{l.mode} {l.transit_days}일</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

// ─── Small components ──────────────────────────────────────────────────────

const CLEAR_LINK = "text-xs text-ink-400 hover:text-ink-100 transition-colors";
const DETAIL_ROW = "flex items-center justify-between gap-2 h-6 text-xs";

// Label, figure, what it compares to. The third line is always there so the
// six cells keep one height whether or not a figure has a comparison.
function Kpi({ label, unit, sub, children }: {
  label: string; unit?: string; sub?: string; children: React.ReactNode;
}) {
  return (
    <div className="bg-ink-950 px-6 py-4">
      <div className="text-xs text-ink-500">{label}</div>
      <div className="mt-2 h-6 flex items-baseline gap-1 text-2xl leading-none font-medium text-ink-100">
        {children}
        {unit && <span className="text-sm font-normal text-ink-400">{unit}</span>}
      </div>
      <div className="mt-2 h-4 text-xs text-ink-400">{sub}</div>
    </div>
  );
}

function RerouteBtn({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="btn btn-secondary w-full justify-between">
      <span>{label}</span>
      <Play className="text-ink-500" strokeWidth={1.5} />
    </button>
  );
}

function FilterChip({ children, active, onClick }: {
  children: React.ReactNode; active: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        "h-7 px-2 rounded-md border font-mono text-2xs transition-colors",
        active
          ? "border-ink-600 bg-ink-800 text-ink-100"
          : "border-ink-700 bg-ink-900 text-ink-400 hover:border-ink-600 hover:text-ink-100",
      ].join(" ")}
    >
      {children}
    </button>
  );
}
