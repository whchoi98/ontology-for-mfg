import { Suspense } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ opsResources: vi.fn() }));

vi.mock("@/lib/api-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api-client")>()),
  opsResources: h.opsResources,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/resources" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) =>
    <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@/components/SidebarAuth", () => ({ SidebarAuth: () => null }));
vi.mock("@/components/CompanyLogo", () => ({ CompanyLogo: () => null }));

import type { InfraStatus } from "@/lib/api-client";
import OpsPage from "@/app/ops/[area]/page";
import { Sidebar } from "@/components/Sidebar";

const WAIT = { timeout: 3000 };
const PREFIX = "ontology-mfg-dev";

function status(over: Partial<InfraStatus> = {}): InfraStatus {
  return {
    checked_at: "2026-12-15T00:39:33+00:00",
    cache_ttl_s: 30,
    compute: {
      cluster: `${PREFIX}-cluster`,
      services: [
        {
          name: `${PREFIX}-api`, status: "ACTIVE", desired: 2, running: 2, pending: 0,
          rollout_state: "COMPLETED", task_definition: `${PREFIX}-api:11`, deployed_at: "2026-12-15T00:30:55+00:00",
        },
        {
          name: `${PREFIX}-web`, status: "ACTIVE", desired: 2, running: 1, pending: 1,
          rollout_state: "IN_PROGRESS", task_definition: `${PREFIX}-web:12`, deployed_at: "2026-12-15T00:31:16+00:00",
        },
      ],
    },
    graph: {
      identifier: `${PREFIX}-neptune`, engine: "neptune", engine_version: "1.4.8.1", status: "available",
      capacity_unit: "NCU", min_capacity: 1, max_capacity: 8, current_capacity: 2.51, iam_auth: true, encrypted: true,
    },
    documents: {
      identifier: `${PREFIX}-aurora`, engine: "aurora-postgresql", engine_version: "15.17", status: "available",
      capacity_unit: "ACU", min_capacity: 0.5, max_capacity: 2, current_capacity: 0.5, iam_auth: false, encrypted: true,
    },
    search: {
      collection: `${PREFIX}-search`, status: "ACTIVE", type: "VECTORSEARCH", standby_replicas: "ENABLED",
      index: "mfg-search", doc_count: 7421,
    },
    edge: {
      status: "Deployed", enabled: true, domain_name: "d111111abcdef8.cloudfront.net",
      aliases: ["mfg.example.com"], price_class: "PriceClass_All", http_version: "http2",
    },
    auth: { pool_id: "us-east-1_TESTPOOL", pool_name: "mfg-pool", estimated_users: 2, mfa: "OPTIONAL" },
    ai: {
      chat_model: "global.anthropic.claude-sonnet-5-5", chat_effort: "low",
      haiku_model: "global.anthropic.claude-haiku-5-5", embed_model: "amazon.titan-embed-text-v2:0",
      rerank_model: null, guardrail_id: "gr-test", guardrail_version: "DRAFT", kb_id: null,
    },
    ...over,
  };
}

async function renderArea(area = "resources") {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <OpsPage params={Promise.resolve({ area })} />
      </Suspense>,
    );
  });
}

