"use client";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { SPEC_REQUIREMENTS_MAX } from "@/lib/input-limits";
import { exportToPdf } from "@/lib/pdf-export";
import { CytoscapeView } from "@/components/CytoscapeView";
import { useActivePersona } from "@/lib/persona-context";
import { useLatestRequest } from "@/lib/use-latest-request";
import type { CytoscapeGraph } from "@/lib/types";
import type { Persona } from "@/lib/types";
import { ScenarioHeader } from "@/components/ScenarioHeader";

// `/api/spec-match` candidates: `rerank_score` always; the standards are
// `shared_standards` on the synthetic fallback and `standards` on real
// (OpenSearch) documents.
interface SpecCandidate {
  id: string;
  name?: string;
  rerank_score?: number | null;
  shared_standards?: string[] | null;
  standards?: string[] | null;
}

// The requirement itself is the centre of the graph (a virtual node the API adds).
const SPEC_ANCHOR = ["SPEC-VIRTUAL"];

const standardsOf = (c: SpecCandidate): string[] => c.shared_standards ?? c.standards ?? [];
const scoreOf = (c: SpecCandidate): string => (typeof c.rerank_score === "number" ? c.rerank_score.toFixed(3) : "—");

type Sample = { label: string; persona: Persona };

const SPEC_SAMPLES: Sample[] = [
  { label: "AutoCockpit C7용 8\" QHD 디스플레이 모듈, 자동차 등급", persona: "engineer" },
  { label: "FC-BGA Gen5 대체 가능한 패키지 (JEDEC MO-220)",        persona: "engineer" },
  { label: "eDrive 350iPT용 800V 인버터 IGBT",                      persona: "engineer" },
  { label: "VisionOLED 88용 88\" 8K 디스플레이 드라이버 IC",        persona: "engineer" },
];

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

export default function SpecPage() {
  const { active, setActive } = useActivePersona();
  const [requirements, setRequirements] = useState("");
  const [candidates, setCandidates] = useState<SpecCandidate[]>([]);
  const [graph, setGraph] = useState<CytoscapeGraph>({ nodes: [], edges: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beginRequest = useLatestRequest();

  async function submitSpec(req?: string) {
    const text = req ?? requirements;
    if (!text.trim()) return; // the API rejects an empty requirement (422)
    // A sample chip and the form can both fire while a match is in flight;
    // only the newest request may write its result.
    const isCurrent = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const r = (await api.specMatch(text)) as { candidates?: SpecCandidate[]; subgraph?: CytoscapeGraph };
      if (!isCurrent()) return;
      setCandidates(r.candidates ?? []);
      setGraph(r.subgraph ?? { nodes: [], edges: [] });
    } catch (e) {
      if (!isCurrent()) return;
      setError(`스펙 매칭 실패 — ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    submitSpec();
  }

  async function downloadPdf() {
    if (candidates.length === 0) return;
    setError(null);
    const stamp = new Date().toISOString().slice(0, 19).replace("T", " ");
    const sections = [
      {
        badge: "요구사항", title: PERSONA_LABEL[active],
        body: requirements || "(공란)", accentColor: "#3b82f6",
      },
      ...candidates.map((c, i) => ({
        badge: `#${i + 1}`,
        title: c.name ?? c.id,
        body:
          `id: ${c.id}\n` +
          `score: ${scoreOf(c)}\n` +
          `standards: ${standardsOf(c).join(", ") || "—"}`,
        accentColor: "#10b981",
      })),
    ];
    try {
      await exportToPdf({
        title: "스펙 매칭 결과",
        subtitle: requirements.slice(0, 80) || undefined,
        meta: `${PERSONA_LABEL[active]} · 후보 ${candidates.length}건 · 추출 ${stamp}`,
        sections,
        footer: `Ontology MFG · 스펙 매치 시나리오 · 합성 데이터 · 생성: ${stamp}`,
        filename: `spec-match-${Date.now()}`,
      });
    } catch (e) {
      console.error("spec PDF export failed:", e);
      setError(`PDF 생성 실패 — ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="D" title="스펙 매치" tech="자연어 요구사항 → BM25 + Titan v2 KNN 하이브리드 (RRF) → 후보 매칭 + 인증/리드타임 비교" />
      <div className="flex-1 mx-auto w-full max-w-7xl px-6 pt-6 pb-20 grid grid-cols-1 xl:grid-cols-2 gap-6">
        <div>
          {candidates.length === 0 && (
            <div className="mb-6">
              <div className="label mb-2">추천 질문</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {SPEC_SAMPLES.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={loading}
                    onClick={() => { setActive(p.persona); setRequirements(p.label); submitSpec(p.label); }}
                    className="chip"
                  >
                    <span className="flex-1 min-w-0">{p.label}</span>
                    <span className="tag">{PERSONA_LABEL[p.persona]}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mb-4">
            <textarea
              className="field"
              rows={4}
              placeholder="예: 동작 온도 -40~125°C, 정격 전압 5V, AEC-Q100 Grade 0, SOP-8 패키지"
              value={requirements}
              maxLength={SPEC_REQUIREMENTS_MAX}
              onChange={(e) => setRequirements(e.target.value)}
            />
            <button
              type="submit"
              disabled={!requirements.trim()}
              className="btn btn-primary mt-2"
            >
              {loading ? "매칭 중..." : "매칭"}
            </button>
          </form>
          {error && (
            <div role="alert" className="notice notice-bad mb-4">{error}</div>
          )}
          {candidates.length > 0 && (
            <div className="flex items-center justify-between gap-3 mb-2">
              <div className="label">
                후보 <span className="font-mono">{candidates.length}</span>건
              </div>
              <button
                type="button"
                onClick={downloadPdf}
                className="btn btn-secondary btn-sm"
                title="후보 매칭 결과를 PDF로 다운로드"
              >
                PDF 다운로드
              </button>
            </div>
          )}
          <ul className="space-y-2">
            {candidates.map((c, i) => (
              <li key={i} className="card px-4 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <div className="min-w-0 truncate text-sm font-medium text-ink-100">{c.name ?? c.id}</div>
                  <span className="shrink-0 font-mono text-2xs text-ink-500">
                    score {scoreOf(c)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {c.name && <span className="part-tag">{c.id}</span>}
                  <span className="text-2xs text-ink-500">규격</span>
                  {standardsOf(c).length > 0
                    ? standardsOf(c).map((std) => <span key={std} className="part-tag">{std}</span>)
                    : <span className="font-mono text-2xs text-ink-500">—</span>}
                </div>
              </li>
            ))}
          </ul>
        </div>
        {/* Stays in view while the candidate list scrolls. */}
        <div className="xl:sticky xl:top-20 xl:self-start">
          <h2 className="text-lg font-medium text-ink-100 mb-3">규격 그래프</h2>
          {(graph.nodes?.length ?? 0) > 0 ? (
            <CytoscapeView graph={graph} anchorIds={SPEC_ANCHOR} />
          ) : (
            <div className="card h-120 flex items-center justify-center px-6 text-center text-sm text-ink-500">
              매칭하면 후보 부품과 규격의 관계 그래프가 표시됩니다
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
