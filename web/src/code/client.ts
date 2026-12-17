import { ApiError } from "../api";
import type {
  CodeClient,
  CodeEvent,
  CodeInfo,
  CommandResult,
  FileEntry,
  GitState,
  Mode,
  PermissionDecision,
  Project,
  SavedSession,
  SessionState,
} from "./types";

/**
 * Client for the local Atlas Code server (`python -m atlas_ai.harness serve`).
 * The token is kept in sessionStorage for this tab only, sent in the Authorization header,
 * and never put in a URL or a log.
 */
const TOKEN_KEY = "atlas-code-token";
const URL_KEY = "atlas-code-url";
export const DEFAULT_CODE_URL = "http://127.0.0.1:8765";

function store(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Only http(s) URLs on this machine are accepted: the server runs commands, so it must be local. */
export function cleanCodeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) return null;
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}

/** Reads a text/event-stream body and calls onEvent per `data:` record. */
export async function readSse(body: ReadableStream<Uint8Array>, onEvent: (e: CodeEvent) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const data = chunk
        .split("\n")
        .filter((l) => l.startsWith("data: "))
        .map((l) => l.slice(6))
        .join("\n");
      if (!data || data === "{}") continue;
      try {
        const parsed = JSON.parse(data) as CodeEvent;
        if (parsed && typeof parsed.type === "string") onEvent(parsed);
      } catch {
        /* a broken record is skipped */
      }
    }
  }
}

const q = (project?: string) => (project ? `&project=${encodeURIComponent(project)}` : "");

export function createRealCodeClient(defaultUrl?: string): CodeClient {
  const s = store();
  let base = cleanCodeUrl(s?.getItem(URL_KEY) ?? "") ?? cleanCodeUrl(defaultUrl ?? "") ?? DEFAULT_CODE_URL;
  let token = s?.getItem(TOKEN_KEY) ?? "";

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError({ status: 0, code: "unreachable", message: `Atlas Code server is not reachable at ${base}. Start it with: python -m atlas_ai.harness serve` });
    }
    if (!res.ok) {
      let code = "error";
      let message = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        code = j?.error?.code ?? code;
        message = j?.error?.message ?? message;
      } catch {
        /* no body */
      }
      throw new ApiError({ status: res.status, code: code, message: message });
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  const client: CodeClient = {
    kind: "real",
    get baseUrl() {
      return base;
    },
    hasToken: () => token.length > 0,
    setToken(t: string, url?: string) {
      token = t.trim();
      const clean = url ? cleanCodeUrl(url) : null;
      if (clean) base = clean;
      s?.setItem(TOKEN_KEY, token);
      s?.setItem(URL_KEY, base);
    },
    forget() {
      token = "";
      s?.removeItem(TOKEN_KEY);
    },
    info: () => call<CodeInfo>("GET", "/v1/code/info"),
    createSession: (opts) => call<SessionState>("POST", "/v1/code/sessions", opts ?? {}),
    sessions: (project) =>
      call<{ saved: SavedSession[] }>("GET", project ? `/v1/code/projects/${encodeURIComponent(project)}/sessions` : "/v1/code/sessions"),
    projects: () => call<{ default: string; projects: Project[] }>("GET", "/v1/code/projects"),
    addProject: (path, name) => call<Project>("POST", "/v1/code/projects", { path, name }),
    updateProject: (id, patch) => call<Project>("PATCH", `/v1/code/projects/${encodeURIComponent(id)}`, patch),
    removeProject: (id) => call<void>("DELETE", `/v1/code/projects/${encodeURIComponent(id)}`),
    rewind: (sid, opts) => call("POST", `/v1/code/sessions/${encodeURIComponent(sid)}/rewind`, opts),
    async send(sessionId, text, onEvent, signal) {
      let res: Response;
      try {
        res = await fetch(`${base}/v1/code/sessions/${encodeURIComponent(sessionId)}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify({ text }),
          signal,
        });
      } catch (e) {
        if ((e as Error)?.name === "AbortError") return;
        throw new ApiError({ status: 0, code: "unreachable", message: `Atlas Code server is not reachable at ${base}.` });
      }
      if (!res.ok || !res.body) {
        let message = `HTTP ${res.status}`;
        try {
          message = (await res.json())?.error?.message ?? message;
        } catch {
          /* no body */
        }
        throw new ApiError({ status: res.status, code: "send_failed", message: message });
      }
      await readSse(res.body, onEvent);
    },
    getSession: (sid) => call<SessionState>("GET", `/v1/code/sessions/${encodeURIComponent(sid)}`),
    answer: (sid, rid, decision: PermissionDecision) =>
      call<void>("POST", `/v1/code/sessions/${encodeURIComponent(sid)}/permissions/${encodeURIComponent(rid)}`, { decision }),
    interrupt: (sid) => call<void>("POST", `/v1/code/sessions/${encodeURIComponent(sid)}/interrupt`),
    setMode: (sid, mode: Mode) => call<SessionState>("PATCH", `/v1/code/sessions/${encodeURIComponent(sid)}`, { mode }),
    command: (sid, line) => call<CommandResult>("POST", `/v1/code/sessions/${encodeURIComponent(sid)}/command`, { line }),
    files: (path = ".", project) =>
      call<{ path: string; entries: FileEntry[] }>("GET", `/v1/code/files?path=${encodeURIComponent(path)}${q(project)}`),
    file: (path, project) => call("GET", `/v1/code/file?path=${encodeURIComponent(path)}${q(project)}`),
    git: (project) => call<GitState>("GET", `/v1/code/git${project ? `?project=${encodeURIComponent(project)}` : ""}`),
    async tts(text, voice) {
      try {
        const res = await fetch(`${base}/v1/code/tts`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ text, voice }),
        });
        if (!res.ok) return null;
        return await res.blob();
      } catch {
        return null;
      }
    },
  };
  return client;
}
