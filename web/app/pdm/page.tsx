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

// Alarm severity is a state, so it is the one place this page uses colour.
const SEVERITY_TONE: Record<string, string> = {
  CRITICAL: "badge badge-bad",
  WARNING: "badge badge-warn",
};
const SEVERITY_FALLBACK_TONE = "badge";

const SENSOR_STATUS: Record<string, { label: string; tone: string }> = {
  CRITICAL: { label: "임계 초과", tone: "badge badge-bad" },
  WARNING: { label: "임계 근접", tone: "badge badge-warn" },
};
const SENSOR_ALARM_FALLBACK = { label: "알람", tone: "badge badge-bad" };
// No alarm is not a healthy reading: sensors without an alarm carry no value at
// all — so the badge stays neutral, not `badge-ok`.
const SENSOR_QUIET = { label: "알람 없음", tone: "badge" };

// Table cells: a muted header row, 36px rows, figures right-aligned in mono.
const TH = "h-9 px-4 text-left text-xs text-ink-500 font-normal whitespace-nowrap";
const TH_NUM = "h-9 px-4 text-right text-xs text-ink-500 font-normal whitespace-nowrap";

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
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6 space-y-6">
        <form onSubmit={submit} className="flex gap-2">
          <select
            aria-label="공장 선택"
            className="field w-80"
            value={plantId}
            onChange={(e) => setPlantId(e.target.value)}
          >
            {DEMO_PLANTS.map((p) => (
              <option key={p.id} value={p.id}>{p.id} ({p.name})</option>
            ))}
          </select>
          <button type="submit" className="btn btn-primary">
            {loading ? "조회 중..." : "조회"}
          </button>
        </form>

        {error && <div role="alert" className="notice notice-bad">{error}</div>}

        {result?.synthetic && (
          <div role="status" className="notice notice-warn">
            그래프에서 센서를 읽지 못해 합성 센서 목록으로 표시합니다.
          </div>
        )}

        {result && sensors.length === 0 && alerts.length === 0 && (
          <div className="card p-4 text-sm text-ink-400">
            조회된 센서가 없습니다.
          </div>
        )}

        {alerts.length > 0 && (
          <section className="card">
            <div className="p-4">
              <div className="flex flex-wrap items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-ink-400" strokeWidth={1.5} />
                <span className="text-sm font-medium text-ink-100">알람 {alerts.length}건{simulated ? "" : " 발생"}</span>
                {!simulated && <span className="text-xs text-bad">즉시 점검 필요</span>}
                {simulated && <span className="tag">시뮬레이션 값</span>}
              </div>
              {simulated && (
                <p className="mt-2 text-xs text-ink-400 leading-relaxed">
                  그래프에는 센서 메타데이터만 있고 측정값이 없습니다. 아래 측정값은 지표별 임계값 주변에서 만든 데모용 시뮬레이션이며 실제 설비 상태가 아닙니다.
                </p>
              )}
            </div>
            <ul>
              {alerts.map((a, i) => (
                <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1 min-h-9 px-4 py-2 border-t border-ink-700 text-sm">
                  {a.severity && (
                    <span className={SEVERITY_TONE[a.severity] ?? SEVERITY_FALLBACK_TONE}>
                      {a.severity}
                    </span>
                  )}
                  {a.sensor_id ? <span className="part-tag">{a.sensor_id}</span> : <span className="text-ink-500">—</span>}
                  <span className="text-ink-100">{metricLabel(a.metric)}</span>
                  {typeof a.value === "number" || typeof a.threshold === "number" ? (
                    <span className="ml-auto font-mono text-xs text-ink-100">
                      측정값 {fmtReading(a.value, a.unit)} / 임계값 {fmtReading(a.threshold, a.unit)}
                    </span>
                  ) : (
                    a.message && <span className="ml-auto text-xs text-ink-400">{a.message}</span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {sensors.length > 0 && (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr>
                  {["센서 ID", "지표", "공장", simulated ? "측정값 (시뮬레이션)" : "측정값", "상태"].map((h, i) => (
                    <th key={h} className={i === 3 ? TH_NUM : TH}>{h}</th>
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
                    <tr key={i} className="h-9 border-t border-ink-700 hover:bg-ink-800 transition-colors">
                      <td className="px-4">
                        {s.sensor_id ? <span className="part-tag">{s.sensor_id}</span> : <span className="text-ink-500">—</span>}
                      </td>
                      <td className="px-4 text-ink-100">
                        {metricLabel(s.metric)}
                        {s.unit && <span className="ml-1 text-xs text-ink-500">({s.unit})</span>}
                      </td>
                      <td className="px-4">
                        {s.plant_id ? <span className="part-tag">{s.plant_id}</span> : <span className="text-ink-500">—</span>}
                      </td>
                      <td className="px-4 text-right font-mono text-xs text-ink-100">{fmtReading(alert?.value, s.unit)}</td>
                      <td className="px-4">
                        <span className={status.tone}>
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
