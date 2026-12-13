import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { DomainGlyph } from "@/components/DomainGlyph";
import { SchemaGraph } from "@/components/SchemaGraph";
import {
  CLASSES, DOMAINS, RELATION_TYPES, TOTAL_EDGES, TOTAL_NODES, classesIn,
} from "@/lib/ontology-meta";

// Titles match the sidebar; each line names only what the scenario's API does.
const SCENARIOS: { href: string; code: string; title: string; desc: string }[] = [
  { href: "/search",     code: "A", title: "의미 검색",       desc: "자연어로 부품을 찾고 1-hop 관계 그래프로 확인" },
  { href: "/chat",       code: "B", title: "대화형 에이전트", desc: "Guardrails를 적용한 멀티턴 대화, 도구 5개 호출" },
  { href: "/insights",   code: "C", title: "인사이트",        desc: "Neptune 집계를 KPI, 차트, 요약으로 정리" },
  { href: "/spec",       code: "D", title: "스펙 매치",       desc: "요구사항에 맞는 후보 부품과 표준 커버리지" },
  { href: "/compliance", code: "E", title: "규제 검증",       desc: "부품 물질 선언을 REACH SVHC, RoHS 목록과 대조" },
  { href: "/substitute", code: "F", title: "대체 부품",       desc: "공급 중단 시 같은 기능과 공유 표준 기준의 대안" },
  { href: "/price",      code: "G", title: "단가/재고 비교",  desc: "공급사별 단가, 납기, OTD 비교" },
  { href: "/lane",       code: "H", title: "글로벌 SCM lane", desc: "7개국 trade lane과 IRA, USMCA 이벤트 우회 시뮬레이션" },
  { href: "/rfm",        code: "I", title: "협력사 RFM",      desc: "협력사 RFM 등급과 Tier별 납기 신뢰도" },
  { href: "/eight-d",    code: "J", title: "8D / RCA",        desc: "품질 인시던트의 D1~D8 보고서 생성, MD와 PDF 내보내기" },
  { href: "/esg",        code: "K", title: "ESG / CBAM",      desc: "공장별 Scope 1, 2, 3 배출량과 EU CBAM 환산 예시" },
  { href: "/pdm",        code: "L", title: "PdM / IoT",       desc: "공장 IoT 센서 목록과 임계값 알람 (시뮬레이션 값)" },
];

const REFERENCES = [
  "JEDEC JESD22", "IPC-A-610", "AEC-Q100", "AEC-Q101", "AEC-Q200", "IATF 16949", "ISO 9001",
  "REACH SVHC", "RoHS Annex II", "EU CBAM", "IRA 30D", "USMCA Chapter 4",
];

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader
        title="홈"
        meta={`클래스 ${CLASSES.length}개, 관계 유형 ${RELATION_TYPES}개, 노드 ${TOTAL_NODES.toLocaleString()}개, 관계 ${TOTAL_EDGES.toLocaleString()}개 (합성 데이터)`}
      />

      <div className="flex-1 mx-auto w-full max-w-7xl px-6 pt-8 pb-20">
        <div className="max-w-3xl">
          <h2 className="text-2xl leading-8 font-medium text-ink-100">
            부품, 공급망, 표준, 품질 데이터를 하나의 온톨로지로 연결합니다
          </h2>
          <p className="mt-3 text-sm leading-6 text-ink-400">
            구매, 설계, 품질, SCM, 공장 담당자가 같은 지식 그래프에 각자의 질문을 합니다.
            오른쪽 위에서 페르소나를 바꾸면 같은 시나리오를 다섯 가지 역할의 관점으로 볼 수 있습니다.
          </p>
        </div>

        <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <section aria-labelledby="home-scenarios">
            <h3 id="home-scenarios" className="label h-6">시나리오</h3>
            <ul className="card overflow-hidden divide-y divide-ink-700">
              {SCENARIOS.map((s) => (
                <li key={s.href}>
                  <Link
                    href={s.href}
                    className="group h-14 px-4 flex items-center gap-3 hover:bg-ink-800 transition-colors"
                  >
                    <span className="tag w-6 justify-center px-0">{s.code}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-ink-100">{s.title}</span>
                      <span className="block text-xs text-ink-400 truncate">{s.desc}</span>
                    </span>
                    <ArrowRight
                      className="w-4 h-4 shrink-0 text-ink-500 opacity-0 group-hover:opacity-100 transition-opacity"
                      strokeWidth={1.5}
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          {/* Stretches to the scenario list's height; the graph fills it. */}
          <section aria-labelledby="home-ontology" className="flex flex-col">
            <div className="h-6 shrink-0 flex items-start justify-between">
              <h3 id="home-ontology" className="label">온톨로지</h3>
              <Link href="/schema" className="text-xs text-ink-400 hover:text-ink-100 transition-colors">
                스키마 전체 보기
              </Link>
            </div>
            <div className="flex-1 min-h-[480px]">
              <SchemaGraph linkToObjects height="100%" />
            </div>
          </section>
        </div>

        <section className="mt-10" aria-labelledby="home-classes">
          <h3 id="home-classes" className="label h-6">객체 클래스</h3>
          <div className="grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-5">
            {DOMAINS.map((d) => (
              <div key={d.id}>
                <div className="h-8 flex items-center gap-2 border-b border-ink-700 text-xs text-ink-400">
                  <DomainGlyph domain={d} />
                  {d.ko}
                </div>
                <ul className="mt-1">
                  {classesIn(d.id).map((c) => (
                    <li key={c.label}>
                      <Link
                        href={`/objects/${c.label}`}
                        className="-mx-2 h-8 px-2 rounded-md flex items-center gap-2 text-sm text-ink-100 hover:bg-ink-800 transition-colors"
                      >
                        <span className="min-w-0 flex-1 truncate">{c.ko}</span>
                        <span className="font-mono text-2xs text-ink-500">{c.count.toLocaleString()}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        <footer className="mt-10 pt-6 border-t border-ink-700">
          <p className="text-xs leading-5 text-ink-500">
            부품, 협력사, 공장, 인시던트는 합성 데이터입니다. 표준과 규제 항목은 아래 문서를 기준으로 매핑했습니다
          </p>
          <ul className="mt-3 flex flex-wrap gap-2">
            {REFERENCES.map((r) => (
              <li key={r} className="part-tag">{r}</li>
            ))}
          </ul>
        </footer>
      </div>
    </div>
  );
}
