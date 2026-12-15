"use client";

// What the ops pages share: the wording of a read that failed, the state badge,
// count tiles and the refresh button.
import { RefreshCcw } from "lucide-react";

import type { ProbeError } from "@/lib/api-client";
import { REASON } from "@/lib/probe-reason";

export { REASON };

export type Tone = "ok" | "warn" | "bad";
export const BADGE: Record<Tone, string> = { ok: "badge badge-ok", warn: "badge badge-warn", bad: "badge badge-bad" };

/** The tone of an AWS state name: the steady state is ok, a failed one bad, anything
 *  in between (creating, modifying, a rollout in progress) is a warning. */
export function toneOf(state: string, steady: string[]): Tone {
  if (steady.includes(state)) return "ok";
  return /fail|inaccessible|incompatible|inactive/i.test(state) ? "bad" : "warn";
}

export function StateBadge({ state, steady }: { state?: string | null; steady: string[] }) {
  if (!state) return <span className="text-ink-500">—</span>;
  return <span className={BADGE[toneOf(state, steady)]}>{state}</span>;
}

export function ReasonNotice({ reason }: { reason: ProbeError }) {
  return <div role="status" className="notice notice-warn">{REASON[reason].detail}</div>;
}

/** An ISO time from the API (UTC) in the viewer's time zone: `YYYY-MM-DD HH:MM:SS`. */
export function fmtLocal(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function countOf(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** A count for display. A figure that was not read is a dash, never a zero. */
export function fmtCount(v: unknown): string {
  return typeof v === "number" && Number.isFinite(v) ? v.toLocaleString() : "—";
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="label mb-2">{title}</h2>
      {children}
    </section>
  );
}

/** A count tile: mono label over the figure. `mono` is for a value that is a
 *  name (an index), not a number. */
export function Stat({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="card p-3">
      <div className="font-mono text-2xs text-ink-500 truncate">{label}</div>
      <div
        className={
          mono
            ? "mt-1 text-lg font-medium text-ink-100 truncate font-mono"
            : "mt-1 text-lg font-medium text-ink-100 truncate"
        }
      >
        {value}
      </div>
    </div>
  );
}

export function ErrorBox({ msg }: { msg: string }) {
  return (
    <div role="alert" className="notice notice-bad">
      {msg}
    </div>
  );
}

export function RefreshButton({ onClick, loading }: { onClick: () => void; loading: boolean }) {
  return (
    <button onClick={onClick} disabled={loading} className="btn btn-secondary">
      <RefreshCcw strokeWidth={1.5} />
      {loading ? "로딩…" : "새로고침"}
    </button>
  );
}
