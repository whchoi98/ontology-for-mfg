'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Home, Search, MessageSquare, BarChart3, FileSearch, ShieldCheck,
  ArrowLeftRight, Wallet, Truck, TrendingUp, ClipboardList, Leaf,
  Activity, GitBranch, BookOpen, Database, Brain, ListTree,
  ClipboardCheck, Code2, CircleHelp, Gauge, Scale, Server, Workflow, Layers, type LucideIcon,
} from 'lucide-react';

import { CLASSES } from '@/lib/ontology-meta';
import { SidebarAuth } from './SidebarAuth';
import { CompanyLogo } from './CompanyLogo';

type Item = {
  href: string;
  icon: LucideIcon;
  label: string;
  /** Quiet trailing text: a scenario letter or a class label. */
  hint?: string;
};

type Section = { title: string; items: Item[] };

const SECTIONS: Section[] = [
  {
    title: '시나리오',
    items: [
      { href: '/',             icon: Home,            label: '홈' },
      { href: '/search',       icon: Search,          label: '의미 검색',       hint: 'A' },
      { href: '/chat',         icon: MessageSquare,   label: '대화형 에이전트',  hint: 'B' },
      { href: '/insights',     icon: BarChart3,       label: '인사이트',         hint: 'C' },
      { href: '/spec',         icon: FileSearch,      label: '스펙 매치',        hint: 'D' },
      { href: '/compliance',   icon: ShieldCheck,     label: '규제 검증',        hint: 'E' },
      { href: '/substitute',   icon: ArrowLeftRight,  label: '대체 부품',        hint: 'F' },
      { href: '/price',        icon: Wallet,          label: '단가/재고 비교',   hint: 'G' },
      { href: '/lane',         icon: Truck,           label: '글로벌 SCM lane', hint: 'H' },
      { href: '/rfm',          icon: TrendingUp,      label: '협력사 RFM',      hint: 'I' },
      { href: '/eight-d',      icon: ClipboardList,   label: '8D / RCA',        hint: 'J' },
      { href: '/esg',          icon: Leaf,            label: 'ESG / CBAM',      hint: 'K' },
      { href: '/pdm',          icon: Activity,        label: 'PdM / IoT',       hint: 'L' },
    ],
  },
  {
    title: '온톨로지',
    items: [
      { href: '/schema',     icon: GitBranch,      label: '온톨로지 스키마' },
      { href: '/cq',         icon: CircleHelp,     label: '역량 질문 (CQ)' },
      { href: '/metrics',    icon: Gauge,          label: '지표 저장소' },
      { href: '/rules',      icon: Scale,          label: '규칙 검증' },
      { href: '/standards',  icon: BookOpen,       label: '표준 매핑' },
      { href: '/validation', icon: ClipboardCheck, label: '검증 리포트' },
      { href: '/codegraph',  icon: Code2,          label: '코드 지식 그래프' },
    ],
  },
  {
    // 22 classes in domain order (BOM, 공급망, 표준·규제, 품질, 운영·ESG).
    title: '객체 탐색',
    items: CLASSES.map((c) => ({
      href: `/objects/${c.label}`,
      icon: c.icon,
      label: c.ko,
      hint: c.label,
    })),
  },
  {
    title: '파이프라인',
    items: [
      { href: '/ops/architecture', icon: Workflow, label: '아키텍처와 동작 방식' },
      { href: '/ops/resources', icon: Server,      label: '인프라 자원 상태' },
      { href: '/ops/stores',    icon: Layers,      label: '데이터 저장소' },
      { href: '/ops/ingest',    icon: Database,    label: '데이터 적재' },
      { href: '/ops/guardrail', icon: ShieldCheck, label: '가드레일' },
      { href: '/ops/memory',    icon: Brain,       label: '메모리 히스토리' },
      { href: '/ops/eval',      icon: Activity,    label: '평가 결과' },
      { href: '/ops/trace',     icon: ListTree,    label: '도구 호출 트레이스' },
    ],
  },
];

function isActive(pathname: string, item: Item): boolean {
  if (item.href === '/') return pathname === '/';
  return pathname === item.href || pathname.startsWith(item.href + '/');
}

/** Three linked nodes — the product in one glyph. Flat, one colour. */
function Mark() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden className="shrink-0 text-ink-100">
      <path d="M6 6.5 14 4.5M6 7.5l5.5 7M14.5 6l-2 8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
      <circle cx="4.5" cy="7" r="2.5" fill="currentColor" />
      <circle cx="15.5" cy="4" r="2" fill="currentColor" />
      <circle cx="12" cy="15.5" r="2.5" fill="currentColor" />
    </svg>
  );
}

export function Sidebar() {
  const pathname = usePathname() ?? '/';
  return (
    <aside className="w-64 shrink-0 bg-ink-975 border-r border-ink-700 flex flex-col">
      <div className="h-14 shrink-0 flex items-center justify-between gap-2 pl-5 pr-3 border-b border-ink-700">
        <div className="flex items-center gap-3 min-w-0">
          <Mark />
          <div className="min-w-0">
            <div className="text-[15px] font-semibold text-ink-100 leading-5 truncate">Ontology MFG</div>
            <div className="text-2xs text-ink-500 leading-4 truncate">Hi-Tech Demo · v0.8.0</div>
          </div>
        </div>
        <CompanyLogo />
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4">
        {SECTIONS.map((section) => (
          <div key={section.title}>
            <div className="label px-2 pt-6 pb-2">{section.title}</div>
            <ul className="space-y-0.5">
              {section.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(pathname, item);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      className={[
                        'flex items-center gap-2 h-8 px-2 rounded-md text-sm transition-colors',
                        active
                          ? 'bg-ink-800 text-ink-100 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)]'
                          : 'text-ink-400 hover:bg-ink-900 hover:text-ink-100',
                      ].join(' ')}
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-ink-100' : 'text-ink-500'}`} strokeWidth={1.5} />
                      <span className="flex-1 min-w-0 truncate">{item.label}</span>
                      {item.hint && (
                        <span className="shrink-0 font-mono text-2xs text-ink-500">{item.hint}</span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-ink-700 px-5 py-3 text-2xs text-ink-500 truncate">
        합성 데이터 · JEDEC, IPC, AEC-Q, IATF, REACH, CBAM
      </div>

      <SidebarAuth />
    </aside>
  );
}
