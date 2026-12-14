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
      throw new ApiError({ status: 0, code: "network", message: "Network error" });
    }
    if (!res.ok) throw await errorFromResponse(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  };
}
