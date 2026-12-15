"use client";

// Competency questions (CQ) — the define → share → verify cycle on one screen.
// A CQ is a question the ontology must be able to answer, a read-only query that
// answers it, and an expectation about the result. Its link to the ontology is
// read out of the query (the `check` the API returns), never typed in by hand.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Play, Plus, Trash2, Wand2 } from "lucide-react";
import {
  cqApi,
  type CqCoverage, type CqDoc, type CqExpectation, type CqInput, type CqRunAll, type CqRunStatus,
  type CqStatus, type CqSuggestion, type Scalar, type StoreBackend,
} from "@/lib/api-client";
import { cypherParams, failureOf, fmtTime, splitList, type Failure } from "@/lib/definitions";
import { CQ_COMMENT_MAX, CQ_CYPHER_MAX, CQ_NOTE_MAX, CQ_QUESTION_MAX } from "@/lib/input-limits";
import { classMeta } from "@/lib/ontology-meta";
import type { Persona } from "@/lib/types";
import { useLatestRequest } from "@/lib/use-latest-request";
import { PageHeader } from "@/components/PageHeader";
import { StoreNotice } from "@/components/StoreNotice";
import { OntologyCheck, ProblemList } from "@/components/OntologyCheck";

const NEW = "__new__";
const MAX_GAPS = 12;
// The API keeps 20 runs per question; the page opens on the latest few.
const RUNS_SHOWN = 3;
// A verification reads at most 100 rows, so "N행 이하" can only be told apart below
// that: the API refuses max_rows above 99 (min_rows goes to 100).
const MAX_ROWS = 100;
const valueCap = (kind: CqExpectation["kind"]) => (kind === "max_rows" ? MAX_ROWS - 1 : MAX_ROWS);

/** The expectation value as typed, held to what the kind allows. */
function capValue(kind: CqExpectation["kind"], value: string): string {
  const n = Number(value);
  return value.trim() !== "" && Number.isFinite(n) && n > valueCap(kind) ? String(valueCap(kind)) : value;
}

const STATUS: Record<CqStatus, { label: string; badge: string; into: string }> = {
  draft: { label: "초안", badge: "badge", into: "초안으로" },
  review: { label: "검토 중", badge: "badge badge-warn", into: "검토 중으로" },
  approved: { label: "승인", badge: "badge badge-ok", into: "승인으로" },
  retired: { label: "폐기", badge: "badge", into: "폐기로" },
};
const RUN: Record<CqRunStatus, { label: string; badge: string }> = {
  pass: { label: "검증 통과", badge: "badge badge-ok" },
  fail: { label: "검증 실패", badge: "badge badge-bad" },
  skipped: { label: "검증 건너뜀", badge: "badge" },
  error: { label: "검증 오류", badge: "badge badge-bad" },
};
const NEXT: Record<CqStatus, { to: CqStatus; label: string }[]> = {
  draft: [{ to: "review", label: "검토 요청" }, { to: "retired", label: "폐기" }],
  review: [
    { to: "approved", label: "승인" },
    { to: "draft", label: "초안으로 되돌리기" },
    { to: "retired", label: "폐기" },
  ],
  approved: [{ to: "review", label: "재검토" }, { to: "retired", label: "폐기" }],
  retired: [{ to: "draft", label: "초안으로 복원" }],
};
const PERSONAS: { id: Persona; label: string }[] = [
  { id: "buyer", label: "Buyer 구매" },
  { id: "engineer", label: "Engineer R&D" },
  { id: "quality", label: "Quality 품질" },
  { id: "scm", label: "SCM 공급망" },
  { id: "plant", label: "Plant 생산" },
];
const EXPECT: Record<CqExpectation["kind"], string> = {
  min_rows: "결과가 N행 이상",
  max_rows: "결과가 N행 이하",
  contains: "결과에 값 포함",
};
const STAGE = { ontology: "온톨로지 단계", data: "데이터 단계" } as const;

interface ParamDraft { value: string; numeric: boolean }
interface Draft {
  question: string;
  persona: string;
  cypher: string;
  params: Record<string, ParamDraft>;
  kind: CqExpectation["kind"];
  value: string;
  text: string;
  gaps: string;
}

const EMPTY: Draft = {
  question: "", persona: "", cypher: "", params: {}, kind: "min_rows", value: "1", text: "", gaps: "",
};

const paramDrafts = (params: Record<string, Scalar> | undefined): Record<string, ParamDraft> =>
  Object.fromEntries(
    Object.entries(params ?? {}).map(([k, v]) => [k, { value: String(v), numeric: typeof v === "number" }]),
  );

