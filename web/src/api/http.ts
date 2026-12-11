import { reportError, routeLabel } from "../lib/monitoring";
import { ApiError, errorFromResponse, isAbort } from "./errors";

export type TokenGetter = () => Promise<string | null>;

export interface HttpOptions {
  body?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function makeHttp(baseUrl: string, getToken: TokenGetter, fetchImpl?: typeof fetch) {
  const base = baseUrl.replace(/\/+$/, "");
  return async function request<T>(method: string, path: string, opts: HttpOptions = {}): Promise<T> {
    const token = await getToken();
    const headers: Record<string, string> = { Accept: "application/json", ...(opts.headers ?? {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (!opts.form && opts.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await (fetchImpl ?? fetch)(base + path, {
        method,
        headers,
        body: opts.form ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)),
        signal: opts.signal,
      });
    } catch (e) {
      if (isAbort(e)) throw e;
      const err = new ApiError({ status: 0, code: "network", message: "Network error" });
      reportError(err, { route: routeLabel(method, path) }); // no-op without VITE_SENTRY_DSN
      throw err;
    }
    if (!res.ok) {
      const err = await errorFromResponse(res);
      reportError(err, { route: routeLabel(method, path) }); // 5xx only; never a body
      throw err;
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  };
}
