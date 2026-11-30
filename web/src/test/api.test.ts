import { vi } from "vitest";
import { ApiError, createMockApi, createRealApi, describeError, errorFromResponse, mockUserFor } from "../api";
import { formatDate, safeHttpsUrl } from "../lib/format";

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

describe("error body handling", () => {
  it("parses the standard error body", async () => {
    const e = await errorFromResponse(
      json(422, {
        error: {
          code: "insufficient_balance",
          message: "You have 2 days left.",
          request_id: "7f3a9c2b1d4e",
          details: [{ field: "end_date", issue: "after_balance" }],
        },
      }),
    );
    expect(e).toBeInstanceOf(ApiError);
    expect([e.status, e.code, e.message, e.requestId]).toEqual([
      422,
      "insufficient_balance",
      "You have 2 days left.",
      "7f3a9c2b1d4e",
    ]);
    expect(e.details[0].field).toBe("end_date");
  });

  it("survives a non-JSON error body and reads Retry-After", async () => {
    const e = await errorFromResponse(new Response("<html>oops</html>", { status: 429, headers: { "Retry-After": "30" } }));
    expect(e.code).toBe("http_429");
    expect(e.retryAfter).toBe(30);
    expect(describeError(e)).toContain("30 seconds");
  });

  it("shows 404 and 403 differently", () => {
    const nf = describeError(new ApiError({ status: 404, code: "not_found", message: "" }));
    const fb = describeError(new ApiError({ status: 403, code: "not_your_report", message: "" }));
    expect(nf).not.toEqual(fb);
    expect(nf).toMatch(/could not find/);
    expect(fb).toMatch(/not allowed/);
  });
});

describe("typed client", () => {
  it("sends the Bearer token to both services and the Idempotency-Key on create", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(201, { id: "r9" }));
    const api = createRealApi(
      "https://core.example.com/",
      "https://ai.example.com",
      async () => "tok",
      fetchMock as unknown as typeof fetch,
    );
    await api.core.createRequest({ leave_type: "annual", start_date: "2099-01-01", end_date: "2099-01-02" }, "key-12345678");
    await api.ai.ask("hello there");
    const [coreUrl, coreInit] = fetchMock.mock.calls[0];
    expect(coreUrl).toBe("https://core.example.com/api/v1/leave/requests");
    expect(coreInit.headers.Authorization).toBe("Bearer tok");
    expect(coreInit.headers["Idempotency-Key"]).toBe("key-12345678");
    const [aiUrl, aiInit] = fetchMock.mock.calls[1];
    expect(aiUrl).toBe("https://ai.example.com/v1/ask");
    expect(aiInit.headers.Authorization).toBe("Bearer tok");
  });

  it("turns an HTTP error and a network failure into ApiError", async () => {
    const f1 = vi
      .fn()
      .mockResolvedValue(json(404, { error: { code: "not_found", message: "Not found", request_id: "r-1234567" } }));
    const api1 = createRealApi("https://c.example.com", "https://a.example.com", async () => null, f1 as unknown as typeof fetch);
    await expect(api1.core.me()).rejects.toMatchObject({ status: 404, code: "not_found" });
    const f2 = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    const api2 = createRealApi("https://c.example.com", "https://a.example.com", async () => null, f2 as unknown as typeof fetch);
    await expect(api2.core.me()).rejects.toMatchObject({ status: 0, code: "network" });
  });

  it("rethrows an abort as an abort", async () => {
    const f = vi.fn().mockRejectedValue(new DOMException("Aborted", "AbortError"));
    const api = createRealApi("https://c.example.com", "https://a.example.com", async () => null, f as unknown as typeof fetch);
    await expect(api.ai.ask("question")).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("mock mode", () => {
  it("uses seed names", () => {
    expect(mockUserFor("priya@example.com")).toMatchObject({ role: "manager", display_name: "Priya Shah" });
    expect(mockUserFor("sam@example.com")).toMatchObject({ role: "employee", manager: { display_name: "Priya Shah" } });
  });

  it("is idempotent on create and blocks an employee from the team list", async () => {
    const api = createMockApi(() => "sam@example.com", 0);
    const body = { leave_type: "annual", start_date: "2099-02-02", end_date: "2099-02-03" };
    const a = await api.core.createRequest(body, "same-key-1");
    const b = await api.core.createRequest(body, "same-key-1");
    expect(b.id).toBe(a.id);
    await expect(api.core.listRequests("team")).rejects.toMatchObject({ status: 403 });
  });
});

describe("helpers", () => {
  it("formats dates without time zone drift and allows only https links", () => {
    expect(formatDate("2027-01-12")).toBe("12 Jan 2027");
    expect(safeHttpsUrl("https://example.com/a")).toBe("https://example.com/a");
    expect(safeHttpsUrl("http://example.com")).toBeNull();
    expect(safeHttpsUrl("javascript:alert(1)")).toBeNull();
  });
});
