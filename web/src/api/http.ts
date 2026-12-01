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
      throw new ApiError({ status: 0, code: "network", message: "Network error" });
    }
    if (!res.ok) throw await errorFromResponse(res);
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  };
}
