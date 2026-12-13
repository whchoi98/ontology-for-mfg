"use client";
import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api } from "@/lib/api-client";
import { DEMO_PLANTS } from "@/lib/demo-plants";
import { useLatestRequest } from "@/lib/use-latest-request";
import { ScenarioHeader } from "@/components/ScenarioHeader";

// POST /api/pdm → { sensors: [{ sensor_id, metric, unit, plant_id }],
//                    alerts:  [{ …sensor, value, threshold, severity, message, ts, simulated }],
//                    alerts_simulated, _synthetic }
// The graph holds sensor metadata only — no readings — so the API simulates the
// alarm values around each metric's threshold and says so (`alerts_simulated`,
// `simulated`). The page must show that marker; these are not measurements.
interface Sensor {
  sensor_id?: string | null;
  metric?: string | null;
  unit?: string | null;
  plant_id?: string | null;
}
interface Alert extends Sensor {
  value?: number | null;
  threshold?: number | null;
  severity?: string | null;
  message?: string | null;
  simulated?: boolean;
}
interface PdmResponse {
  sensors?: Sensor[] | null;
  alerts?: Alert[] | null;
  alerts_simulated?: boolean;
  _synthetic?: boolean;
}
interface PdmResult {
  sensors: Sensor[];
  alerts: Alert[];
  simulated: boolean;
  synthetic: boolean;
}

const METRIC_LABEL: Record<string, string> = {
  vibration_rms_g: "진동 (RMS)",
  temp_c: "온도",
  current_a: "전류",
  voltage_v: "전압",
  pressure_kpa: "압력",
  rpm: "회전수",
  flow_lpm: "유량",
  humidity_pct: "습도",
};

const SEVERITY_TONE: Record<string, string> = {
  CRITICAL: "bg-red-500/20 text-red-200 border-red-500/40",
  WARNING: "bg-amber-500/20 text-amber-200 border-amber-500/40",
};
const SEVERITY_FALLBACK_TONE = "bg-ink-800 text-ink-300 border-ink-600";

const SENSOR_STATUS: Record<string, { label: string; tone: string }> = {
  CRITICAL: { label: "임계 초과", tone: "bg-red-500/15 text-red-300" },
  WARNING: { label: "임계 근접", tone: "bg-amber-500/15 text-amber-300" },
};
const SENSOR_ALARM_FALLBACK = { label: "알람", tone: "bg-red-500/15 text-red-300" };
// No alarm is not a healthy reading: sensors without an alarm carry no value at all.
const SENSOR_QUIET = { label: "알람 없음", tone: "bg-ink-800 text-ink-300" };

function metricLabel(metric?: string | null): string {
  if (!metric) return "—";
  return METRIC_LABEL[metric] ?? metric;
}

/** "1.45 g" / "—". Never formats a missing reading as 0. */
function fmtReading(value: unknown, unit?: string | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const n = value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return unit ? `${n} ${unit}` : n;
}

function toResult(r: PdmResponse): PdmResult {
  const alerts = r.alerts ?? [];
  return {
    sensors: r.sensors ?? [],
    alerts,
    simulated: Boolean(r.alerts_simulated) || alerts.some((a) => a.simulated),
    synthetic: Boolean(r._synthetic),
  };
}

