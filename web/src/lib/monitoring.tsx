import { Component, type ErrorInfo, type ReactNode } from "react";
import type { Breadcrumb, ErrorEvent, EventHint } from "@sentry/react";
import { ApiError } from "../api/errors";

/**
 * Error tracking (Sentry). Off unless VITE_SENTRY_DSN is set: without it the Sentry code is never
 * downloaded and no request is made. With it, only errors are sent: no tracing, no session replay,
 * no breadcrumbs, no sessions. SDK v11 replaced sendDefaultPii with dataCollection, whose defaults
 * collect more, so every category is switched off here. Every event also goes through scrubEvent:
 * no headers, cookies, bodies, query strings or URL fragments (invite tokens live in the fragment on
 * /accept-invite), no user.
 */

type SentryModule = typeof import("@sentry/react");

export interface MonitoringEnv {
  VITE_SENTRY_DSN?: string;
  VITE_SENTRY_ENVIRONMENT?: string;
  VITE_SENTRY_RELEASE?: string;
  /** Set by Vercel when system env vars are exposed (production, preview, development). */
  VITE_VERCEL_ENV?: string;
  /** Set by Vercel: the git SHA of the deployment. */
  VITE_VERCEL_GIT_COMMIT_SHA?: string;
  [key: string]: unknown;
}

let ready: Promise<SentryModule | null> = Promise.resolve(null);

/** Integrations that hold no user data. Breadcrumbs, console capture and sessions are left out. */
const KEEP_INTEGRATIONS = new Set([
  "EventFilters",
  "InboundFilters",
  "FunctionToString",
  "BrowserApiErrors",
  "GlobalHandlers",
  "LinkedErrors",
  "Dedupe",
  "HttpContext",
]);
const SAFE_CONTEXTS = new Set(["browser", "os", "device", "react", "trace"]);

/** Path only: no query string and no fragment. */
export function stripUrl(url: unknown): string | undefined {
  return typeof url === "string" ? url.split("#")[0].split("?")[0] : undefined;
}

/** beforeSend: keep what helps find the bug, drop anything that could hold user data. */
export function scrubEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent | null {
  const original = hint?.originalException;
  // A 4xx is an expected answer (not found, not allowed, validation), not a bug.
  if (original instanceof ApiError && original.status !== 0 && original.status < 500) return null;
  if (event.request) {
    const url = stripUrl(event.request.url);
    event.request = url ? { url } : {};
  }
  // Error text can quote a response body (e.g. a JSON SyntaxError): keep it only for our own ApiError, whose text is server-made.
  if (!(original instanceof ApiError)) {
    for (const v of event.exception?.values ?? []) if (v.value) v.value = "[redacted]";
    if (event.message) event.message = "[redacted]";
  }
  delete event.breadcrumbs;
  delete event.user;
  delete event.extra;
  delete event.server_name;
  if (typeof event.transaction === "string") event.transaction = stripUrl(event.transaction);
  if (event.contexts) {
    event.contexts = Object.fromEntries(Object.entries(event.contexts).filter(([k]) => SAFE_CONTEXTS.has(k)));
  }
  return event;
}

function environmentOf(env: MonitoringEnv): string {
  const named = env.VITE_SENTRY_ENVIRONMENT?.trim();
  if (named) return named;
  return env.VITE_VERCEL_ENV?.trim() || "development";
}

/** Start Sentry when VITE_SENTRY_DSN is set. Resolves true when it started. Call before the first render. */
export function initMonitoring(env: MonitoringEnv): Promise<boolean> {
  const dsn = env.VITE_SENTRY_DSN?.trim();
  if (!dsn) return Promise.resolve(false);
  ready = import("@sentry/react")
    .then((S) => {
      S.init({
        dsn,
        environment: environmentOf(env),
        release: env.VITE_SENTRY_RELEASE?.trim() || env.VITE_VERCEL_GIT_COMMIT_SHA?.trim() || undefined,
        // The v11 replacement for sendDefaultPii: false. Every category off (the defaults are on).
        dataCollection: {
          userInfo: false,
          cookies: false,
          httpHeaders: false,
          httpBodies: [],
          urlQueryParams: false,
          graphQL: { document: false, variables: false },
          genAI: { inputs: false, outputs: false },
          mcp: { inputs: false, outputs: false },
          databaseQueryData: false,
          queues: false,
          stackFrameVariables: false,
        },
        sendClientReports: false,
        // No tracing: no sentry-trace or baggage headers on calls to the API (CORS would refuse them).
        tracePropagationTargets: [],
        integrations: (defaults) => defaults.filter((i) => KEEP_INTEGRATIONS.has(i.name)),
        beforeBreadcrumb: (_crumb: Breadcrumb): null => null,
        beforeSend: scrubEvent,
      });
      return S;
    })
    .catch(() => null); // the chunk could not load: the app still works, nothing is reported
  return ready.then((S) => S !== null);
}

/** Route label without ids or query: "GET /api/v1/documents/:id". */
export function routeLabel(method: string, path: string): string {
  const clean = (stripUrl(path) ?? "")
    .split("/")
    .map((seg) => (/^[0-9a-f-]{8,}$/i.test(seg) || /^\d+$/.test(seg) ? ":id" : seg))
    .join("/");
  return `${method.toUpperCase()} ${clean}`;
}

/**
 * Report an API failure. Only a 5xx answer or a network failure (status 0) is sent, never a 4xx.
 * Only the status, error code, request id and route label are attached: never a request or response body.
 */
export function reportError(err: unknown, ctx: { route: string }): void {
  if (err instanceof ApiError && err.status !== 0 && err.status < 500) return;
  void ready.then((S) => {
    if (!S) return;
    S.withScope((scope) => {
      scope.setTag("route", ctx.route);
      if (err instanceof ApiError) {
        scope.setTag("status", String(err.status));
        scope.setTag("code", err.code);
        if (err.requestId) scope.setTag("request_id", err.requestId);
      }
      S.captureException(err);
    });
  });
}

/** Turn reporting off again (tests). */
export function resetMonitoringForTests(): void {
  ready = Promise.resolve(null);
}

interface BoundaryState {
  failed: boolean;
  /** The error's name, message and the top of its stack, so a person can copy it into a report. Plain text only. */
  detail?: string;
}

/** What went wrong in one short text: "TypeError: x is undefined" and the first lines of where. Never HTML. */
export function describeCrash(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, 300);
  const where = (error.stack ?? "").split("\n").slice(1, 5).map((l) => l.trim()).join("\n");
  return `${error.name}: ${error.message}${where ? "\n" + where : ""}`.slice(0, 700);
}

/** Catches a crash while rendering, reports it (when Sentry is on) and shows a plain message. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { failed: false };

  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { failed: true, detail: describeCrash(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Atlas page crash:", error, info.componentStack);
    void ready.then((S) => {
      if (!S) return;
      S.withScope((scope) => {
        scope.setTag("route", "render");
        scope.setContext("react", { componentStack: info.componentStack ?? "" });
        S.captureException(error);
      });
    });
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="notice notice-error" role="alert" data-kind="error">
        <p className="notice-title">Something went wrong</p>
        <p>The page could not be shown. Reload to try again.</p>
        {this.state.detail && (
          <details>
            <summary>Technical details (copy these into a report)</summary>
            <pre className="crash-detail">{this.state.detail}</pre>
          </details>
        )}
        <button type="button" className="btn" onClick={() => window.location.reload()}>
          Reload
        </button>
      </div>
    );
  }
}
