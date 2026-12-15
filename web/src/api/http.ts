import { reportError, routeLabel } from "../lib/monitoring";
import { ApiError, errorFromResponse, isAbort } from "./errors";

export type TokenGetter = () => Promise<string | null>;

export interface HttpOptions {
  body?: unknown;
  form?: FormData;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export interface CsvDownload {
  blob: Blob;
  filename: string;
  /** True when the server cut the file at its row limit. */
  truncated: boolean;
}

/** GET a file with the bearer token in the header (never in the URL). */
export function makeDownload(baseUrl: string, getToken: TokenGetter, fetchImpl?: typeof fetch) {
  const base = baseUrl.replace(/\/+$/, "");
  return async function download(path: string, signal?: AbortSignal): Promise<CsvDownload> {
    const token = await getToken();
    const headers: Record<string, string> = { Accept: "text/csv" };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await (fetchImpl ?? fetch)(base + path, { method: "GET", headers, signal });
    } catch (e) {
      if (isAbort(e)) throw e;
      throw new ApiError({ status: 0, code: "network", message: "Network error" });
    }
    if (!res.ok) throw await errorFromResponse(res);
    const name = /filename="?([A-Za-z0-9._-]+)"?/.exec(res.headers.get("Content-Disposition") ?? "")?.[1];
    return {
      blob: await res.blob(),
      filename: name ?? "atlas-audit.csv",
      truncated: res.headers.get("X-Row-Limit-Reached") === "true",
    };
  };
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

/** One server-sent event: its name and parsed JSON data. */
export interface SseEvent {
  event: string;
  data: unknown;
}

/**
 * POST and read a text/event-stream reply (fetch + ReadableStream; EventSource cannot POST or send a token).
 * Errors before the stream starts come back as the normal JSON error (thrown as ApiError, like request()).
 * Returns null when the server has no such route (404/405), so the caller can fall back to the plain call.
 */
export function makeStream(baseUrl: string, getToken: TokenGetter, fetchImpl?: typeof fetch) {
  const base = baseUrl.replace(/\/+$/, "");
  return async function stream(
    path: string,
    body: unknown,
    onEvent: (e: SseEvent) => void,
    signal?: AbortSignal,
  ): Promise<boolean | null> {
    const token = await getToken();
    const headers: Record<string, string> = { Accept: "text/event-stream", "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
      res = await (fetchImpl ?? fetch)(base + path, { method: "POST", headers, body: JSON.stringify(body), signal });
    } catch (e) {
      if (isAbort(e)) throw e;
      const err = new ApiError({ status: 0, code: "network", message: "Network error" });
      reportError(err, { route: routeLabel("POST", path) });
      throw err;
    }
    if (res.status === 404 || res.status === 405) {
      // An older server without this route says only "Not found." (or 405); a missing document says which thing.
      const err = await errorFromResponse(res);
      if (res.status === 404 && err.message && err.message !== "Not found.") throw err;
      return null;
    }
    if (!res.ok) {
      const err = await errorFromResponse(res);
      reportError(err, { route: routeLabel("POST", path) });
      throw err;
    }
    if (!res.body) return null;
    await readSse(res.body, onEvent);
    return true;
  };
}

/** Read a text/event-stream body and call onEvent for each event with JSON data. Unknown event names are passed on; callers ignore what they do not know. */
export async function readSse(stream: ReadableStream<Uint8Array>, onEvent: (e: SseEvent) => void): Promise<void> {
  const reader = stream.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const flush = (chunk: string) => {
    let event = "message";
    const data: string[] = [];
    for (const line of chunk.split(/\r?\n/)) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (!data.length) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data.join("\n"));
    } catch {
      return; // a broken event is skipped; the final "done" decides the answer
    }
    onEvent({ event, data: parsed });
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.search(/\r?\n\r?\n/)) >= 0) {
      const m = /\r?\n\r?\n/.exec(buf.slice(i))!;
      flush(buf.slice(0, i));
      buf = buf.slice(i + m[0].length);
    }
  }
  if (buf.trim()) flush(buf);
}