export default function PdmPage() {
  const [plantId, setPlantId] = useState(DEMO_PLANTS[0].id);
  const [result, setResult] = useState<PdmResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beginRequest = useLatestRequest();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Switching the plant and pressing 조회 again must not let the earlier
    // (slower) response overwrite the newer plant's sensors.
    const isCurrent = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const r = toResult((await api.pdm(plantId)) as PdmResponse);
      if (!isCurrent()) return;
      setResult(r);
    } catch (err) {
      if (!isCurrent()) return;
      setError(`PdM 조회 실패 — ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  const sensors = result?.sensors ?? [];
  const alerts = result?.alerts ?? [];
  const simulated = result?.simulated ?? false;
  const alertBySensor = new Map<string, Alert>();
  for (const a of alerts) {
    if (a.sensor_id && !alertBySensor.has(a.sensor_id)) alertBySensor.set(a.sensor_id, a);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="L" title="PdM / IoT" tech="Cypher Telemetry·Plant 센서 조회 + 지표별 임계값 비교 → 알람 분류 (측정값은 시뮬레이션)" />
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6">
        <h1 className="text-2xl font-bold text-ink-50 mb-1">예지 보전 / IoT</h1>
        <p className="text-sm text-ink-400 mb-4">공장 IoT 센서 목록 + 지표별 임계값 알람 (알람 측정값은 시뮬레이션)</p>
        <form onSubmit={submit} className="flex gap-2 mb-6">
          <select
            aria-label="공장 선택"
            className="bg-ink-800 border border-ink-700 rounded-md px-3 py-2.5 text-sm text-ink-100 outline-hidden focus:border-accent-500"
            value={plantId}
            onChange={(e) => setPlantId(e.target.value)}
          >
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
            그래프에서 센서를 읽지 못해 합성 센서 목록으로 표시합니다.
          </div>
        )}

        {result && sensors.length === 0 && alerts.length === 0 && (
          <div className="p-4 rounded-lg border border-ink-700 bg-ink-900 text-sm text-ink-300">
            조회된 센서가 없습니다.
          </div>
        )}

        {alerts.length > 0 && (
          <div className="mb-6 bg-red-500/10 border border-red-500/30 rounded-xl px-5 py-4">
            <div className="flex flex-wrap items-center gap-2 text-red-300 font-bold">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>알람 {alerts.length}건{simulated ? "" : " 발생 — 즉시 점검 필요"}</span>
              {simulated && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-sm border border-amber-500/50 bg-amber-500/15 text-amber-200">
                  시뮬레이션 값
                </span>
              )}
            </div>
            {simulated && (
              <p className="mt-1.5 text-xs font-normal text-ink-300 leading-relaxed">
                그래프에는 센서 메타데이터만 있고 측정값이 없습니다. 아래 측정값은 지표별 임계값 주변에서 만든 데모용 시뮬레이션이며 실제 설비 상태가 아닙니다.
              </p>
            )}
            <ul className="mt-3 space-y-1.5">
              {alerts.map((a, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-red-100">
                  {a.severity && (
                    <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm border ${SEVERITY_TONE[a.severity] ?? SEVERITY_FALLBACK_TONE}`}>
                      {a.severity}
                    </span>
                  )}
                  <span className="font-mono text-xs text-ink-300">{a.sensor_id ?? "—"}</span>
                  <span>{metricLabel(a.metric)}</span>
                  {typeof a.value === "number" || typeof a.threshold === "number" ? (
                    <span className="font-mono text-xs text-ink-200">
                      측정값 {fmtReading(a.value, a.unit)} / 임계값 {fmtReading(a.threshold, a.unit)}
                    </span>
                  ) : (
                    a.message && <span className="text-xs text-ink-200">{a.message}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        {sensors.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-ink-700">
            <table className="w-full text-sm">
              <thead className="bg-ink-800">
                <tr>
                  {["센서 ID", "지표", "공장", simulated ? "측정값 (시뮬레이션)" : "측정값", "상태"].map((h) => (
                    <th key={h} className="border-b border-ink-700 px-4 py-3 text-left text-xs text-ink-300 font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sensors.map((s, i) => {
                  const alert = s.sensor_id ? alertBySensor.get(s.sensor_id) : undefined;
                  const status = alert
                    ? SENSOR_STATUS[alert.severity ?? ""] ?? SENSOR_ALARM_FALLBACK
                    : SENSOR_QUIET;
                  return (
                    <tr key={i} className="border-b border-ink-700/40 hover:bg-ink-800/50">
                      <td className="px-4 py-3 font-mono text-xs text-ink-400">{s.sensor_id ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-200">
                        {metricLabel(s.metric)}
                        {s.unit && <span className="ml-1 text-xs text-ink-500">({s.unit})</span>}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-400">{s.plant_id ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-200 font-mono">{fmtReading(alert?.value, s.unit)}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-sm text-xs font-medium ${status.tone}`}>
                          {status.label}
                        </span>
                      </td>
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
