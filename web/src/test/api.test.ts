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
  it("sends the Bearer token to both services", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(201, { id: "r9" }));
    const api = createRealApi(
      "https://core.example.com/",
      "https://ai.example.com",
      async () => "tok",
      fetchMock as unknown as typeof fetch,
    );
    await api.core.listAudit({});
    await api.ai.ask("hello there");
    const [coreUrl, coreInit] = fetchMock.mock.calls[0];
    expect(coreUrl).toBe("https://core.example.com/api/v1/audit?limit=25");
    expect(coreInit.headers.Authorization).toBe("Bearer tok");
    const [aiUrl, aiInit] = fetchMock.mock.calls[1];
    expect(aiUrl).toBe("https://ai.example.com/v1/ask");
    expect(aiInit.headers.Authorization).toBe("Bearer tok");
  });

  it("sends access requests with no token when signed out, and calls the admin routes with the Bearer token", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(202, { status: "received", message: "ok" }));
    const signedOut = createRealApi("https://core.example.com", "https://ai.example.com", async () => null, fetchMock as unknown as typeof fetch);
    await signedOut.core.requestAccess({ email: "a@example.com", full_name: "Ann" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://core.example.com/api/v1/access-requests");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({ email: "a@example.com", full_name: "Ann" });

    fetchMock.mockImplementation(async () => json(200, { items: [], next_cursor: null }));
    const admin = createRealApi("https://core.example.com", "https://ai.example.com", async () => "tok", fetchMock as unknown as typeof fetch);
    await admin.core.listAccessRequests();
    expect(fetchMock.mock.calls[1][0]).toBe("https://core.example.com/api/v1/access-requests?status=pending&limit=100");
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe("Bearer tok");
    fetchMock.mockImplementation(async () => json(200, { id: "i1", token: "t" }));
    await admin.core.approveAccessRequest("ar 1", { role: "employee", departments: ["engineering"] });
    expect(fetchMock.mock.calls[2][0]).toBe("https://core.example.com/api/v1/access-requests/ar%201/approve");
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ role: "employee", departments: ["engineering"] });
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }));
    await admin.core.rejectAccessRequest("ar-1");
    expect(fetchMock.mock.calls[3][0]).toBe("https://core.example.com/api/v1/access-requests/ar-1/reject");
    expect(fetchMock.mock.calls[3][1].method).toBe("POST");
  });

  it("asks Core for the audit log with the filter, cursor and limit", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => json(200, { items: [], next_cursor: null }));
    const api = createRealApi("https://c.example.com", "https://a.example.com", async () => "tok", fetchMock as unknown as typeof fetch);
    await api.core.listAudit({ entity_type: "invite", cursor: "abc" });
    expect(fetchMock.mock.calls[0][0]).toBe("https://c.example.com/api/v1/audit?entity_type=invite&cursor=abc&limit=25");
  });

  it("uses multipart for document upload and passes through document routes", async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "GET") return json(200, [{ id: "doc-1", title: "Policy" }]);
      if (init?.method === "POST") return json(201, { id: "doc-2", title: "Guide", status: "ready" });
      return new Response(null, { status: 204 });
    });
    const api = createRealApi(
      "https://core.example.com",
      "https://ai.example.com",
      async () => "tok",
      fetchMock as unknown as typeof fetch,
    );
    const chosen = new File(["hello"], "policy.txt");
    expect(await api.ai.listDocuments()).toHaveLength(1);
    expect(await api.ai.uploadDocument({ file: chosen, department: "engineering", title: "Policy" })).toMatchObject({
      id: "doc-2",
    });
    await api.ai.deleteDocument("doc-1");

    expect(fetchMock.mock.calls[0][0]).toBe("https://ai.example.com/v1/documents");
    expect(fetchMock.mock.calls[1][0]).toBe("https://ai.example.com/v1/documents");
    expect(fetchMock.mock.calls[2][0]).toBe("https://ai.example.com/v1/documents/doc-1");
    const uploadInit = fetchMock.mock.calls[1][1] as RequestInit;
    expect(uploadInit.method).toBe("POST");
    expect(uploadInit.headers).not.toHaveProperty("Content-Type");
    expect(uploadInit.body).toBeInstanceOf(FormData);
    expect((uploadInit.body as FormData).get("department")).toBe("engineering");
    expect((uploadInit.body as FormData).get("file")).toStrictEqual(chosen);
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

  it("lists department documents only to people in that department", async () => {
    let who = "admin@example.com";
    const api = createMockApi(() => who, 0);
    const legal = await api.ai.uploadDocument({ file: new File(["x"], "nda.txt"), department: "legal", visibility: "department" });
    who = "sam@example.com";
    const seen = await api.ai.listDocuments();
    expect(seen.some((d) => d.id === legal.id)).toBe(false);
    await expect(api.ai.deleteDocument(legal.id)).rejects.toMatchObject({ status: 404 });
  });

  it("lets an employee add documents only to their own department and remove only their own", async () => {
    const employee = createMockApi(() => "sam@example.com", 0);
    const upload = { file: new File(["hello"], "policy.txt"), department: "engineering" };
    await expect(employee.ai.uploadDocument({ ...upload, department: "legal" })).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(employee.ai.uploadDocument({ ...upload, visibility: "org" })).rejects.toMatchObject({ status: 403, code: "forbidden" });
    await expect(employee.ai.deleteDocument("doc-1")).rejects.toMatchObject({ status: 403, code: "forbidden" });
    const own = await employee.ai.uploadDocument(upload);
    expect((await employee.ai.listDocuments()).find((d) => d.id === own.id)?.mine).toBe(true);
    expect((await employee.ai.listDocuments()).find((d) => d.id === "doc-1")?.mine).toBe(false);
    await employee.ai.deleteDocument(own.id);

    const admin = createMockApi(() => "admin@example.com", 0);
    const docs = await admin.ai.listDocuments();
    expect(docs.map((d) => d.title)).toContain("Travel and expenses policy 2026");
    const created = await admin.ai.uploadDocument(upload);
    expect(created.status).toBe("ready");
    await admin.ai.deleteDocument(created.id);
    expect((await admin.ai.listDocuments()).some((d) => d.id === created.id)).toBe(false);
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
