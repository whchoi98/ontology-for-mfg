// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, cqApi, metricsApi, rulesApi } from "@/lib/api-client";
import { cypherParams, failureOf, fmtCell, fmtTime, splitList } from "@/lib/definitions";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** A Response body is read once, so a call that repeats takes a factory. */
function stubFetch(response: Response | (() => Response)) {
  const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(
    async () => (typeof response === "function" ? response() : response),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const METRIC = { name: "n", description: "", unit: "건", cypher: "MATCH (c:Component) RETURN count(c) AS n", params: [], keywords: [] };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ApiError — what the definition endpoints answer on failure", () => {
  it("carries the reasons of a 422 (`detail.problems`)", async () => {
    stubFetch(json(422, { detail: { problems: ["쓰기 구문 DELETE는 저장할 수 없습니다 (읽기 전용).", "매개변수 x가 선언되지 않았습니다."] } }));
    const err = await metricsApi.create({ ...METRIC, id: "bad_metric" }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(422);
    expect(err.problems).toEqual(["쓰기 구문 DELETE는 저장할 수 없습니다 (읽기 전용).", "매개변수 x가 선언되지 않았습니다."]);
    expect(err.message).toBe("입력을 확인하세요");
  });

  it("turns request-validation errors (`detail: [{loc, msg}]`) into field: message lines", async () => {
    stubFetch(json(422, { detail: [{ loc: ["body", "name"], msg: "String should have at least 1 character" }] }));
    const err = await metricsApi.validate(METRIC).catch((e) => e);
    expect(err.problems).toEqual(["name: String should have at least 1 character"]);
  });

  it("carries the stored version of a 409 and the API's message", async () => {
    stubFetch(json(409, { detail: { message: "버전이 맞지 않습니다", current_version: 4 } }));
    const err = await cqApi.update("CQ-0001", {
      question: "q", persona: null, cypher: "", params: {}, gaps: [],
      expectation: { kind: "min_rows", value: 1, text: "" }, version: 3,
    }).catch((e) => e);
    expect(err.status).toBe(409);
    expect(err.currentVersion).toBe(4);
    expect(err.message).toBe("버전이 맞지 않습니다");
    expect(failureOf(err)).toEqual({ message: "버전이 맞지 않습니다", problems: [], conflict: true });
  });

  it("keeps a status message when the body is not JSON (a proxy error page)", async () => {
    stubFetch(new Response("<html>bad gateway</html>", { status: 503 }));
    const err = await rulesApi.list().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(503);
    expect(err.message).toBe("저장소에 연결할 수 없습니다");
    expect(err.problems).toEqual([]);
  });

  it("sends PUT with the version and DELETE without a body", async () => {
    const put = stubFetch(json(200, { ...METRIC, id: "m_one", version: 3 }));
    await metricsApi.update("m_one", { ...METRIC, version: 2 });
    const [putUrl, putInit] = put.mock.calls[0];
    expect(putUrl).toBe("/api/metrics/m_one");
    expect(putInit?.method).toBe("PUT");
    expect(JSON.parse(String(putInit?.body)).version).toBe(2);

    const del = stubFetch(json(200, { deleted: true }));
    expect(await cqApi.remove("CQ-0009")).toEqual({ deleted: true });
    const [delUrl, delInit] = del.mock.calls[0];
    expect(delUrl).toBe("/api/cq/CQ-0009");
    expect(delInit?.method).toBe("DELETE");
    expect(delInit?.body).toBeUndefined();
  });

  it("sends the persona of a suggestion only when one is chosen", async () => {
    const f = stubFetch(() => json(200, {}));
    await cqApi.suggest("질문", null);
    expect(JSON.parse(String(f.mock.calls[0][1]?.body))).toEqual({ question: "질문" });
    await cqApi.suggest("질문", "buyer");
    expect(JSON.parse(String(f.mock.calls[1][1]?.body))).toEqual({ question: "질문", persona: "buyer" });
  });
});

describe("definition helpers", () => {
  it("reads $params in order of first use and skips string literals", () => {
    expect(cypherParams("MATCH (s:Supplier {id: $supplier_id}) WHERE s.tier = $tier OR s.id = $supplier_id RETURN s")).toEqual(["supplier_id", "tier"]);
    expect(cypherParams("MATCH (c:Component) WHERE c.name CONTAINS '$notaparam' AND c.note = \"cost $5\" RETURN c LIMIT $n")).toEqual(["n"]);
    expect(cypherParams("")).toEqual([]);
  });

  it("shows a missing cell as a dash, never as 0", () => {
    expect(fmtCell(null)).toBe("—");
    expect(fmtCell(undefined)).toBe("—");
    expect(fmtCell("")).toBe("—");
    expect(fmtCell(0)).toBe("0");
    expect(fmtCell(12345)).toBe("12,345");
    expect(fmtCell(0.123456)).toBe("0.1235");
    expect(fmtCell(["a", 1])).toBe('["a",1]');
  });

  it("splits a comma list, drops blanks and duplicates, and caps it", () => {
    expect(splitList(" 재고, 창고 ,,재고, 로트 ", 12)).toEqual(["재고", "창고", "로트"]);
    expect(splitList("a,b,c", 2)).toEqual(["a", "b"]);
  });

  it("formats a stored UTC timestamp to the minute", () => {
    expect(fmtTime("2026-12-14T13:24:41Z")).toBe("2026-12-14 13:24");
    expect(fmtTime(null)).toBe("—");
  });

  it("describes a non-API failure without problems or a conflict", () => {
    expect(failureOf(new Error("network down"))).toEqual({ message: "network down", problems: [], conflict: false });
  });
});
