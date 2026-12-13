"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search as SearchIcon } from "lucide-react";
import { api } from "@/lib/api-client";
import { SEARCH_QUERY_MAX } from "@/lib/input-limits";
import { CytoscapeView } from "@/components/CytoscapeView";
import { ScenarioHeader } from "@/components/ScenarioHeader";
import { useActivePersona } from "@/lib/persona-context";
import type { CytoscapeGraph } from "@/lib/types";
import type { Persona } from "@/lib/types";

type Sample = { label: string; persona: Persona };

// Tall enough for a neighbourhood, short enough to stay whole under the header.
const GRAPH_HEIGHT = "min(600px, calc(100vh - 12rem))";

const SEARCH_SAMPLES: Sample[] = [
  { label: "차량용 -40°C 보장 BGA 패키지",                         persona: "engineer" },
  { label: "AEC-Q100 Grade 2 + ISO 26262 ASIL-B 부품",            persona: "engineer" },
  { label: "RoHS 통과 PCB 어셈블리",                              persona: "engineer" },
  { label: "1차 협력사 OTD 95% 이상",                              persona: "buyer" },
  { label: "MX 공장 lead time 14일 이내 부품",                     persona: "buyer" },
  { label: "FC-BGA Gen5 신뢰성 시험 통과 부품",                    persona: "engineer" },
];

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

// Phase chips for search pipeline visualization (frontend simulation)
interface PhaseChip { name: string; label: string; }

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

export default function SearchPage() {
  const { active, setActive } = useActivePersona();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Record<string, unknown>[]>([]);
  const [graph, setGraph] = useState<CytoscapeGraph>({ nodes: [], edges: [] });
  // The graph is the neighbourhood of the top hits, so they are its roots.
  const hitIds = useMemo(() => hits.map((h) => String(h.id ?? "")).filter(Boolean), [hits]);
  const [loading, setLoading] = useState(false);
  const [phases, setPhases] = useState<PhaseChip[]>([]);
  const [error, setError] = useState<string | null>(null);
  // In-flight guard + request token: overlapping submits are ignored and a
  // response that is no longer current (e.g. after unmount) is dropped.
  const inFlightRef = useRef(false);
  const reqIdRef = useRef(0);

  useEffect(() => () => { reqIdRef.current += 1; }, []);

  // `persona` is explicit so a sample chip searches under ITS persona —
  // `active` in this closure is still the previous render's value.
  async function doSearch(query: string, persona: Persona = active) {
    if (!query.trim() || inFlightRef.current) return;
    inFlightRef.current = true;
    const reqId = ++reqIdRef.current;
    const current = () => reqIdRef.current === reqId;
    setLoading(true);
    setError(null);
    setHits([]);
    setPhases([]);

    try {
      // The request starts now; the chips below only illustrate the server-side
      // stages while it runs, so they add no latency. The no-op catch keeps a
      // rejection during the animation from being reported as unhandled — the
      // `await pending` below still throws into this try's catch.
      const pending = api.search(query, persona);
      pending.catch(() => {});
      setPhases([{ name: "bm25", label: "BM25 (Nori 한글)" }]);
      await sleep(150);
      if (!current()) return;
      setPhases((p) => [...p, { name: "knn", label: "Titan v2 KNN" }]);
      await sleep(150);
      if (!current()) return;
      setPhases((p) => [...p, { name: "rrf", label: "RRF fusion" }]);

      const r = await pending;
      if (!current()) return;
      setHits((r.hits ?? []) as Record<string, unknown>[]);
      setPhases((p) => [...p, { name: "neptune", label: "Neptune subgraph" }]);
      setGraph((r.subgraph ?? { nodes: [], edges: [] }) as CytoscapeGraph);
    } catch (e) {
      if (current()) {
        setPhases([]);
        setError(`검색 실패 — ${e instanceof Error ? e.message : String(e)}`);
      }
    } finally {
      if (current()) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="A" title="의미 검색" tech="자연어 → BM25 (Nori 한글) + Titan v2 KNN 하이브리드 + RRF fusion → Neptune 1-hop 그래프" />

      <div className="flex-1 mx-auto w-full max-w-7xl px-6 pt-6 pb-20 grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div>
          {hits.length === 0 && (
            <div className="mb-6">
              <div className="label mb-2">추천 질문</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SEARCH_SAMPLES.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={loading}
                    onClick={() => { setActive(p.persona); setQ(p.label); doSearch(p.label, p.persona); }}
                    className="chip"
                  >
                    <span className="flex-1 min-w-0">{p.label}</span>
                    <span className="tag">{PERSONA_LABEL[p.persona]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <form
            onSubmit={(e) => { e.preventDefault(); doSearch(q); }}
            className="flex gap-2 mb-4"
          >
            <div className="relative flex-1">
              <SearchIcon strokeWidth={1.5} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-ink-500" />
              <input
                className="field pl-9"
                placeholder="예: 차량용 -40°C 보장 BGA 패키지"
                value={q}
                maxLength={SEARCH_QUERY_MAX}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary">
              {loading ? "검색 중..." : "검색"}
            </button>
          </form>

          {error && (
            <div role="alert" className="notice notice-bad mb-4">{error}</div>
          )}

          {/* Pipeline stages — shown while a search runs, and after one that found nothing */}
          {(loading || phases.length > 0) && hits.length === 0 && (
            <div className="card p-4 mb-4">
              <div className="flex items-center gap-2 mb-3">
                {loading && <span className="live-dot" aria-hidden />}
                <span className="label">{loading ? "검색 파이프라인 진행 중" : "검색 파이프라인"}</span>
                <span className="font-mono text-2xs text-ink-500">{phases.length}단계 완료</span>
              </div>
              <ol className="flex flex-wrap items-center gap-2">
                {phases.map((p, i) => (
                  <li key={i} className="tag">
                    <span className="text-ink-500">{i + 1}</span>
                    {p.label}
                  </li>
                ))}
                {loading && (
                  <li className="flex items-center gap-2 text-xs text-ink-500">
                    <Loader2 strokeWidth={1.5} className="w-4 h-4 animate-spin" />
                    다음 단계
                  </li>
                )}
              </ol>
            </div>
          )}

          <ul className="space-y-2">
            {hits.map((h, i) => (
              <li key={i} className="card px-4 py-3">
                <div className="text-sm font-medium text-ink-100">{String(h.name ?? h.id)}</div>
                <div className="flex items-center gap-3 mt-2">
                  <span className="part-tag">{String(h.id)}</span>
                  {typeof h.rerank_score === "number" && (
                    <span className="font-mono text-2xs text-ink-500">
                      score {h.rerank_score.toFixed(3)}
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* Stays in view while the result list scrolls. */}
        <div className="xl:sticky xl:top-20 xl:self-start">
          <h2 className="text-lg font-medium text-ink-100 mb-1">관련 그래프 (1-hop)</h2>
          <p className="text-xs text-ink-400 mb-3">상위 결과 부품과 한 단계로 연결된 객체입니다</p>
          <div>
            {(graph.nodes?.length ?? 0) > 0 ? (
              <CytoscapeView graph={graph} anchorIds={hitIds} height={GRAPH_HEIGHT} />
            ) : (
              <div className="card h-120 flex items-center justify-center px-6 text-center text-sm text-ink-500">
                {hits.length > 0
                  ? "이 검색 결과에는 표시할 관계 그래프가 없습니다"
                  : "검색하면 결과 부품의 1-hop 관계 그래프가 표시됩니다"}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
