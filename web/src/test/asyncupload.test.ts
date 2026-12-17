import { vi } from "vitest";
import { createRealApi } from "../api";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("background upload", () => {
  afterEach(() => vi.useRealTimers());

  it("returns at once on an old server and polls the job on a new one", async () => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u}`);
      if (u.endsWith("/v1/documents") && init?.method === "POST") return json(202, { job_id: "j1", status: "processing" });
      const n = calls.filter((c) => c.includes("/jobs/j1")).length;
      return n < 2
        ? json(200, { status: "processing" })
        : json(200, { status: "done", result: { id: "d1", title: "T", chunks: 3, status: "ready", flag_reasons: [], warning: null } });
    });
    const api = createRealApi("https://core.test", "https://ai.test", async () => "jwt", f as unknown as typeof fetch);
    const p = api.ai.uploadDocument({ file: new File(["x"], "a.txt"), department: "it" });
    await vi.advanceTimersByTimeAsync(4000);
    await expect(p).resolves.toMatchObject({ id: "d1", chunks: 3 });
    expect(calls.filter((c) => c.includes("/jobs/j1")).length).toBe(2);
  });

  it("shows the failure reason and a lost job", async () => {
    vi.useFakeTimers();
    let mode: "failed" | "lost" = "failed";
    const f = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST") return json(202, { job_id: "j2", status: "processing" });
      return mode === "failed"
        ? json(200, { status: "failed", error: { code: "too_many_chunks", message: "Too long." } })
        : json(404, { error: { code: "not_found", message: "No such upload.", request_id: "r" } });
    });
    const api = createRealApi("https://core.test", "https://ai.test", async () => "jwt", f as unknown as typeof fetch);
    const p1 = api.ai.uploadDocument({ file: new File(["x"], "a.txt"), department: "it" });
    const a1 = expect(p1).rejects.toMatchObject({ code: "too_many_chunks" });
    await vi.advanceTimersByTimeAsync(2000);
    await a1;
    mode = "lost";
    const p2 = api.ai.uploadDocument({ file: new File(["x"], "a.txt"), department: "it" });
    const a2 = expect(p2).rejects.toMatchObject({ code: "upload_lost" });
    await vi.advanceTimersByTimeAsync(2000);
    await a2;
  });
});

describe("background upload under rate limits", () => {
  afterEach(() => vi.useRealTimers());

  it("waits and keeps polling when a poll gets 429, instead of failing the upload", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const f = vi.fn(async (_u: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST") return json(202, { job_id: "j3", status: "processing" });
      polls += 1;
      if (polls === 1) return new Response(JSON.stringify({ error: { code: "rate_limited", message: "slow", request_id: "r" } }),
        { status: 429, headers: { "content-type": "application/json", "retry-after": "2" } });
      return json(200, { status: "done", result: { id: "d9", title: "T", chunks: 1, status: "ready", flag_reasons: [], warning: null } });
    });
    const api = createRealApi("https://core.test", "https://ai.test", async () => "jwt", f as unknown as typeof fetch);
    const p = api.ai.uploadDocument({ file: new File(["x"], "a.txt"), department: "it" });
    const check = expect(p).resolves.toMatchObject({ id: "d9" });
    await vi.advanceTimersByTimeAsync(10_000);
    await check;
    expect(polls).toBe(2);
  });
});
