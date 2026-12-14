// Small pure helpers shared by the definition pages (/cq, /metrics, /rules).

import { ApiError } from "./api-client";

/** What went wrong, in the API's own words where it gave any. */
export interface Failure {
  message: string;
  /** The reasons from a 422 — shown as a list under the message. */
  problems: string[];
  /** Someone else saved first (409): the page offers to reload. */
  conflict: boolean;
}

export function failureOf(e: unknown): Failure {
  if (e instanceof ApiError) {
    return { message: e.message, problems: e.problems, conflict: e.status === 409 };
  }
  return { message: e instanceof Error ? e.message : String(e), problems: [], conflict: false };
}

const STRING_LITERAL = /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g;
const PARAM = /\$([A-Za-z_]\w*)/g;

/** `$name` parameters a query takes, in order of first use; string literals are
 *  skipped. Mirrors `ontology/cypher_refs.params`, which the API validates against. */
export function cypherParams(cypher: string): string[] {
  const seen: string[] = [];
  for (const m of cypher.replace(STRING_LITERAL, "''").matchAll(PARAM)) {
    if (!seen.includes(m[1])) seen.push(m[1]);
  }
  return seen;
}

/** `2026-12-14T13:24:41Z` → `2026-12-14 13:24` (UTC, as stored). */
export function fmtTime(iso: string | undefined | null): string {
  if (!iso) return "—";
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]}` : iso;
}

/** A result cell: numbers keep at most 4 decimals, objects are shown as JSON,
 *  a missing value is a dash — never a 0 that was not returned. */
export function fmtCell(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return "—";
    return Number.isInteger(value) ? value.toLocaleString("en-US") : String(Number(value.toFixed(4)));
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/** "a, b , c" → ["a", "b", "c"], at most `max`. */
export function splitList(text: string, max: number): string[] {
  const out: string[] = [];
  for (const part of text.split(",")) {
    const item = part.trim();
    if (item && !out.includes(item)) out.push(item);
  }
  return out.slice(0, max);
}