/** The page shows API times (UTC) in the viewer's zone; so does this, whatever zone the test runs in. */
function local(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

const card = (name: string) => within(screen.getByRole("region", { name }));
/** The figure card of a KPI: its label, value and the line under it. */
const kpi = (label: string) => within(screen.getByText(label).parentElement as HTMLElement);

beforeEach(() => {
  h.opsResources.mockReset();
});

describe("/ops/resources", () => {
  it("shows every resource group with its state", async () => {
    h.opsResources.mockResolvedValue(status());
    await renderArea();

    expect(await screen.findByText("ECS 실행 태스크", {}, WAIT)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "인프라 자원 상태" })).toBeTruthy();
    expect(screen.getByText(`확인 시각 ${local("2026-12-15T00:39:33+00:00")}`)).toBeTruthy();
    expect(screen.getByText(/30초 동안 보관/)).toBeTruthy();

    // Figures: tasks across both services, capacity with its unit, the index count.
    expect(kpi("ECS 실행 태스크").getByText("3 / 4")).toBeTruthy();
    expect(kpi("Neptune 용량").getByText("2.51 NCU")).toBeTruthy();
    expect(kpi("Neptune 용량").getByText("범위 1 ~ 8 NCU")).toBeTruthy();
    expect(kpi("Aurora 용량").getByText("0.5 ACU")).toBeTruthy();
    expect(kpi("검색 인덱스 문서").getByText("7,421")).toBeTruthy();

    // One row per service; a rollout in progress is a warning, not a pass.
    const web = within(screen.getByText(`${PREFIX}-web`).closest("tr") as HTMLElement);
    expect(web.getByText("1 / 2").className).toContain("text-warn");
    expect(web.getByText("IN_PROGRESS").className).toContain("badge-warn");
    expect(web.getByText(`${PREFIX}-web:12`)).toBeTruthy();
    expect(web.getByText(local("2026-12-15T00:31:16+00:00"))).toBeTruthy();
    const api = within(screen.getByText(`${PREFIX}-api`).closest("tr") as HTMLElement);
    expect(api.getByText("ACTIVE").className).toContain("badge-ok");
    expect(api.getByText("COMPLETED").className).toContain("badge-ok");

    expect(card("Neptune").getByText("available").className).toContain("badge-ok");
    expect(card("Neptune").getByText("neptune 1.4.8.1")).toBeTruthy();
    expect(card("Aurora PostgreSQL").getByText("0.5 ~ 2 ACU")).toBeTruthy();
    expect(card("Aurora PostgreSQL").getByText("사용 안 함")).toBeTruthy(); // IAM auth off
    expect(card("OpenSearch Serverless").getByText("VECTORSEARCH")).toBeTruthy();
    expect(card("CloudFront").getByText("Deployed").className).toContain("badge-ok");
    expect(card("CloudFront").getByText("mfg.example.com")).toBeTruthy();
    expect(card("Cognito").getByText("mfg-pool")).toBeTruthy();
    expect(card("Bedrock").getByText("global.anthropic.claude-haiku-5-5")).toBeTruthy();
    expect(card("Bedrock").getByText("gr-test (DRAFT)")).toBeTruthy();
    // Settings, not a probe — and the page says so.
    expect(card("Bedrock").getByText("설정 값")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("names why a group has no answer instead of showing an empty value", async () => {
    h.opsResources.mockResolvedValue(
      status({
        compute: { cluster: `${PREFIX}-cluster`, services: [], error: "access_denied" },
        graph: { identifier: `${PREFIX}-neptune`, capacity_unit: "NCU", error: "access_denied" },
        documents: { capacity_unit: "ACU", error: "not_configured" },
        edge: { aliases: [], error: "not_found" },
        auth: { pool_id: "us-east-1_TESTPOOL", error: "unreachable" },
      }),
    );
    await renderArea();
    await screen.findByText("ECS 실행 태스크", {}, WAIT);

    // No "0 / 0" and no "0 NCU": a figure that was not read is a dash with the reason.
    expect(kpi("ECS 실행 태스크").getByText("—")).toBeTruthy();
    expect(kpi("ECS 실행 태스크").getByText("권한 없음")).toBeTruthy();
    expect(kpi("Neptune 용량").getByText("권한 없음")).toBeTruthy();
    expect(kpi("Aurora 용량").getByText("설정 없음")).toBeTruthy();
    expect(screen.queryByText("0 / 0")).toBeNull();
    expect(screen.queryByRole("table")).toBeNull();

    expect(card("Neptune").getByRole("status").textContent).toMatch(/^권한 없음/);
    expect(card("Neptune").getByText(`${PREFIX}-neptune`)).toBeTruthy(); // what the API does know stays
    expect(card("Neptune").queryByText("엔진")).toBeNull(); // no rows of dashes under the reason
    expect(card("Neptune").queryByText("—")).toBeNull();
    expect(card("Aurora PostgreSQL").getByRole("status").textContent).toMatch(/^설정 없음/);
    expect(card("CloudFront").getByRole("status").textContent).toMatch(/^찾을 수 없음/);
    expect(card("Cognito").getByRole("status").textContent).toMatch(/^응답 없음/);
    expect(card("Cognito").getByText("us-east-1_TESTPOOL")).toBeTruthy();
    // The groups that answered are untouched.
    expect(card("OpenSearch Serverless").queryByRole("status")).toBeNull();
    expect(card("OpenSearch Serverless").getByText("7,421")).toBeTruthy();
  });

  it("keeps a group's state when only its metric or its count is missing", async () => {
    const base = status();
    h.opsResources.mockResolvedValue(
      status({
        graph: { ...base.graph, current_capacity: null, current_capacity_error: "access_denied" },
        search: { ...base.search, doc_count: null, doc_count_error: "not_configured" },
      }),
    );
    await renderArea();
    await screen.findByText("ECS 실행 태스크", {}, WAIT);

    expect(card("Neptune").getByText("available")).toBeTruthy();
    expect(card("Neptune").getByText("— (권한 없음)")).toBeTruthy();
    expect(card("Neptune").queryByRole("status")).toBeNull();
    expect(kpi("Neptune 용량").getByText("권한 없음")).toBeTruthy();
    expect(card("OpenSearch Serverless").getByText("ACTIVE")).toBeTruthy();
    expect(card("OpenSearch Serverless").getByText("— (설정 없음)")).toBeTruthy();
    expect(kpi("검색 인덱스 문서").getByText("설정 없음")).toBeTruthy();
  });

  it("keeps the refresh reachable when the first load fails, then loads", async () => {
    h.opsResources.mockRejectedValueOnce(new Error("/ops/resources → 503"));
    h.opsResources.mockResolvedValue(status());
    await renderArea();

    expect((await screen.findByRole("alert", {}, WAIT)).textContent).toContain("503");
    expect(screen.queryByText("ECS 실행 태스크")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "새로고침" }));

    expect(await screen.findByText("ECS 실행 태스크", {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(h.opsResources).toHaveBeenCalledTimes(2);
  });

  it("sits in the pipeline section of the sidebar, between the architecture and the stores pages", () => {
    render(<Sidebar />);

    const link = screen.getByRole("link", { name: "인프라 자원 상태" });
    expect(link.getAttribute("href")).toBe("/ops/resources");
    expect(link.getAttribute("aria-current")).toBe("page");
    const section = link.closest("ul") as HTMLElement;
    expect(within(section).getAllByRole("link").map((a) => a.textContent)).toEqual([
      "아키텍처와 동작 방식", "인프라 자원 상태", "데이터 저장소",
      "데이터 적재", "가드레일", "메모리 히스토리", "평가 결과", "도구 호출 트레이스",
    ]);
  });
});
