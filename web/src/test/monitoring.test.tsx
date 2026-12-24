import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ErrorEvent } from "@sentry/react";
import vercelRaw from "../../vercel.json?raw";
import { ApiError } from "../api";
import { makeHttp } from "../api/http";
import {
  AppErrorBoundary,
  initMonitoring,
  reportError,
  resetMonitoringForTests,
  routeLabel,
  scrubEvent,
} from "../lib/monitoring";

const sentry = vi.hoisted(() => {
  const scope = { setTag: vi.fn(), setContext: vi.fn() };
  return {
    scope,
    init: vi.fn(),
    captureException: vi.fn(),
    withScope: vi.fn((cb: (s: typeof scope) => void) => cb(scope)),
  };
});
vi.mock("@sentry/react", () => sentry);

const DSN = "https://public@o0.ingest.us.sentry.io/0";
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.clearAllMocks();
  resetMonitoringForTests();
});
afterEach(() => resetMonitoringForTests());

describe("monitoring is off without a DSN", () => {
  it("does not load or start Sentry and reports nothing", async () => {
    for (const env of [{}, { VITE_SENTRY_DSN: "" }, { VITE_SENTRY_DSN: "  " }]) {
      expect(await initMonitoring(env)).toBe(false);
    }
    reportError(new ApiError({ status: 500, code: "internal_error", message: "x" }), { route: "GET /x" });
    await flush();
    expect(sentry.init).not.toHaveBeenCalled();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("the API client still throws the same errors", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 500 }));
    const http = makeHttp("https://api.example.com", async () => "tok", fetchImpl as unknown as typeof fetch);
    await expect(http("GET", "/x")).rejects.toMatchObject({ status: 500 });
    await flush();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });
});