function draftOf(doc: CqDoc): Draft {
  return {
    question: doc.question,
    persona: doc.persona ?? "",
    cypher: doc.cypher ?? "",
    params: paramDrafts(doc.params),
    kind: doc.expectation?.kind ?? "min_rows",
    value: String(doc.expectation?.value ?? 1),
    text: doc.expectation?.text ?? "",
    gaps: (doc.gaps ?? []).join(", "),
  };
}

/** What is sent: one value per `$name` the query uses (the API refuses both a
 *  missing and an unused one), numbers where the row says so. */
function inputOf(d: Draft): CqInput {
  const params: Record<string, Scalar> = {};
  for (const name of cypherParams(d.cypher)) {
    const p = d.params[name];
    const raw = (p?.value ?? "").trim();
    params[name] = p?.numeric && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw;
  }
  const n = Math.trunc(Number(d.value));
  return {
    question: d.question.trim(),
    persona: d.persona || null,
    cypher: d.cypher,
    params,
    expectation: {
      kind: d.kind,
      value: Number.isFinite(n) ? Math.min(valueCap(d.kind), Math.max(0, n)) : 0,
      text: d.text.trim(),
    },
    gaps: splitList(d.gaps, MAX_GAPS),
  };
}

type Busy = "save" | "suggest" | "run" | "runAll" | "status" | "comment" | "delete";

// The two figures of this page's cycle. Each file under public/figures/ is a copy of
// the dark PNG in docs/images/ (the docker context leaves docs/ out);
// tests/integration/test_web_figures.py fails when a copy differs from its source.
const FIGURE_PX = { width: 3840, height: 2160 };
const FIGURES = [
  {
    src: "/figures/cq-cycle-ko-dark.png",
    title: "CQ 사이클",
    caption: "질문 한 건이 정의, 저장, 공유, 온톨로지 단계 검증, 데이터 단계 검증, 회귀 검증을 거치는 경로",
    alt: "CQ 사이클의 상세 아키텍처. 브라우저 요청이 CloudFront와 ALB를 지나 api 서비스에 도착하고, api 서비스는 정의, 공유, 온톨로지 단계 검증, 데이터 단계 검증, 회귀와 커버리지 순서로 Aurora PostgreSQL과 Neptune을 사용한다",
  },
  {
    src: "/figures/cq-ontology-link-ko-dark.png",
    title: "CQ와 온톨로지 연결",
    caption: "질문에서 클래스와 관계를 제안하고, 저장한 검증 질의에서 연결을 읽어 커버리지를 집계하는 경로",
    alt: "CQ와 온톨로지 연결의 상세 아키텍처. api 서비스가 질문을 검사하고 클래스와 관계를 제안한 뒤 레지스트리와 대조하고, 저장한 검증 질의에서 연결을 추출해 커버리지를 집계한다",
  },
] as const;

