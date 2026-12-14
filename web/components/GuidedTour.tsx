'use client';

// 60-min guided tour — 12 scenarios A-L, framed by an intro and a meta step.
// Opens on first visit (localStorage gate) and from the button in the page header.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronLeft, ChevronRight, Play, X } from 'lucide-react';

const STORAGE_KEY = 'ontology-mfg.tour-seen';

type Step = {
  /** Scenario letter (A–L), or 시작 / 메타 for the two framing steps. */
  badge: string;
  ko: string;
  href: string;
  pitch: string;
  try_it: string;
  tech: string;
};

const STEPS: Step[] = [
  {
    badge: '시작',
    ko: '60분 가이드 투어',
    href: '/',
    pitch: 'AMZN Tech Hi-Tech MFG 온톨로지 데모입니다. Bedrock + Neptune + OpenSearch 위에 12개 시나리오(A-L)가 올라갑니다. 5개 페르소나(Buyer·Engineer·Quality·SCM·Plant)가 동일한 그래프를 다른 시점에서 봅니다.',
    try_it: '우상단 페르소나 버튼으로 역할을 선택해두면 모든 시나리오가 해당 페르소나 시점을 반영합니다.',
    tech: 'Next.js 16 + FastAPI + Bedrock Sonnet 5.5 / Haiku 5.5 + Guardrails + Neptune + OpenSearch Serverless',
  },
  {
    badge: 'A',
    ko: '의미 검색',
    href: '/search',
    pitch: '자연어 질의를 BM25(한국어/영문) + Titan v2 KNN 하이브리드로 검색하고 RRF로 순위를 합칩니다. 결과는 Cytoscape 1-hop 그래프로 실시간 시각화됩니다.',
    try_it: '"차량용 -40°C 보장 BGA 패키지" 검색 — 우측 그래프에서 공급사·표준·규제 간 연결을 확인하세요. 노드를 클릭하면 해당 객체의 세부 정보가 표시됩니다.',
    tech: 'OpenSearch Serverless · Titan Text Embeddings v2 · RRF fusion · Neptune openCypher 1-hop',
  },
  {
    badge: 'B',
    ko: '대화형 에이전트',
    href: '/chat',
    pitch: 'Bedrock Converse 다회차 (Sonnet 5.5) + 5개 tool(search_semantic, neptune_query, kb_retrieve, compliance_check, memory_save) + Guardrails 4-topic — 도구 호출이 SSE 스트리밍으로 실시간 표시됩니다.',
    try_it: '"AMZN-CMP-PCB-00029 부품의 REACH SVHC 위반 가능성이 있나?" — 이전 답변을 맥락으로 이어서 질문하고, 도구 호출 카드와 Guardrail 판정을 확인하세요.',
    tech: 'Bedrock Converse Stream · Sonnet 5.5 · Bedrock Guardrails · 5 tool definitions',
  },
  {
    badge: 'C',
    ko: '인사이트',
    href: '/insights',
    pitch: 'Neptune 집계 쿼리 → 질문 유형별 템플릿 요약 (한국어 Markdown) → KPI와 차트를 브라우저에서 렌더링.',
    try_it: '"지난 6개월간 납기 지연이 가장 많은 협력사 Top 5는?" — 요약과 함께 KPI · 차트가 표시됩니다.',
    tech: 'Neptune openCypher 집계 · 템플릿 요약 · 클라이언트 차트',
  },
  {
    badge: 'D',
    ko: '스펙 매치',
    href: '/spec',
    pitch: '자연어 요구사항을 그래프 워크 + 유사도 점수로 후보 부품 목록과 표준 커버리지로 매핑합니다.',
    try_it: '"동작 온도 -40~125°C, AEC-Q100 Grade 0, SOP-8 패키지" — 후보 부품과 규격 그래프를 확인하세요.',
    tech: 'OpenSearch 하이브리드 검색 · Titan v2 embed · spec similarity scoring',
  },
  {
    badge: 'E',
    ko: '규제 검증',
    href: '/compliance',
    pitch: '부품 ID만 입력하면 물질 선언을 REACH SVHC / RoHS 제한 물질 목록과 대조합니다. 선언이 없으면 판정 불가로 표시합니다.',
    try_it: '"AMZN-CMP-MOT-00008" 입력 — 납(CAS 7439-92-1) 함유로 RoHS · REACH SVHC 위반이 표시됩니다.',
    tech: 'Neptune Component 물질 선언 (CAS) · REACH SVHC 후보 물질 + RoHS 제한 물질 목록 대조',
  },
  {
    badge: 'F',
    ko: '대체 부품',
    href: '/substitute',
    pitch: '공급 중단·단종 시 동일 기능·다른 공급사의 대안을 공유 표준·전기 특성 유사도로 산출합니다.',
    try_it: '"AMZN-CMP-IC-00001" → 대체 후보와 공통 규격 그래프가 나타납니다.',
    tech: 'Neptune COMPATIBLE_WITH traversal · shared standard scoring',
  },
  {
    badge: 'G',
    ko: '단가/재고 비교',
    href: '/price',
    pitch: '특정 부품에 대한 복수 공급사별 단가·납기·OTD를 매트릭스로 비교합니다.',
    try_it: '"AMZN-CMP-IC-00001" — 공급사별 단가 차이와 납기 일수를 바로 비교하세요.',
    tech: 'Neptune SUPPLIES edges · price/lead-time synthesis · OTD aggregation',
  },
  {
    badge: 'H',
    ko: '글로벌 SCM lane',
    href: '/lane',
    pitch: '7개국 trade lane 지도 + IRA/USMCA 관세 이벤트 reroute 시뮬레이션. 규제 변화 시 최적 대체 경로를 자동 산출합니다.',
    try_it: '"IRA 2026 발효" 버튼 클릭 — 멕시코 및 중국 경유 lane이 즉시 재계산되고 지도 위 경로가 바뀌는 것을 확인하세요.',
    tech: 'Neptune TradeLane traversal · regulation-aware reroute · SCMMap visualization',
  },
  {
    badge: 'I',
    ko: '협력사 RFM',
    href: '/rfm',
    pitch: 'Recency·Frequency·Monetary 기반 협력사 등급 분석. Tier별 상위 공급사와 납기 신뢰도를 한 화면에.',
    try_it: '"Tier 1" 선택 후 조회 — RFM 합산 점수 상위 공급사와 세부 R·F·M 값을 비교하세요.',
    tech: 'Neptune supplier RFM aggregation · tier-based filtering',
  },
  {
    badge: 'J',
    ko: '8D / RCA',
    href: '/eight-d',
    pitch: '품질 인시던트 ID 입력만으로 D1-D8 전체 보고서를 자동 생성합니다. 근본 원인 + 시정 조치 + 재발 방지까지 Bedrock이 초안을 작성합니다.',
    try_it: '"INC-2026-0412" 입력 → 15초 안에 8개 섹션 전체 8D 보고서가 완성됩니다.',
    tech: 'Bedrock Haiku 5.5 · Neptune QualityIncident + RootCause graph · 8D template generation',
  },
  {
    badge: 'K',
    ko: 'ESG / CBAM',
    href: '/esg',
    pitch: '공장별 Scope 1/2/3 탄소 배출량을 합산하고 EU CBAM 2026 부담금 환산 예시를 함께 보여줍니다.',
    try_it: '"AMZN-PLANT-001 (Plant-KR-1)" 선택 후 조회 — Scope별 배출 KPI와 공장별 표, CBAM 환산 예시가 표시됩니다.',
    tech: 'Neptune Plant + CarbonScope · CBAM CN-code factor (K-ETS 매핑) · EU carbon price',
  },
  {
    badge: 'L',
    ko: 'PdM / IoT',
    href: '/pdm',
    pitch: '공장 IoT 센서 목록과 지표별 임계값 알람을 보여줍니다. 그래프에는 측정값이 없어 알람 값은 시뮬레이션으로 표시됩니다.',
    try_it: '"AMZN-PLANT-018 (Plant-VN-1)" 선택 후 조회 — 알람 목록의 CRITICAL / WARNING 항목과 센서 테이블의 상태를 확인하세요.',
    tech: 'Neptune Telemetry + Plant · 지표별 임계값 비교 · 시뮬레이션 측정값',
  },
  {
    badge: '메타',
    ko: '온톨로지 / KG 탐색 / 운영',
    href: '/schema',
    pitch: '시나리오 외에도 22 클래스 온톨로지 ER 다이어그램 / 표준 매핑 (JEDEC·IPC·AEC-Q·IATF·REACH·CBAM) / 검증 리포트 / 22종 객체 탐색 / 운영 콘솔이 좌측 사이드바에 모두 들어 있습니다.',
    try_it: '/schema에서 22 클래스 ER을 둘러보고, /validation에서 노드·엣지 수가 스펙과 일치하는지 확인하세요.',
    tech: 'Cytoscape ER · Neptune node/edge count validation · in-process trace ring buffer',
  },
];

