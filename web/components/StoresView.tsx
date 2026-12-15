"use client";

// /ops/stores — what the three data stores hold. The first screen is one card per
// store: what it is for, which pages read it, its headline figures. Below, each store
// in detail. A store the API could not read shows the reason and dashes, never a
// zero; a graph counted from the generated dataset and a document store answering
// from memory say so.
import { useEffect, useState } from "react";
import Link from "next/link";

import {
  opsStores,
  type DocumentContents, type GraphContents, type ProbeError, type SearchContents, type StoreContents,
} from "@/lib/api-client";
import { classMeta, domainOf } from "@/lib/ontology-meta";
import { DomainGlyph } from "@/components/DomainGlyph";
import { StoreNotice } from "@/components/StoreNotice";
import { REASON, ReasonNotice, RefreshButton, ErrorBox, fmtCount, fmtLocal } from "@/components/OpsParts";

const TH = "h-9 px-4 text-left text-xs text-ink-500 font-normal whitespace-nowrap";
const TH_NUM = "h-9 px-4 text-right text-xs text-ink-500 font-normal whitespace-nowrap";
const LINK = "text-xs text-ink-400 hover:text-ink-100 transition-colors";

// The pages that read each store. Scenario titles match the sidebar; `code` is the
// scenario letter. Which router reads which store is in api/routers/*.py.
type Reader = { href: string; title: string; code?: string };
const GRAPH_READERS: Reader[] = [
  { href: "/search", code: "A", title: "의미 검색" },
  { href: "/chat", code: "B", title: "대화형 에이전트" },
  { href: "/insights", code: "C", title: "인사이트" },
  { href: "/compliance", code: "E", title: "규제 검증" },
  { href: "/substitute", code: "F", title: "대체 부품" },
  { href: "/price", code: "G", title: "단가/재고 비교" },
  { href: "/lane", code: "H", title: "글로벌 SCM lane" },
  { href: "/rfm", code: "I", title: "협력사 RFM" },
  { href: "/eight-d", code: "J", title: "8D / RCA" },
  { href: "/esg", code: "K", title: "ESG / CBAM" },
  { href: "/pdm", code: "L", title: "PdM / IoT" },
  { href: "/objects/Component", title: "객체 탐색" },
  { href: "/cq", title: "역량 질문" },
  { href: "/metrics", title: "지표 저장소" },
  { href: "/rules", title: "규칙 검증" },
];
const SEARCH_READERS: Reader[] = [
  { href: "/search", code: "A", title: "의미 검색" },
  { href: "/chat", code: "B", title: "대화형 에이전트" },
  { href: "/spec", code: "D", title: "스펙 매치" },
];
const DOCUMENT_READERS: Reader[] = [
  { href: "/cq", title: "역량 질문" },
  { href: "/metrics", title: "지표 저장소" },
  { href: "/chat", code: "B", title: "대화형 에이전트" },
];

const KIND: Record<string, { ko: string; href: string }> = {
  cq: { ko: "역량 질문", href: "/cq" },
  metric: { ko: "지표 정의", href: "/metrics" },
};
const CQ_STATUS: Record<string, string> = { draft: "초안", review: "검토 중", approved: "승인", retired: "폐기" };
const BACKEND: Record<string, string> = { postgres: "Aurora PostgreSQL", memory: "메모리" };

const koOf = (label: string, ko?: string | null) => ko ?? classMeta(label)?.ko ?? label;

/** A read with its own reason: the value, or a dash and why. */
function orReason(value: string, reason?: ProbeError | null): { value: string; note?: string } {
  return reason ? { value: "—", note: REASON[reason].short } : { value };
}

// ─── parts ──────────────────────────────────────────────────────────────────

function Figure({ label, value, note, name = false }: { label: string; value: string; note?: string; name?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className={name ? "mt-1 h-6 font-mono text-sm leading-6 text-ink-100 truncate" : "mt-1 h-6 font-mono text-lg leading-6 text-ink-100 truncate"} title={value}>
        {value}
      </dd>
      {note && <dd className="text-2xs leading-4 text-ink-400">{note}</dd>}
    </div>
  );
}