/** Closed until asked for, so the register and the editor stay on the first screen. */
function Figures() {
  return (
    <details className="group card" data-testid="cq-figures">
      <summary className="flex h-10 cursor-pointer list-none items-center gap-2 overflow-hidden px-4">
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-500 group-open:rotate-90" strokeWidth={1.5} aria-hidden />
        <span className="shrink-0 whitespace-nowrap text-sm font-medium text-ink-100">그림으로 보기</span>
        <span className="min-w-0 truncate text-xs text-ink-500">CQ 사이클, CQ와 온톨로지 연결</span>
      </summary>
      <div className="grid gap-4 px-4 pb-4 lg:grid-cols-2">
        {FIGURES.map((f) => (
          <figure key={f.src} className="space-y-2">
            <a
              href={f.src}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${f.title} 그림을 새 탭에서 크게 보기`}
              className="block overflow-hidden rounded-md border border-ink-700 transition-colors hover:border-ink-500"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={f.src} alt={f.alt} {...FIGURE_PX} loading="lazy" decoding="async" className="block h-auto w-full" />
            </a>
            <figcaption className="text-xs leading-5 text-ink-400">
              <span className="text-ink-100">{f.title}</span>
              <span className="ml-2">{f.caption}</span>
            </figcaption>
          </figure>
        ))}
      </div>
    </details>
  );
}

function Coverage({ coverage }: { coverage: CqCoverage }) {
  const uncovered = coverage.classes.filter((c) => c.cqs.length === 0);
  return (
    <section className="card p-4 space-y-3" aria-label="온톨로지 커버리지">
      <div>
        <h2 className="text-sm font-medium text-ink-100">온톨로지 커버리지</h2>
        <p className="mt-1 text-xs text-ink-500">폐기하지 않은 CQ {coverage.cq_count}건의 검증 질의가 쓰는 이름</p>
      </div>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="label">클래스</dt>
          <dd className="mt-1 font-mono text-lg text-ink-100">
            {coverage.classes_covered}
            <span className="text-sm text-ink-500"> / {coverage.classes_total}</span>
          </dd>
        </div>
        <div>
          <dt className="label">관계</dt>
          <dd className="mt-1 font-mono text-lg text-ink-100">
            {coverage.relations_covered}
            <span className="text-sm text-ink-500"> / {coverage.relations_total}</span>
          </dd>
        </div>
      </dl>
      {uncovered.length > 0 && (
        <div>
          <div className="label">CQ가 없는 클래스 {uncovered.length}개</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {uncovered.map((c) => <span key={c.label} className="tag" title={c.label}>{c.ko}</span>)}
          </div>
        </div>
      )}
      <div>
        <div className="label">온톨로지에 없는 개념 {coverage.gaps.length}개</div>
        {coverage.gaps.length === 0 ? (
          <p className="mt-1 text-xs text-ink-500">CQ가 요구하는 개념이 모두 온톨로지에 있습니다</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {coverage.gaps.map((g) => (
              <li key={g.name} className="flex items-baseline gap-2 text-xs">
                <span className="text-warn">{g.name}</span>
                <span className="font-mono text-2xs text-ink-500">{g.cqs.join(", ")}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Suggestion({ suggestion, onApply }: { suggestion: CqSuggestion; onApply: () => void }) {
  return (
    <div className="rounded-md border border-ink-700 bg-ink-950 p-3 space-y-3" data-testid="cq-suggestion">
      <div className="flex flex-wrap items-center gap-2">
        <span className="tag">{suggestion.source === "model" ? "모델 제안" : "규칙 기반 제안"}</span>
        <span className="text-xs text-ink-500">
          제안은 초안입니다. 적용해도 저장되지 않으며 검토한 뒤 저장하세요
        </span>
      </div>
      {suggestion.guardrail_blocked && (
        <p role="status" className="notice notice-warn">
          가드레일이 질문을 차단해 모델을 호출하지 않았습니다. 규칙 기반 제안입니다
        </p>
      )}

      <div>
        <div className="label">엔티티 (클래스) {suggestion.classes.length}개</div>
        {suggestion.classes.length === 0 ? (
          <p className="mt-1 text-xs text-ink-500">이 질문에 맞는 클래스를 찾지 못했습니다</p>
        ) : (
          <ul className="mt-1.5 space-y-1.5">
            {suggestion.classes.map((c) => (
              <li key={c.label} className="flex flex-wrap items-baseline gap-2 text-xs">
                <span className="tag">{c.ko || classMeta(c.label)?.ko || c.label} · {c.label}</span>
                {suggestion.entry_class === c.label && <span className="badge badge-ok">진입 노드</span>}
                {c.reason && <span className="min-w-0 text-ink-400">{c.reason}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>

      {suggestion.relations.length > 0 && (
        <div>
          <div className="label">관계 {suggestion.relations.length}개</div>
          <ul className="mt-1.5 space-y-1 font-mono text-xs text-ink-100">
            {suggestion.relations.map((r, i) => (
              <li key={i} className="break-all">({r.src})-[:{r.rel}]-&gt;({r.dst})</li>
            ))}
          </ul>
        </div>
      )}

      {suggestion.gaps.length > 0 && (
        <div>
          <div className="label">온톨로지에 없는 개념</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {suggestion.gaps.map((g) => <span key={g} className="badge badge-warn">{g}</span>)}
          </div>
        </div>
      )}

      {suggestion.cypher ? (
        <div>
          <div className="label">검증 질의 초안</div>
          <pre className="mt-1.5 max-h-56 overflow-auto rounded-md border border-ink-700 bg-ink-975 p-3 font-mono text-xs leading-5 text-ink-100 whitespace-pre-wrap break-words">
            {suggestion.cypher}
          </pre>
        </div>
      ) : (
        <p className="text-xs text-ink-500">검증 질의 초안을 만들지 못했습니다. 위 클래스와 관계를 참고해 직접 작성하세요</p>
      )}

      <button type="button" className="btn btn-secondary btn-sm" onClick={onApply}>
        초안을 편집기에 적용
      </button>
    </div>
  );
}

export default function CqPage() {
  const [cqs, setCqs] = useState<CqDoc[] | null>(null);
  const [store, setStore] = useState<StoreBackend | null>(null);
  const [coverage, setCoverage] = useState<CqCoverage | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | CqStatus>("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [failure, setFailure] = useState<(Failure & { at: Busy }) | null>(null);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [suggestion, setSuggestion] = useState<CqSuggestion | null>(null);
  const [applied, setApplied] = useState(false);
  const [runAll, setRunAll] = useState<CqRunAll | null>(null);
  const [note, setNote] = useState("");
  const [comment, setComment] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [allRuns, setAllRuns] = useState(false);
  const beginLoad = useLatestRequest();
  const beginAction = useLatestRequest();
  const beginCoverage = useLatestRequest();

  const current = useMemo(
    () => (selected && selected !== NEW ? cqs?.find((c) => c.id === selected) ?? null : null),
    [cqs, selected],
  );
  const isNew = selected === NEW;
  const runs = current?.runs ?? [];
  const dirty = isNew
    || (current !== null && JSON.stringify(inputOf(draft)) !== JSON.stringify(inputOf(draftOf(current))));
  const paramNames = useMemo(() => cypherParams(draft.cypher), [draft.cypher]);
  const shown = useMemo(
    () => (cqs ?? []).filter((c) => filter === "all" || c.status === filter),
    [cqs, filter],
  );

  const open = useCallback((doc: CqDoc | null) => {
    setSelected(doc ? doc.id : NEW);
    setDraft(doc ? draftOf(doc) : EMPTY);
    setFailure(null);
    setSuggestion(null);
    setApplied(false);
    setNote("");
    setComment("");
    setConfirmDelete(false);
    setAllRuns(false);
  }, []);

  /** Coverage is derived from every CQ, so it is read again after anything that changes one. */
  const refreshCoverage = useCallback(async () => {
    const isCurrent = beginCoverage();
    try {
      const body = await cqApi.coverage();
      if (isCurrent()) setCoverage(body);
    } catch {
      if (isCurrent()) setCoverage(null);
    }
  }, [beginCoverage]);

  // Load on mount and again on a reload (`attempt`); the open question stays open if it still exists.
  const [attempt, setAttempt] = useState(0);
  const keep = useRef<string | null>(null);
  useEffect(() => {
    const isCurrent = beginLoad();
    cqApi.list().then(
      (body) => {
        if (!isCurrent()) return;
        setLoadError(null);
        setCqs(body.cqs);
        setStore(body.store);
        open(body.cqs.find((c) => c.id === keep.current) ?? body.cqs[0] ?? null);
        void refreshCoverage();
      },
      (e) => {
        if (!isCurrent()) return;
        setLoadError(`역량 질문을 불러오지 못했습니다: ${failureOf(e).message}`);
      },
    );
  }, [attempt, beginLoad, open, refreshCoverage]);

  function reload() {
    keep.current = selected;
    setAttempt((n) => n + 1);
  }

  const patch = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const patchParam = (name: string, change: Partial<ParamDraft>) =>
    setDraft((d) => ({
      ...d,
      params: { ...d.params, [name]: { ...(d.params[name] ?? { value: "", numeric: false }), ...change } },
    }));

  /** Put a returned CQ into the register without touching what is being typed. */
  const replace = (doc: CqDoc) =>
    setCqs((list) => (list ?? []).map((c) => (c.id === doc.id ? doc : c)));

  /** Runs one API action; `done` is skipped when a newer action started meanwhile. */
  async function act<T>(kind: Busy, call: () => Promise<T>, done: (result: T) => void) {
    const isCurrent = beginAction();
    setBusy(kind);
    setFailure(null);
    try {
      const result = await call();
      if (!isCurrent()) return;
      done(result);
    } catch (e) {
      if (!isCurrent()) return;
      setFailure({ ...failureOf(e), at: kind });
    } finally {
      if (isCurrent()) setBusy(null);
    }
  }

  const suggest = () =>
    act("suggest", () => cqApi.suggest(draft.question.trim(), draft.persona || null), (s) => {
      setSuggestion(s);
      setApplied(false);
    });

  /** Fills the editor from the suggestion. Nothing is sent: saving stays a separate, deliberate step. */
  function applySuggestion() {
    if (!suggestion) return;
    patch({
      cypher: suggestion.cypher,
      params: paramDrafts(suggestion.params),
      gaps: splitList([draft.gaps, ...suggestion.gaps].join(","), MAX_GAPS).join(", "),
    });
    setApplied(true);
  }

  const save = () =>
    act(
      "save",
      () => (isNew
        ? cqApi.create(inputOf(draft))
        : cqApi.update(current!.id, { ...inputOf(draft), version: current!.version })),
      (saved) => {
        setCqs((list) => {
          const rest = (list ?? []).filter((c) => c.id !== saved.id);
          return [...rest, saved].sort((a, b) => a.id.localeCompare(b.id));
        });
        setSelected(saved.id);
        setDraft(draftOf(saved));
        setApplied(false);
        void refreshCoverage();
      },
    );

  const verify = () => act("run", () => cqApi.run(current!.id), replace);

  const verifyAll = () =>
    act("runAll", () => cqApi.runAll(), (result) => {
      setRunAll(result);
      const byId = new Map(result.cqs.map((c) => [c.id, c]));
      setCqs((list) => (list ?? []).map((c) => byId.get(c.id) ?? c));
    });

  const move = (to: CqStatus) =>
    act("status", () => cqApi.setStatus(current!.id, to, note.trim()), (doc) => {
      replace(doc);
      setNote("");
      void refreshCoverage();
    });

  const addComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!current || !comment.trim()) return;
    void act("comment", () => cqApi.comment(current.id, comment.trim()), (doc) => {
      replace(doc);
      setComment("");
    });
  };

  const remove = () =>
    act("delete", () => cqApi.remove(current!.id), () => {
      const rest = (cqs ?? []).filter((c) => c.id !== current!.id);
      setCqs(rest);
      open(rest[0] ?? null);
      void refreshCoverage();
    });

  /** The failure of the last action, shown next to the control that caused it. */
  function failed(...kinds: Busy[]) {
    if (!failure || !kinds.includes(failure.at)) return null;
    return (
      <>
        <ProblemList title={failure.message} problems={failure.problems} />
        {failure.conflict && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={reload}>
            다시 불러오기
          </button>
        )}
      </>
    );
  }

  const counts = useMemo(() => {
    const out: Record<CqStatus, number> = { draft: 0, review: 0, approved: 0, retired: 0 };
    for (const c of cqs ?? []) out[c.status] += 1;
    return out;
  }, [cqs]);

  return (
    <div className="min-h-screen flex flex-col">
      <PageHeader
        title="역량 질문 (CQ)"
        meta={cqs === null
          ? "온톨로지가 답해야 하는 질문의 정의, 공유, 검증"
          : `질문 ${cqs.length}건, 승인 ${counts.approved}건 (저장소: ${store === "postgres" ? "Aurora PostgreSQL" : "메모리"})`}
      />
      <div className="flex-1 mx-auto w-full max-w-7xl px-6 py-6 pb-20 space-y-6">
        <p className="max-w-3xl text-sm leading-6 text-ink-400">
          역량 질문(Competency Question)은 온톨로지가 답해야 하는 업무 질문입니다. 질문마다 읽기 전용 검증 질의와
          기대 결과를 두고, 질의가 쓰는 클래스와 관계를 온톨로지 레지스트리와 대조합니다. 온톨로지를 바꾼 뒤에는
          전체 검증으로 실패하는 질문을 찾습니다.
        </p>

        <Figures />

        <StoreNotice store={store} />

        {loadError && (
          <div role="alert" className="notice notice-bad flex items-center justify-between gap-3">
            <span>{loadError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={reload}>다시 시도</button>
          </div>
        )}
        {cqs === null && !loadError && <p className="text-sm text-ink-500">역량 질문을 불러오는 중</p>}

        {cqs !== null && (
          <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
            {/* ── register ── */}
            <aside className="space-y-4">
              <div className="flex items-center gap-2">
                <select
                  aria-label="상태 필터"
                  className="field min-w-0 flex-1"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value as "all" | CqStatus)}
                >
                  <option value="all">전체 {cqs.length}건</option>
                  {(Object.keys(STATUS) as CqStatus[]).map((s) => (
                    <option key={s} value={s}>{STATUS[s].label} {counts[s]}건</option>
                  ))}
                </select>
                <button type="button" className="btn btn-secondary" onClick={() => open(null)}>
                  <Plus strokeWidth={1.5} />
                  새 질문
                </button>
              </div>

              <ul className="card max-h-[32rem] overflow-y-auto p-1 space-y-0.5" aria-label="역량 질문 목록">
                {shown.length === 0 && <li className="px-3 py-3 text-xs text-ink-500">이 상태의 질문이 없습니다</li>}
                {shown.map((c) => {
                  const active = c.id === selected;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => open(c)}
                        aria-current={active ? "true" : undefined}
                        className={[
                          "w-full rounded-md px-3 py-2 text-left transition-colors",
                          active ? "bg-ink-800 shadow-[inset_0_1px_0_rgb(255_255_255/0.05)]" : "hover:bg-ink-800/60",
                        ].join(" ")}
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-2xs text-ink-500">{c.id}</span>
                          <span className={STATUS[c.status].badge}>{STATUS[c.status].label}</span>
                          {c.last_run
                            ? <span className={RUN[c.last_run.status].badge}>{RUN[c.last_run.status].label}</span>
                            : <span className="text-2xs text-ink-500">미검증</span>}
                        </span>
                        <span className={`mt-1 line-clamp-2 text-sm leading-5 text-ink-100 ${active ? "font-medium" : ""}`}>
                          {c.question}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="card p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-medium text-ink-100">전체 검증</h2>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy !== null} onClick={verifyAll}>
                    <Play strokeWidth={1.5} />
                    {busy === "runAll" ? "검증 중" : "전체 검증"}
                  </button>
                </div>
                {failed("runAll")}
                {runAll ? (
                  <p role="status" className="font-mono text-xs text-ink-100">
                    {runAll.total}건 중 통과 {runAll.pass}, 실패 {runAll.fail}, 건너뜀 {runAll.skipped}, 오류 {runAll.error}
                  </p>
                ) : (
                  <p className="text-xs text-ink-500">폐기하지 않은 질문을 모두 다시 검증합니다. 온톨로지나 데이터를 바꾼 뒤 실행하세요</p>
                )}
              </div>

              {coverage && <Coverage coverage={coverage} />}
            </aside>

            {/* ── one CQ ── */}
            {selected === null ? (
              <p className="text-sm text-ink-500">등록된 질문이 없습니다. 새 질문을 만드세요</p>
            ) : (
              <div className="@container min-w-0 space-y-6">
                {/* 1. define */}
                <section className="card p-4 space-y-4" aria-label="질문 정의">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-medium text-ink-100">1. 정의</h2>
                    {current ? (
                      <>
                        <span className="font-mono text-2xs text-ink-500">{current.id} · v{current.version}</span>
                        <span className={STATUS[current.status].badge}>{STATUS[current.status].label}</span>
                        {current.builtin && <span className="tag">기본 제공</span>}
                        {current.author && current.author !== "system" && <span className="text-xs text-ink-500">{current.author}</span>}
                      </>
                    ) : (
                      <span className="text-xs text-ink-500">새 질문 (저장하면 id가 붙고 초안 상태로 시작)</span>
                    )}
                    {dirty && !isNew && <span className="badge badge-warn">저장하지 않은 변경</span>}
                  </div>

                  <div className="grid gap-3 @xl:grid-cols-[minmax(0,1fr)_12rem]">
                    <label className="block">
                      <span className="label">질문</span>
                      <textarea
                        className="field mt-1"
                        rows={2}
                        value={draft.question}
                        maxLength={CQ_QUESTION_MAX}
                        placeholder="예: 단일 공급사에만 의존하는 부품은 무엇인가"
                        onChange={(e) => patch({ question: e.target.value })}
                      />
                    </label>
                    <label className="block">
                      <span className="label">페르소나</span>
                      <select className="field mt-1" value={draft.persona} onChange={(e) => patch({ persona: e.target.value })}>
                        <option value="">지정 안 함</option>
                        {PERSONAS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busy !== null || !draft.question.trim()}
                      onClick={suggest}
                    >
                      <Wand2 strokeWidth={1.5} />
                      {busy === "suggest" ? "제안을 만드는 중" : "온톨로지 연결 제안"}
                    </button>
                    <span className="text-xs text-ink-500">
                      질문에서 엔티티와 관계, 온톨로지에 없는 개념, 검증 질의 초안을 뽑습니다
                    </span>
                  </div>
                  {suggestion && <Suggestion suggestion={suggestion} onApply={applySuggestion} />}
                  {applied && (
                    <p role="status" className="notice">초안을 편집기에 적용했습니다. 아직 저장하지 않았습니다</p>
                  )}

                  <label className="block">
                    <span className="label">검증 질의 (읽기 전용 Cypher, 비워 두면 초안으로만 저장)</span>
                    <textarea
                      aria-label="검증 질의"
                      className="field mt-1 font-mono text-xs leading-5"
                      rows={7}
                      spellCheck={false}
                      value={draft.cypher}
                      maxLength={CQ_CYPHER_MAX}
                      onChange={(e) => patch({ cypher: e.target.value })}
                    />
                  </label>

                  {paramNames.length > 0 && (
                    <div>
                      <div className="label">매개변수 값 (검증할 때 쓰는 값)</div>
                      <ul className="mt-1.5 max-w-2xl space-y-2">
                        {paramNames.map((name) => {
                          const p = draft.params[name] ?? { value: "", numeric: false };
                          return (
                            <li
                              key={name}
                              className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-2 @md:grid-cols-[7rem_minmax(0,1fr)_5rem]"
                            >
                              <span className="col-span-2 truncate font-mono text-xs text-ink-400 @md:col-span-1" title={`$${name}`}>${name}</span>
                              <input
                                aria-label={`$${name} 값`}
                                className="field min-w-0 font-mono text-xs"
                                value={p.value}
                                maxLength={200}
                                onChange={(e) => patchParam(name, { value: e.target.value })}
                              />
                              <select
                                aria-label={`$${name} 형식`}
                                className="field"
                                value={p.numeric ? "number" : "string"}
                                onChange={(e) => patchParam(name, { numeric: e.target.value === "number" })}
                              >
                                <option value="string">문자</option>
                                <option value="number">숫자</option>
                              </select>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  <div className="grid gap-3 @2xl:grid-cols-[14rem_10rem_minmax(0,1fr)]">
                    <label className="block">
                      <span className="label">기대 결과</span>
                      <select
                        className="field mt-1"
                        value={draft.kind}
                        onChange={(e) => {
                          const kind = e.target.value as CqExpectation["kind"];
                          patch({ kind, value: capValue(kind, draft.value) });
                        }}
                      >
                        {(Object.keys(EXPECT) as CqExpectation["kind"][]).map((k) => (
                          <option key={k} value={k}>{EXPECT[k]}</option>
                        ))}
                      </select>
                    </label>
                    {draft.kind === "contains" ? (
                      <label className="block @2xl:col-span-2">
                        <span className="label">찾을 문자열</span>
                        <input
                          className="field mt-1"
                          value={draft.text}
                          maxLength={200}
                          onChange={(e) => patch({ text: e.target.value })}
                        />
                      </label>
                    ) : (
                      <label className="block">
                        <span className="label">N (0~{valueCap(draft.kind)})</span>
                        <input
                          type="number"
                          aria-label="기대 행 수"
                          min={0}
                          max={valueCap(draft.kind)}
                          className="field mt-1 font-mono"
                          value={draft.value}
                          onChange={(e) => patch({ value: capValue(draft.kind, e.target.value) })}
                        />
                      </label>
                    )}
                    <label className={`block ${draft.kind === "contains" ? "@2xl:col-span-3" : ""}`}>
                      <span className="label">온톨로지에 없는 개념 (쉼표로 구분)</span>
                      <input
                        aria-label="온톨로지에 없는 개념"
                        className="field mt-1"
                        value={draft.gaps}
                        placeholder="예: 재고, 창고"
                        onChange={(e) => patch({ gaps: e.target.value })}
                      />
                    </label>
                  </div>

                  {failed("save", "suggest", "delete")}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy !== null || !dirty || !draft.question.trim()}
                      onClick={save}
                    >
                      {busy === "save" ? "저장 중" : "저장"}
                    </button>
                    {current?.status === "approved" && dirty && (
                      <span className="text-xs text-warn">승인된 질문의 내용을 바꾸면 검토 중으로 돌아갑니다</span>
                    )}
                    <div className="flex-1" />
                    {/* A seeded CQ is written once and shared: the API refuses to delete it. */}
                    {current?.builtin && (
                      <span className="text-xs text-ink-500">기본 제공 질문은 삭제하지 않고 폐기합니다</span>
                    )}
                    {current && !current.builtin && !confirmDelete && (
                      <button type="button" className="btn btn-ghost" disabled={busy !== null} onClick={() => setConfirmDelete(true)}>
                        <Trash2 strokeWidth={1.5} />
                        삭제
                      </button>
                    )}
                    {current && !current.builtin && confirmDelete && (
                      <>
                        <span className="text-xs text-ink-400">{current.id}을 삭제합니다. 되돌릴 수 없습니다</span>
                        <button type="button" className="btn btn-danger" disabled={busy !== null} onClick={remove}>
                          {busy === "delete" ? "삭제 중" : "삭제 확인"}
                        </button>
                        <button type="button" className="btn btn-ghost" onClick={() => setConfirmDelete(false)}>취소</button>
                      </>
                    )}
                  </div>
                </section>

                {current && (
                  <>
                    {/* 2. link to the ontology + verify */}
                    <section className="card p-4 space-y-4" aria-label="온톨로지 연결과 검증">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-medium text-ink-100">2. 온톨로지 연결과 검증</h2>
                        <span className="text-xs text-ink-500">
                          저장된 질의 v{current.version} 기준{dirty ? " (편집 중인 내용은 저장해야 반영됨)" : ""}
                        </span>
                      </div>
                      <OntologyCheck check={current.check} />
                      {(current.gaps ?? []).length > 0 && (
                        <div className="flex items-start gap-3">
                          <div className="w-24 shrink-0 pt-0.5 text-xs text-warn">없는 개념</div>
                          <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                            {current.gaps.map((g) => <span key={g} className="badge badge-warn">{g}</span>)}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-3 border-t border-ink-700 pt-4">
                        <button type="button" className="btn btn-primary" disabled={busy !== null || dirty} onClick={verify}>
                          <Play strokeWidth={1.5} />
                          {busy === "run" ? "검증 중" : "검증 실행"}
                        </button>
                        <span className="text-xs text-ink-500">
                          기대: {EXPECT[current.expectation.kind].replace("N", String(current.expectation.value))}
                          {current.expectation.kind === "contains" ? ` '${current.expectation.text}'` : ""}
                        </span>
                      </div>

                      {failed("run")}
                      {runs.length === 0 ? (
                        <p className="text-xs text-ink-500">아직 검증하지 않았습니다</p>
                      ) : (
                        <ul className="space-y-2" aria-label="검증 이력">
                          {(allRuns ? runs : runs.slice(0, RUNS_SHOWN)).map((r, i) => (
                            <li key={`${r.at}-${i}`} className="rounded-md border border-ink-700 p-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={RUN[r.status].badge}>{RUN[r.status].label}</span>
                                {r.stage && <span className="tag">{STAGE[r.stage]}</span>}
                                <span className="font-mono text-2xs text-ink-500">
                                  {fmtTime(r.at)} UTC · {r.by}
                                  {typeof r.row_count === "number" ? ` · ${r.row_count}행` : ""}
                                  {typeof r.latency_ms === "number" ? ` · ${r.latency_ms} ms` : ""}
                                </span>
                              </div>
                              {r.detail && <p className="mt-1.5 text-xs leading-5 text-ink-400">{r.detail}</p>}
                              {i === 0 && (r.sample ?? []).length > 0 && (
                                <pre className="mt-2 max-h-40 overflow-auto rounded-md border border-ink-700 bg-ink-975 p-2 font-mono text-2xs leading-4 text-ink-400">
                                  {(r.sample ?? []).map((row) => JSON.stringify(row)).join("\n")}
                                </pre>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {runs.length > RUNS_SHOWN && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAllRuns((v) => !v)}>
                          {allRuns ? `최근 ${RUNS_SHOWN}건만 보기` : `이전 검증 ${runs.length - RUNS_SHOWN}건 더 보기`}
                        </button>
                      )}
                    </section>

                    {/* 3. share */}
                    <section className="card p-4 space-y-4" aria-label="검토와 공유">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-medium text-ink-100">3. 검토와 공유</h2>
                        <span className={STATUS[current.status].badge}>{STATUS[current.status].label}</span>
                        <span className="text-xs text-ink-500">초안, 검토 중, 승인 순서로 진행합니다. 승인은 온톨로지 검사를 통과하고 마지막 검증이 실패가 아니어야 합니다</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          aria-label="상태 변경 메모"
                          className="field min-w-0 flex-1 basis-56"
                          value={note}
                          maxLength={CQ_NOTE_MAX}
                          placeholder="상태 변경 메모 (선택)"
                          onChange={(e) => setNote(e.target.value)}
                        />
                        {NEXT[current.status].map((t) => (
                          <button
                            key={t.to}
                            type="button"
                            className={t.to === "retired" ? "btn btn-ghost" : "btn btn-secondary"}
                            disabled={busy !== null || dirty}
                            onClick={() => move(t.to)}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                      {dirty && <p className="text-xs text-ink-500">저장하지 않은 변경이 있으면 상태를 바꾸지 못합니다</p>}
                      {failed("status", "comment")}

                      <div className="border-t border-ink-700 pt-4">
                        <div className="label">의견 {(current.comments ?? []).length}건</div>
                        {(current.comments ?? []).length === 0 ? (
                          <p className="mt-1 text-xs text-ink-500">아직 의견이 없습니다</p>
                        ) : (
                          <ul className="mt-2 space-y-2">
                            {(current.comments ?? []).map((c, i) => (
                              <li key={`${c.at}-${i}`} className="text-sm leading-6">
                                <span className="font-mono text-2xs text-ink-500">{fmtTime(c.at)} UTC · {c.by}</span>
                                {c.kind === "status" ? (
                                  <p className="text-xs text-ink-400">
                                    상태를 {c.to ? STATUS[c.to].into : "다음으로"} 바꿈{c.text ? `: ${c.text}` : ""}
                                  </p>
                                ) : (
                                  <p className="whitespace-pre-wrap break-words text-ink-100">{c.text}</p>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                        <form onSubmit={addComment} className="mt-3 flex items-end gap-2">
                          <textarea
                            aria-label="의견"
                            className="field min-w-0 flex-1"
                            rows={2}
                            value={comment}
                            maxLength={CQ_COMMENT_MAX}
                            placeholder="검토 의견을 남기세요"
                            onChange={(e) => setComment(e.target.value)}
                          />
                          <button type="submit" className="btn btn-secondary" disabled={busy !== null || !comment.trim()}>
                            {busy === "comment" ? "등록 중" : "의견 등록"}
                          </button>
                        </form>
                      </div>
                    </section>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
