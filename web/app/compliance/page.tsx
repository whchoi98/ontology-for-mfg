"use client";
import { useState } from "react";
import { CheckCircle, HelpCircle, XCircle } from "lucide-react";
import { api } from "@/lib/api-client";
import { useActivePersona } from "@/lib/persona-context";
import { useLatestRequest } from "@/lib/use-latest-request";
import type { Persona } from "@/lib/types";
import { ScenarioHeader } from "@/components/ScenarioHeader";

// Engine violations carry {regulation, substance, severity, message?};
// `rule` / `detail` are the older generic shape (still allowed by the schema).
interface Violation {
  rule?: string; detail?: string;
  regulation?: string; substance?: string; severity?: string; message?: string;
}
type ComplianceStatus = "compliant" | "non_compliant" | "insufficient_data" | "invalid_input";
interface ComplianceResult {
  status: ComplianceStatus;
  violations: Violation[];
  message?: string;
  component?: { id?: string; name?: string };
  synthetic: boolean;
}
interface ComplianceResponse {
  status?: ComplianceStatus;
  compliant?: boolean | null;
  violations?: Violation[];
  message?: string;
  component?: { id?: string; name?: string };
  _synthetic?: boolean;
}

const INSUFFICIENT_DATA_MSG =
  "부품의 물질(CAS) 선언 데이터가 없어 REACH-SVHC / RoHS 적합 여부를 판정할 수 없습니다 (데이터 없음 ≠ 적합).";

/** `compliant: null` means "no substance declaration" — never a pass. Older
 *  responses without `status` are mapped from the boolean. */
function toResult(r: ComplianceResponse): ComplianceResult {
  const status: ComplianceStatus = r.status
    ?? (r.compliant === true ? "compliant" : r.compliant === false ? "non_compliant" : "insufficient_data");
  return {
    status,
    violations: r.violations ?? [],
    message: r.message,
    component: r.component,
    synthetic: Boolean(r._synthetic),
  };
}

function violationTitle(v: Violation): string {
  return v.rule ?? ([v.regulation, v.substance].filter(Boolean).join(" · ") || "위반");
}

// The verdict is a state, so it keeps its status colour; an input that could
// not be checked is not a verdict and stays neutral.
const VERDICT: Record<ComplianceStatus, { label: string; tone: string; icon: React.ReactNode }> = {
  compliant: {
    label: "적합 (Compliant)",
    tone: "border-ok/30 bg-ok/10 text-ok",
    icon: <CheckCircle strokeWidth={1.5} className="w-4 h-4 shrink-0" />,
  },
  non_compliant: {
    label: "부적합 (Non-Compliant)",
    tone: "border-bad/30 bg-bad/10 text-bad",
    icon: <XCircle strokeWidth={1.5} className="w-4 h-4 shrink-0" />,
  },
  insufficient_data: {
    label: "판정 불가: 데이터 부족 (Insufficient Data)",
    tone: "border-warn/30 bg-warn/10 text-warn",
    icon: <HelpCircle strokeWidth={1.5} className="w-4 h-4 shrink-0" />,
  },
  invalid_input: {
    label: "검사 불가 (Invalid Input)",
    tone: "border-ink-700 bg-ink-900 text-ink-100",
    icon: <HelpCircle strokeWidth={1.5} className="w-4 h-4 shrink-0 text-ink-400" />,
  },
};

/** Engine severities: HIGH (RoHS), MID (REACH-SVHC), INFO. Anything else stays neutral. */
const SEVERITY_BADGE: Record<string, string> = {
  HIGH: "badge badge-bad",
  MID: "badge badge-warn",
};
type Sample = { label: string; persona: Persona; value: string; };

const COMPLIANCE_SAMPLES: Sample[] = [
  { label: "AMZN-CMP-IC-00001 RoHS+REACH 검증", persona: "quality",   value: "AMZN-CMP-IC-00001" },
  { label: "납 함유 부품 (CAS 7439-92-1)",         persona: "quality",   value: "AMZN-CMP-MOT-00008" },
  { label: "프탈레이트 함유 PCB (DIBP · DEHP)",    persona: "engineer",  value: "AMZN-CMP-PCB-00029" },
  { label: "RoHS 제한 난연제 PBDE 함유",           persona: "quality",   value: "AMZN-CMP-POW-00201" },
];