describe("monitoring with a DSN", () => {
  it("starts with private defaults", async () => {
    expect(
      await initMonitoring({ VITE_SENTRY_DSN: DSN, VITE_VERCEL_ENV: "production", VITE_VERCEL_GIT_COMMIT_SHA: "abc123" }),
    ).toBe(true);
    expect(sentry.init).toHaveBeenCalledTimes(1);
    const o = sentry.init.mock.calls[0][0];
    expect(o).toMatchObject({
      dsn: DSN,
      environment: "production",
      release: "abc123",
      tracePropagationTargets: [],
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        stackFrameVariables: false,
      },
    });
    expect(o.sendDefaultPii).toBeUndefined();
    expect(o.tracesSampleRate).toBeUndefined();
    expect(o.replaysSessionSampleRate).toBeUndefined();
    expect(o.beforeBreadcrumb({ category: "fetch" })).toBeNull();
    const kept = o.integrations(
      ["Breadcrumbs", "Console", "BrowserSession", "GlobalHandlers", "Dedupe", "HttpContext"].map((name) => ({ name })),
    );
    expect(kept.map((i: { name: string }) => i.name)).toEqual(["GlobalHandlers", "Dedupe", "HttpContext"]);
  });

  it("defaults the environment to development off Vercel", async () => {
    await initMonitoring({ VITE_SENTRY_DSN: DSN });
    expect(sentry.init.mock.calls[0][0].environment).toBe("development");
  });

  it("reports a 5xx and a network failure from the API client, with tags only", async () => {
    await initMonitoring({ VITE_SENTRY_DSN: DSN });
    const fail = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "internal_error", message: "x", request_id: "rid-1" } }), {
          status: 500,
        }),
      )
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const http = makeHttp("https://api.example.com", async () => "tok-secret", fail as unknown as typeof fetch);
    await expect(
      http("POST", "/api/v1/documents/0b6f3a1e-1111-2222-3333-444455556666?x=1", { body: { reason: "secret" } }),
    ).rejects.toMatchObject({ status: 500 });
    await expect(http("GET", "/v1/documents")).rejects.toMatchObject({ status: 0 });
    await flush();
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
    expect(sentry.scope.setTag).toHaveBeenCalledWith("route", "POST /api/v1/documents/:id");
    expect(sentry.scope.setTag).toHaveBeenCalledWith("request_id", "rid-1");
    expect(sentry.scope.setTag).toHaveBeenCalledWith("route", "GET /v1/documents");
    const sent = JSON.stringify([sentry.scope.setTag.mock.calls, sentry.captureException.mock.calls]);
    expect(sent).not.toContain("tok-secret");
    expect(sent).not.toContain("secret\"");
  });

  it("does not report a 4xx", async () => {
    await initMonitoring({ VITE_SENTRY_DSN: DSN });
    for (const status of [400, 401, 403, 404, 409, 422, 429]) {
      reportError(new ApiError({ status, code: "x", message: "x" }), { route: "GET /x" });
    }
    await flush();
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("the error boundary shows a plain message and reports the crash", async () => {
    await initMonitoring({ VITE_SENTRY_DSN: DSN });
    const Boom = () => {
      throw new Error("render failed");
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const quiet = (e: Event) => e.preventDefault(); // React re-throws the caught error to jsdom in dev
    window.addEventListener("error", quiet);
    render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>,
    );
    window.removeEventListener("error", quiet);
    spy.mockRestore();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    await flush();
    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("the error screen shows the technical error as plain text so it can be copied", () => {
    const Boom = () => {
      throw new TypeError("x is undefined <img src=x onerror=alert(1)>");
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const quiet = (e: Event) => e.preventDefault();
    window.addEventListener("error", quiet);
    const { container } = render(
      <AppErrorBoundary>
        <Boom />
      </AppErrorBoundary>,
    );
    window.removeEventListener("error", quiet);
    const logged = spy.mock.calls.some((c) => String(c[0]).includes("Atlas page crash"));
    spy.mockRestore();
    expect(logged).toBe(true);
    const detail = container.querySelector(".crash-detail");
    expect(detail?.textContent).toContain("TypeError: x is undefined");
    expect(container.querySelector("img")).toBeNull(); // text, not markup
  });
});

describe("the scrubber", () => {
  it("drops Authorization, cookies, bodies, query strings, fragments, breadcrumbs and the user", () => {
    const event = {
      request: {
        url: "https://app.example.com/accept-invite?ref=q-secret#token=invite-secret",
        headers: { Authorization: "Bearer tok-secret", Cookie: "sb=cookie-secret", Referer: "https://x/?q=q-secret" },
        cookies: { sb: "cookie-secret" },
        data: '{"question":"body-secret"}',
        query_string: "ref=q-secret",
      },
      breadcrumbs: [{ category: "fetch", data: { url: "https://api/?q=q-secret" } }],
      user: { id: "u1", email: "person@example.com", ip_address: "10.0.0.1" },
      extra: { body: "body-secret" },
      transaction: "/accept-invite#token=invite-secret",
      contexts: { browser: { name: "Chrome" }, response: { data: "body-secret" } },
      tags: { route: "GET /x" },
    } as unknown as ErrorEvent;
    const out = scrubEvent(event)!;
    const text = JSON.stringify(out);
    for (const bad of ["tok-secret", "cookie-secret", "q-secret", "invite-secret", "body-secret", "person@example.com", "10.0.0.1", "Authorization"]) {
      expect(text).not.toContain(bad);
    }
    expect(out.request).toEqual({ url: "https://app.example.com/accept-invite" });
    expect(out.transaction).toBe("/accept-invite");
    expect(out.contexts).toEqual({ browser: { name: "Chrome" } });
    expect(out.tags).toEqual({ route: "GET /x" });
  });

  it("drops an event for an expected 4xx", () => {
    const err = new ApiError({ status: 404, code: "not_found", message: "x" });
    expect(scrubEvent({} as ErrorEvent, { originalException: err })).toBeNull();
    const net = new ApiError({ status: 0, code: "network", message: "x" });
    expect(scrubEvent({} as ErrorEvent, { originalException: net })).not.toBeNull();
  });

  it("redacts error text that could quote a response body, but keeps our own ApiError text", () => {
    const parse = { exception: { values: [{ type: "SyntaxError", value: 'Unexpected token < in "secret answer text"' }] }, message: "secret msg" } as unknown as ErrorEvent;
    const out = scrubEvent(parse, { originalException: new SyntaxError("x") })!;
    expect(JSON.stringify(out)).not.toContain("secret");
    const api = { exception: { values: [{ type: "ApiError", value: "AI service unavailable" }] } } as unknown as ErrorEvent;
    const kept = scrubEvent(api, { originalException: new ApiError({ status: 503, code: "down", message: "AI service unavailable" }) })!;
    expect(kept.exception?.values?.[0].value).toBe("AI service unavailable");
  });

  it("labels routes without ids or query", () => {
    expect(routeLabel("get", "/api/v1/documents/42?x=1")).toBe("GET /api/v1/documents/:id");
  });
});

describe("CSP", () => {
  it("allows the Sentry ingest hosts and nothing broader", () => {
    const csp: string = JSON.parse(vercelRaw).headers[0].headers.find(
      (h: { key: string }) => h.key === "Content-Security-Policy",
    ).value;
    const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"))!;
    // each region has its own host pattern: *.ingest.sentry.io does not cover *.ingest.us.sentry.io
    for (const host of ["https://*.ingest.sentry.io", "https://*.ingest.us.sentry.io", "https://*.ingest.de.sentry.io"]) {
      expect(connect.split(" ")).toContain(host);
    }
    expect(connect).not.toMatch(/\s\*(\s|$)|https:\/\/\*\.sentry\.io/);
    // 'wasm-unsafe-eval' lets the Atlas voice engine (WebAssembly) start. It does not allow eval() or inline scripts.
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';");
    expect(csp).toContain("worker-src 'self';");
    // The only package store entry is one fixed version of the voice model, as a download, never as a script
    expect(csp.match(/\S*jsdelivr\S*/g)).toEqual(["https://cdn.jsdelivr.net/npm/kokoro-q8-shards@1.0.0/"]);
  });

  it("allows Atlas Fixer and Atlas Code on this computer only: exact loopback origins, no wildcard, no other http", () => {
    const csp: string = JSON.parse(vercelRaw).headers[0].headers.find(
      (h: { key: string }) => h.key === "Content-Security-Policy",
    ).value;
    const connect = csp.split(";").map((d) => d.trim()).find((d) => d.startsWith("connect-src"))!;
    const entries = connect.split(" ");
    expect(entries).toContain("http://127.0.0.1:8787");
    expect(entries).toContain("http://localhost:8787");
    expect(entries.filter((e) => e.startsWith("http:"))).toEqual([
      "http://127.0.0.1:8787",
      "http://localhost:8787",
      "http://127.0.0.1:8765",
      "http://localhost:8765",
    ]);
    expect(entries).not.toContain("*");
    expect(entries).not.toContain("http:");
  });
});