export function GuidedTour() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    try {
      if (!localStorage.getItem(STORAGE_KEY)) {
        const t = setTimeout(() => setOpen(true), 500);
        return () => clearTimeout(t);
      }
    } catch { /* ignore */ }
  }, []);

  const closeAndRemember = () => {
    setOpen(false);
    try { localStorage.setItem(STORAGE_KEY, '1'); } catch { /* ignore */ }
  };

  const cur = STEPS[step];

  return (
    <>
      <button
        onClick={() => { setStep(0); setOpen(true); }}
        className="btn btn-secondary btn-sm"
        title="60분 가이드 투어"
      >
        <Play strokeWidth={1.5} />
        가이드
      </button>

      {open && (
        <div className="fixed inset-0 z-100 flex items-center justify-center bg-black/60">
          <div className="pop-in relative w-full max-w-2xl mx-4 rounded-xl border border-ink-700 bg-ink-900 shadow-[0_8px_24px_rgb(0_0_0/0.4)]">
            <button
              onClick={closeAndRemember}
              className="absolute top-3 right-3 w-8 h-8 flex items-center justify-center rounded-md text-ink-400 hover:bg-ink-800 hover:text-ink-100 transition-colors"
              aria-label="닫기"
            >
              <X className="w-4 h-4" strokeWidth={1.5} />
            </button>

            <div className="p-6">
              <div className="flex items-center gap-2 mb-2">
                <span className="tag">{cur.badge}</span>
                <span className="font-mono text-2xs text-ink-500">
                  {step + 1} / {STEPS.length}
                </span>
              </div>
              <h2 className="text-lg font-medium text-ink-100 mb-3">{cur.ko}</h2>

              <p className="text-sm leading-6 text-ink-100 mb-4">{cur.pitch}</p>

              <div className="rounded-md border border-ink-700 bg-ink-800 p-3 mb-3">
                <div className="label mb-1">지금 해보기</div>
                <p className="text-sm leading-6 text-ink-100">{cur.try_it}</p>
              </div>

              <div className="font-mono text-2xs text-ink-500 mb-6">
                {cur.tech}
              </div>

              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => setStep((s) => Math.max(0, s - 1))}
                  disabled={step === 0}
                  className="btn btn-ghost btn-sm"
                >
                  <ChevronLeft strokeWidth={1.5} />
                  이전
                </button>

                <Link
                  href={cur.href}
                  onClick={closeAndRemember}
                  className="btn btn-primary btn-sm"
                >
                  이 시나리오 열기
                  <ArrowRight strokeWidth={1.5} />
                </Link>

                {step < STEPS.length - 1 ? (
                  <button
                    onClick={() => setStep((s) => Math.min(STEPS.length - 1, s + 1))}
                    className="btn btn-secondary btn-sm"
                  >
                    다음
                    <ChevronRight strokeWidth={1.5} />
                  </button>
                ) : (
                  <button onClick={closeAndRemember} className="btn btn-secondary btn-sm">
                    완료
                  </button>
                )}
              </div>

              <div className="mt-6 flex justify-center gap-1">
                {STEPS.map((_, i) => (
                  <button
                    key={i}
                    onClick={() => setStep(i)}
                    className={[
                      'h-1.5 rounded-full transition-colors',
                      i === step
                        ? 'w-8 bg-ink-100'
                        : 'w-1.5 bg-ink-700 hover:bg-ink-600',
                    ].join(' ')}
                    aria-label={`스텝 ${i + 1}`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