const PERSONA_LABEL: Record<Persona, string> = {
  buyer:    "Buyer 구매",
  engineer: "Engineer R&D",
  quality:  "Quality 품질",
  scm:      "SCM 공급망",
  plant:    "Plant 생산",
};

export default function CompliancePage() {
  const { setActive } = useActivePersona();
  const [componentId, setComponentId] = useState("");
  const [result, setResult] = useState<ComplianceResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const beginRequest = useLatestRequest();

  async function run(id: string) {
    if (!id.trim()) return;
    // The 검사 button stays enabled while a check runs, so two checks can
    // overlap. Only the newest one may write the verdict — an older, slower
    // response must not replace it with another part's result.
    const isCurrent = beginRequest();
    setLoading(true);
    setError(null);
    try {
      const r = toResult((await api.compliance(id)) as ComplianceResponse);
      if (!isCurrent()) return;
      setResult(r);
    } catch (e) {
      if (!isCurrent()) return;
      setError(`규제 검사 실패 — ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    await run(componentId);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <ScenarioHeader scenario="E" title="규제 준수 검사" tech="Cypher 부품 조회 → REACH-SVHC + RoHS 6+4 + AEC-Q100/200 결정론적 검증 엔진" />
      <div className="flex-1 mx-auto w-full max-w-4xl px-6 py-6">
        <p className="text-sm text-ink-400 mb-4">부품의 물질 선언을 REACH SVHC / RoHS 제한 물질 목록과 대조</p>

        {result === null && !loading && (
          <div className="mb-6">
            <div className="label mb-2">추천 질문</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {COMPLIANCE_SAMPLES.map((p, i) => (
                <button
                  key={i}
                  type="button"
                  disabled={loading}
                  onClick={() => { setActive(p.persona); setComponentId(p.value); run(p.value); }}
                  className="chip"
                >
                  <span className="flex-1 min-w-0">{p.label}</span>
                  <span className="tag">{PERSONA_LABEL[p.persona]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={submit} className="flex gap-2 mb-6">
          <input
            className="field flex-1"
            placeholder="예: AMZN-CMP-IC-00001"
            aria-label="검사할 부품 ID"
            value={componentId}
            onChange={(e) => setComponentId(e.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            {loading ? "검사 중..." : "검사"}
          </button>
        </form>

        {error && <div role="alert" className="notice notice-bad mb-4">{error}</div>}

        {result && (
          <div data-status={result.status} className={`rounded-lg border p-4 mb-6 ${VERDICT[result.status].tone}`}>
            <div className="flex items-center gap-2 text-lg font-medium">
              {VERDICT[result.status].icon}
              {VERDICT[result.status].label}
            </div>
            {result.component?.id && (
              <div className="mt-2 ml-6 flex flex-wrap items-center gap-2 text-xs text-ink-400">
                {result.component.name && <span>{result.component.name}</span>}
                <span className="part-tag">{result.component.id}</span>
                {result.synthetic && <span className="tag">demo</span>}
              </div>
            )}
            {result.status === "insufficient_data" && (
              <p className="mt-2 ml-6 text-sm font-normal text-ink-100 leading-relaxed">
                {result.message ?? INSUFFICIENT_DATA_MSG}
              </p>
            )}
          </div>
        )}

        {result && result.violations.length > 0 && (
          <div>
            <h2 className="text-lg font-medium text-ink-100 mb-3">위반 사항 ({result.violations.length}건)</h2>
            <ul className="space-y-2">
              {result.violations.map((v, i) => (
                <li key={i} className="card px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className={v.rule ? "text-sm font-medium text-ink-100" : "font-mono text-sm text-ink-100"}>{violationTitle(v)}</span>
                    {v.severity && (
                      <span className={SEVERITY_BADGE[v.severity] ?? "badge"}>
                        {v.severity}
                      </span>
                    )}
                  </div>
                  {(v.detail ?? v.message) && <div className="text-xs text-ink-400 mt-1">{v.detail ?? v.message}</div>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