function Readers({ readers }: { readers: Reader[] }) {
  return (
    <div>
      <div className="label mb-2">이 저장소를 읽는 화면</div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {readers.map((r) => (
          <li key={r.href + r.title}>
            <Link href={r.href} className="inline-flex h-6 items-center gap-1 text-xs text-ink-400 hover:text-ink-100 transition-colors">
              {r.code && <span className="tag w-6 justify-center px-0">{r.code}</span>}
              {r.title}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StoreCard({
  id, name, role, state, sentence, reason, figures, readers,
}: {
  id: string;
  name: string;
  role: string;
  /** Set when the figures are not the live store's: a dataset count, the memory store. */
  state?: string;
  sentence: string;
  reason?: ProbeError | null;
  figures: { label: string; value: string; note?: string; name?: boolean }[];
  readers: Reader[];
}) {
  return (
    <article aria-labelledby={id} className="card p-4 flex flex-col gap-4 min-w-0">
      <div>
        <div className="flex items-center gap-2">
          <h2 id={id} className="text-sm font-medium text-ink-100">{name}</h2>
          <span className="text-xs text-ink-500">{role}</span>
          {state && <span className="badge badge-warn ml-auto">{state}</span>}
        </div>
        <p className="mt-2 text-sm leading-6 text-ink-400">{sentence}</p>
      </div>
      {reason && <ReasonNotice reason={reason} />}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {figures.map((f) => <Figure key={f.label} {...f} />)}
      </dl>
      <div className="mt-auto">
        <Readers readers={readers} />
      </div>
    </article>
  );
}

/** A count's share of its total: a thin bar and the figure. Neutral on purpose (hue
 *  belongs to the graph). Without a total there is no share to show. */
function Share({ value, total }: { value: number; total: number | null | undefined }) {
  if (total == null || total <= 0) return <span className="text-ink-500">—</span>;
  const pct = (value / total) * 100;
  const shown = value > 0 && pct < 0.1 ? "<0.1%" : `${pct.toFixed(1)}%`;
  return (
    <div className="flex items-center justify-end gap-2">
      <div className="h-1 w-24 rounded-sm bg-ink-800 overflow-hidden" aria-hidden>
        <div className="h-full bg-ink-400" style={{ width: `${value > 0 ? Math.max(pct, 1) : 0}%` }} />
      </div>
      <span className="w-12 text-right font-mono text-2xs text-ink-500">{shown}</span>
    </div>
  );
}

function Block({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="label">{title}</h3>
      {note && <p className="mt-1 text-xs leading-5 text-ink-500">{note}</p>}
      <div className="mt-2">{children}</div>
    </div>
  );
}

function Detail({
  id, title, links, children,
}: { id: string; title: string; links: Reader[]; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-4">
      <div className="h-9 flex items-center gap-4 border-b border-ink-700">
        <h2 id={id} className="text-sm font-medium text-ink-100">{title}</h2>
        <div className="ml-auto flex items-center gap-4">
          {links.map((l) => <Link key={l.href} href={l.href} className={LINK}>{l.title}</Link>)}
        </div>
      </div>
      {children}
    </section>
  );
}

function ClassName({ label, ko }: { label: string; ko?: string | null }) {
  return (
    <span className="inline-flex items-center gap-2">
      <DomainGlyph domain={domainOf(label)} />
      <span className="text-sm text-ink-100">{koOf(label, ko)}</span>
      <span className="font-mono text-2xs text-ink-500">{label}</span>
    </span>
  );
}

// ─── graph ──────────────────────────────────────────────────────────────────

function GraphDetail({ graph }: { graph: GraphContents }) {
  if (graph.error) return <ReasonNotice reason={graph.error} />;
  const classes = [...graph.classes].sort((a, b) => b.count - a.count);
  const relationships = [...graph.relationships].sort((a, b) => b.count - a.count);
  const entry = classes.filter((c) => c.entry).length;
  return (
    <>
      {graph.source === "dataset" && (
        <div role="status" className="notice notice-warn">
          Neptune에 질의하지 못해{graph.source_reason ? ` (${REASON[graph.source_reason].short})` : ""} 아래
          수치는 생성 데이터셋을 센 값입니다. 생성 데이터셋은 적재기가 그래프에 쓰는 레코드이며 실제
          그래프의 현재 건수와 다를 수 있습니다.
        </div>
      )}
      <Block
        title={`클래스별 노드 (${classes.length}개 클래스)`}
        note={`「진입」 표시가 있는 ${entry}개는 그래프 탐색을 시작하는 클래스이며 검색 인덱스에도 들어 있습니다. 클래스 이름을 누르면 그 클래스의 객체 목록으로 이동합니다.`}
      >
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">클래스별 노드 수</caption>
            <thead>
              <tr>
                <th className={TH}>클래스</th>
                <th className={TH}>구분</th>
                <th className={TH_NUM}>노드 수</th>
                <th className={TH_NUM}>비중</th>
                <th className={TH}>예시 ID</th>
              </tr>
            </thead>
            <tbody>
              {classes.map((c) => (
                <tr key={c.label} className="h-9 border-t border-ink-700">
                  <td className="px-4 whitespace-nowrap">
                    {c.ko == null ? (
                      <ClassName label={c.label} />
                    ) : (
                      <Link href={`/objects/${c.label}`} className="hover:underline underline-offset-4">
                        <ClassName label={c.label} ko={c.ko} />
                      </Link>
                    )}
                  </td>
                  <td className="px-4 whitespace-nowrap">
                    {c.entry && <span className="tag">진입</span>}
                    {c.ko == null && <span className="tag">레지스트리에 없음</span>}
                  </td>
                  <td className="px-4 text-right font-mono text-xs text-ink-100">{fmtCount(c.count)}</td>
                  <td className="px-4"><Share value={c.count} total={graph.nodes} /></td>
                  <td className="px-4">
                    {c.sample_id ? <span className="part-tag">{c.sample_id}</span> : <span className="text-ink-500">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
      <Block
        title={`관계 유형별 엣지 (${relationships.length}개 유형)`}
        note="출발 클래스와 도착 클래스는 온톨로지 레지스트리에 선언된 방향입니다."
      >
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">관계 유형별 엣지 수</caption>
            <thead>
              <tr>
                <th className={TH}>관계 유형</th>
                <th className={TH}>출발 클래스</th>
                <th className={TH}>도착 클래스</th>
                <th className={TH_NUM}>엣지 수</th>
                <th className={TH_NUM}>비중</th>
              </tr>
            </thead>
            <tbody>
              {relationships.map((r) => (
                <tr key={r.rel} className="h-9 border-t border-ink-700">
                  <td className="px-4 font-mono text-xs text-ink-100 whitespace-nowrap">{r.rel}</td>
                  <td className="px-4 text-xs text-ink-400 whitespace-nowrap">
                    {r.sources.length ? r.sources.map((s) => koOf(s)).join(", ") : "—"}
                  </td>
                  <td className="px-4 text-xs text-ink-400 whitespace-nowrap">
                    {r.targets.length ? r.targets.map((t) => koOf(t)).join(", ") : "—"}
                  </td>
                  <td className="px-4 text-right font-mono text-xs text-ink-100">{fmtCount(r.count)}</td>
                  <td className="px-4"><Share value={r.count} total={graph.edges} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
    </>
  );
}

// ─── search ─────────────────────────────────────────────────────────────────

function SearchDetail({ search }: { search: SearchContents }) {
  if (search.error) return <ReasonNotice reason={search.error} />;
  const v = search.vector;
  const facts: [string, string][] = [
    ["인덱스", search.index ?? "—"],
    ["문서 수", fmtCount(search.documents)],
    ["벡터 필드", v ? v.field : search.vector_error ? `— (${REASON[search.vector_error].short})` : "—"],
    ["벡터 차원", v?.dimension != null ? fmtCount(v.dimension) : "—"],
    ["색인 방식", v ? [v.method, v.space_type, v.engine].filter(Boolean).join(", ") || "—" : "—"],
  ];
  return (
    <>
      <dl className="card grid grid-cols-2 gap-x-4 gap-y-3 p-4 md:grid-cols-5">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-500">{label}</dt>
            <dd className="mt-1 font-mono text-xs leading-5 text-ink-100 truncate" title={value}>{value}</dd>
          </div>
        ))}
      </dl>
      <Block
        title={`클래스별 문서${search.classes.length ? ` (${search.classes.length}개 클래스)` : ""}`}
        note="진입 클래스의 노드마다 문서 하나를 색인합니다. 문서의 이름과 설명을 키워드와 벡터로 찾습니다."
      >
        {search.classes_error ? (
          <ReasonNotice reason={search.classes_error} />
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">클래스별 문서 수</caption>
              <thead>
                <tr>
                  <th className={TH}>클래스</th>
                  <th className={TH_NUM}>문서 수</th>
                  <th className={TH_NUM}>비중</th>
                </tr>
              </thead>
              <tbody>
                {search.classes.map((c) => (
                  <tr key={c.label} className="h-9 border-t border-ink-700">
                    <td className="px-4 whitespace-nowrap"><ClassName label={c.label} ko={c.ko} /></td>
                    <td className="px-4 text-right font-mono text-xs text-ink-100">{fmtCount(c.count)}</td>
                    <td className="px-4"><Share value={c.count} total={search.documents} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Block>
      <Block title="예시 문서" note="문서 수가 많은 클래스부터 하나씩, 5건까지 표시합니다. 벡터 값은 표시하지 않습니다.">
        {search.samples_error ? (
          <ReasonNotice reason={search.samples_error} />
        ) : search.samples.length === 0 ? (
          <p className="text-xs text-ink-500">표시할 문서가 없습니다.</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">검색 인덱스의 예시 문서</caption>
              <thead>
                <tr>
                  <th className={TH}>ID</th>
                  <th className={TH}>클래스</th>
                  <th className={TH}>이름</th>
                  <th className={TH}>본문</th>
                </tr>
              </thead>
              <tbody>
                {search.samples.map((s, i) => (
                  <tr key={`${s.id ?? ""}-${i}`} className="border-t border-ink-700 align-top">
                    <td className="px-4 py-2 whitespace-nowrap">
                      {s.id ? <span className="part-tag">{s.id}</span> : <span className="text-ink-500">—</span>}
                    </td>
                    <td className="px-4 py-2 text-xs leading-5 text-ink-400 whitespace-nowrap">
                      {s.label ? koOf(s.label) : "—"}
                    </td>
                    <td className="px-4 py-2 text-xs leading-5 text-ink-100">{s.name ?? "—"}</td>
                    <td className="px-4 py-2 text-xs leading-5 text-ink-400">{s.text ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Block>
    </>
  );
}

// ─── documents ──────────────────────────────────────────────────────────────

function DocumentDetail({ documents }: { documents: DocumentContents }) {
  if (documents.error) return <ReasonNotice reason={documents.error} />;
  const statuses = Object.entries(documents.cq_status);
  return (
    <>
      <StoreNotice store={documents.store ?? null} />
      <Block title="문서 종류" note="종류 이름을 누르면 그 정의를 작성하고 검증하는 화면으로 이동합니다.">
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">문서 종류별 건수</caption>
            <thead>
              <tr>
                <th className={TH}>종류</th>
                <th className={TH_NUM}>문서 수</th>
                <th className={TH_NUM}>비중</th>
              </tr>
            </thead>
            <tbody>
              {documents.kinds.map((k) => (
                <tr key={k.kind} className="h-9 border-t border-ink-700">
                  <td className="px-4 whitespace-nowrap">
                    {KIND[k.kind] ? (
                      <Link href={KIND[k.kind].href} className="text-sm text-ink-100 hover:underline underline-offset-4">
                        {KIND[k.kind].ko}
                      </Link>
                    ) : (
                      <span className="font-mono text-xs text-ink-100">{k.kind}</span>
                    )}
                  </td>
                  <td className="px-4 text-right font-mono text-xs text-ink-100">{fmtCount(k.count)}</td>
                  <td className="px-4"><Share value={k.count} total={documents.total} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
      {statuses.length > 0 && (
        <Block title="역량 질문의 검토 상태">
          <dl className="card grid grid-cols-2 gap-x-4 gap-y-3 p-4 md:grid-cols-4">
            {statuses.map(([status, count]) => (
              <div key={status}>
                <dt className="text-xs text-ink-500">{CQ_STATUS[status] ?? status}</dt>
                <dd className="mt-1 font-mono text-lg leading-6 text-ink-100">{fmtCount(count)}</dd>
              </div>
            ))}
          </dl>
        </Block>
      )}
      <Block title="최근에 바뀐 문서" note="수정 시각이 늦은 순서로 5건까지 표시합니다.">
        {documents.recent.length === 0 ? (
          <p className="text-xs text-ink-500">저장된 문서가 없습니다.</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">최근에 바뀐 문서</caption>
              <thead>
                <tr>
                  <th className={TH}>종류</th>
                  <th className={TH}>ID</th>
                  <th className={TH}>이름</th>
                  <th className={TH_NUM}>버전</th>
                  <th className={TH}>수정 시각</th>
                </tr>
              </thead>
              <tbody>
                {documents.recent.map((d) => (
                  <tr key={`${d.kind}:${d.id}`} className="h-9 border-t border-ink-700">
                    <td className="px-4 text-xs text-ink-400 whitespace-nowrap">{KIND[d.kind]?.ko ?? d.kind}</td>
                    <td className="px-4 font-mono text-xs text-ink-100 whitespace-nowrap">{d.id}</td>
                    <td className="px-4 text-xs text-ink-100">{d.name || "—"}</td>
                    <td className="px-4 text-right font-mono text-xs text-ink-400">{d.version != null ? `v${d.version}` : "—"}</td>
                    <td className="px-4 font-mono text-xs text-ink-400 whitespace-nowrap">{fmtLocal(d.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Block>
    </>
  );
}

// ─── the page ───────────────────────────────────────────────────────────────

export function StoresView() {
  const [data, setData] = useState<StoreContents | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  async function load() {
    setLoading(true); setError(null);
    try { setData(await opsStores()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { load(); }, []);
  if (loading && !data) return <p className="text-sm text-ink-400">로딩 중…</p>;
  if (!data) {
    // First load failed — keep the retry reachable instead of a dead-end error.
    return (
      <div className="space-y-3">
        <RefreshButton onClick={load} loading={loading} />
        {error && <ErrorBox msg={error} />}
      </div>
    );
  }
  const { graph, search, documents } = data;
  const kindCount = (kind: string) => documents.kinds.find((k) => k.kind === kind)?.count;
  return (
    <div className="space-y-8">
      <div className="max-w-3xl space-y-2 text-sm leading-6 text-ink-400">
        <p>
          이 데모는 데이터를 세 곳에 저장합니다. Neptune(지식 그래프), OpenSearch Serverless(검색 인덱스),
          Aurora PostgreSQL(문서 저장소)입니다.
        </p>
        <p>
          의미 검색과 대화형 에이전트는 검색 인덱스에서 이름으로 노드를 찾고 그 ID로 그래프를 조회합니다. 요청이
          세 저장소를 거치는 순서는{" "}
          <Link href="/ops/architecture" className="text-accent-300 hover:text-accent-200">아키텍처와 동작 방식</Link>
          에 있습니다.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex items-center gap-3 flex-wrap">
          <RefreshButton onClick={load} loading={loading} />
          <span className="font-mono text-2xs text-ink-500">확인 시각 {fmtLocal(data.checked_at)}</span>
          <span className="text-xs text-ink-500">
            API가 조회 결과를 {data.cache_ttl_s}초 동안 보관하므로 그 안의 새로고침은 같은 시각을 표시합니다
          </span>
        </div>
        {error && <ErrorBox msg={error} />}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <StoreCard
          id="store-card-graph"
          name="Neptune"
          role="지식 그래프"
          state={graph.source === "dataset" ? "생성 데이터셋 기준" : undefined}
          sentence="제품, 부품, 협력사, 공장, 표준 같은 제조 데이터를 노드로 저장하고 그 사이의 관계(무엇이 어디에 들어가고 누가 공급하는지)를 엣지로 저장합니다."
          reason={graph.error}
          figures={[
            { label: "노드", value: fmtCount(graph.nodes) },
            { label: "엣지", value: fmtCount(graph.edges) },
            { label: "노드가 있는 클래스", value: graph.error ? "—" : fmtCount(graph.classes.filter((c) => c.count > 0).length) },
            { label: "엣지가 있는 관계 유형", value: graph.error ? "—" : fmtCount(graph.relationships.filter((r) => r.count > 0).length) },
          ]}
          readers={GRAPH_READERS}
        />
        <StoreCard
          id="store-card-search"
          name="OpenSearch Serverless"
          role="검색 인덱스"
          sentence="그래프 탐색을 시작하는 클래스의 노드마다 문서 하나를 두고 그 이름과 설명을 키워드와 벡터로 찾습니다. 여기서 찾은 ID로 그래프를 조회합니다."
          reason={search.error}
          figures={[
            { label: "인덱스", value: search.index ?? "—", name: true },
            { label: "문서", value: fmtCount(search.documents) },
            { label: "클래스", ...(search.error ? { value: "—" } : orReason(fmtCount(search.classes.length), search.classes_error)) },
            {
              label: "벡터 차원",
              ...(search.error ? { value: "—" } : orReason(fmtCount(search.vector?.dimension), search.vector_error)),
            },
          ]}
          readers={SEARCH_READERS}
        />
        <StoreCard
          id="store-card-documents"
          name="Aurora PostgreSQL"
          role="문서 저장소"
          state={documents.store === "memory" ? "메모리로 동작 중" : undefined}
          sentence="사람이 작성하고 검토하는 정의를 저장합니다. 그래프가 답해야 하는 역량 질문과 KPI 계산식인 지표 정의가 여기에 있습니다."
          reason={documents.error}
          figures={[
            { label: "저장 위치", value: documents.store ? BACKEND[documents.store] : "—", name: true },
            { label: "문서", value: fmtCount(documents.total) },
            { label: "역량 질문", value: fmtCount(kindCount("cq")) },
            { label: "지표 정의", value: fmtCount(kindCount("metric")) },
          ]}
          readers={DOCUMENT_READERS}
        />
      </div>

      <Detail
        id="store-graph"
        title="Neptune 지식 그래프"
        links={[{ href: "/schema", title: "스키마 그래프 보기" }, { href: "/rules", title: "규칙 검증 보기" }]}
      >
        <GraphDetail graph={graph} />
      </Detail>
      <Detail id="store-search" title="OpenSearch Serverless 검색 인덱스" links={[{ href: "/search", title: "의미 검색 열기" }]}>
        <SearchDetail search={search} />
      </Detail>
      <Detail
        id="store-documents"
        title="Aurora PostgreSQL 문서 저장소"
        links={[{ href: "/cq", title: "역량 질문 열기" }, { href: "/metrics", title: "지표 저장소 열기" }]}
      >
        <DocumentDetail documents={documents} />
      </Detail>
    </div>
  );
}
