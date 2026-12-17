import type { CodeEvent, Mode, Todo, TranscriptEntry, Usage } from "./types";

export interface PermissionAsk {
  request_id: string;
  reason: string;
  always_rule: string;
}

export type Item =
  | { kind: "user"; id: string; text: string }
  | { kind: "text"; id: string; text: string; streaming?: boolean }
  | {
      kind: "tool";
      id: string;
      name: string;
      input: Record<string, unknown>;
      summary: string;
      status: "running" | "waiting" | "ok" | "error" | "denied";
      content?: string;
      meta?: Record<string, unknown>;
      permission?: PermissionAsk;
      decision?: string;
    }
  | { kind: "verify"; id: string; command: string; ok: boolean; output: string; attempt: number }
  | { kind: "note"; id: string; text: string; tone: "info" | "error" | "command" };

export interface View {
  items: Item[];
  todos: Todo[];
  usage: Usage;
  contextTokens: number;
  running: boolean;
  mode: Mode;
  /** The permission prompt that is open now, if any. */
  waiting: string | null;
  lastText: string;
}

export const EMPTY_USAGE: Usage = { input_tokens: 0, output_tokens: 0, cost_usd: 0, model_calls: 0 };

export function initialView(mode: Mode = "default"): View {
  return { items: [], todos: [], usage: EMPTY_USAGE, contextTokens: 0, running: false, mode, waiting: null, lastText: "" };
}

let seq = 0;
const nid = (p: string) => `${p}-${++seq}`;

function str(v: unknown, d = ""): string {
  return typeof v === "string" ? v : d;
}

export type Action =
  | { type: "event"; event: CodeEvent }
  | { type: "start"; text: string }
  | { type: "end" }
  | { type: "note"; text: string; tone?: "info" | "error" | "command" }
  | { type: "mode"; mode: Mode }
  | { type: "reset"; mode: Mode }
  | { type: "rewind"; turns: number; files: string[]; prompt: string }
  | { type: "load"; transcript: TranscriptEntry[]; todos: Todo[]; usage: Usage; contextTokens: number; mode: Mode };

export function reduce(v: View, a: Action): View {
  switch (a.type) {
    case "start":
      return { ...v, running: true, items: [...v.items, { kind: "user", id: nid("u"), text: a.text }] };
    case "end":
      v = closeStreaming(v);
      return {
        ...v,
        running: false,
        waiting: null,
        items: v.items.map((it) => (it.kind === "tool" && (it.status === "running" || it.status === "waiting") ? { ...it, status: "error", content: it.content ?? "Stopped." } : it)),
      };
    case "note":
      return { ...v, items: [...v.items, { kind: "note", id: nid("n"), text: a.text, tone: a.tone ?? "info" }] };
    case "mode":
      return { ...v, mode: a.mode };
    case "reset":
      return initialView(a.mode);
    case "rewind": {
      // Drop the last `turns` requests from the view, the same way the server drops them.
      const userIdx = v.items.map((it, i) => (it.kind === "user" ? i : -1)).filter((i) => i >= 0);
      const cut = userIdx.length >= a.turns ? userIdx[userIdx.length - a.turns] : 0;
      const note = `Rewound to before "${a.prompt}". ${a.files.length ? `Files put back: ${a.files.join(", ")}.` : "No files to put back."}`;
      return { ...v, items: [...v.items.slice(0, cut), { kind: "note", id: nid("n"), text: note, tone: "info" }] };
    }
    case "load":
      return { ...initialView(a.mode), items: transcriptToItems(a.transcript), todos: a.todos, usage: a.usage, contextTokens: a.contextTokens };
    case "event":
      return applyEvent(v, a.event);
  }
}

function closeStreaming(v: View): View {
  const last = v.items[v.items.length - 1];
  if (!last || last.kind !== "text" || !last.streaming) return v;
  // A run that ends in an error or a stop never sends assistant_text, so close the bubble here:
  // otherwise the next reply's deltas are appended to this one.
  return { ...v, items: [...v.items.slice(0, -1), { kind: "text", id: last.id, text: last.text }] };
}

function applyEvent(v: View, e: CodeEvent): View {
  const d = e.data ?? {};
  switch (e.type) {
    case "assistant_delta": {
      const piece = str(d.text);
      const last = v.items[v.items.length - 1];
      if (last && last.kind === "text" && last.streaming)
        return { ...v, items: [...v.items.slice(0, -1), { ...last, text: last.text + piece }] };
      return { ...v, items: [...v.items, { kind: "text", id: nid("t"), text: piece, streaming: true }] };
    }
    case "assistant_text": {
      const text = str(d.text);
      const last = v.items[v.items.length - 1];
      if (last && last.kind === "text" && last.streaming)
        return { ...v, lastText: text, items: [...v.items.slice(0, -1), { kind: "text", id: last.id, text }] };
      return { ...v, lastText: text, items: [...v.items, { kind: "text", id: nid("t"), text }] };
    }
    case "tool_use":
      return {
        ...v,
        items: [
          ...v.items,
          { kind: "tool", id: str(d.id, nid("tool")), name: str(d.name), input: (d.input as Record<string, unknown>) ?? {}, summary: str(d.summary), status: "running" },
        ],
      };
    case "tool_result": {
      const id = str(d.id);
      const meta = (d.meta as Record<string, unknown>) ?? {};
      const status = meta.denied ? "denied" : d.is_error ? "error" : "ok";
      return {
        ...v,
        items: v.items.map((it) => (it.kind === "tool" && it.id === id ? { ...it, status, content: str(d.content), meta, permission: undefined } : it)),
      };
    }
    case "permission_request": {
      const tid = str(d.tool_use_id);
      const ask: PermissionAsk = { request_id: str(d.request_id), reason: str(d.reason), always_rule: str(d.always_rule) };
      return {
        ...v,
        waiting: ask.request_id,
        items: v.items.map((it) => (it.kind === "tool" && it.id === tid ? { ...it, status: "waiting", permission: ask } : it)),
      };
    }
    case "permission_decision": {
      const rid = str(d.request_id);
      const note = str(d.note);
      const items = v.items.map((it) =>
        it.kind === "tool" && it.permission?.request_id === rid
          ? { ...it, status: (d.decision === "deny" ? "denied" : "running") as "denied" | "running", permission: undefined, decision: str(d.decision) }
          : it,
      );
      return {
        ...v,
        waiting: v.waiting === rid ? null : v.waiting,
        items: note ? [...items, { kind: "note", id: nid("n"), text: `Not allowed: ${note}`, tone: "error" }] : items,
      };
    }
    case "todos":
      return { ...v, todos: (d.todos as Todo[]) ?? [] };
    case "usage": {
      const { context_tokens, ...u } = d as unknown as Usage & { context_tokens?: number };
      return { ...v, usage: { ...EMPTY_USAGE, ...u }, contextTokens: context_tokens ?? v.contextTokens };
    }
    case "verify":
      return {
        ...v,
        items: [...v.items, { kind: "verify", id: nid("v"), command: str(d.command), ok: !!d.ok, output: str(d.output), attempt: Number(d.attempt ?? 1) }],
      };
    case "compact":
      return { ...v, contextTokens: Number(d.after_tokens ?? v.contextTokens), items: [...v.items, { kind: "note", id: nid("n"), text: "Conversation compacted to free context.", tone: "info" }] };
    case "mode":
      return { ...v, mode: (str(d.mode) as Mode) || v.mode };
    case "session":
      return { ...v, mode: (str(d.mode) as Mode) || v.mode };
    case "error": {
      v = closeStreaming(v);
      return { ...v, items: [...v.items, { kind: "note", id: nid("n"), text: str(d.message, "Something went wrong"), tone: "error" }] };
    }
    case "status":
      return { ...v, items: [...v.items, { kind: "note", id: nid("n"), text: str(d.text), tone: "info" }] };
    case "done":
      return reduce(v, { type: "end" });
    default:
      return v;
  }
}

export function transcriptToItems(t: TranscriptEntry[]): Item[] {
  const items: Item[] = [];
  const results = new Map<string, { content: string; is_error: boolean }>();
  for (const m of t) for (const r of m.tool_results) results.set(r.tool_use_id, r);
  for (const m of t) {
    if (m.role === "user" && m.text) items.push({ kind: "user", id: nid("u"), text: m.text });
    if (m.role === "assistant") {
      if (m.text) items.push({ kind: "text", id: nid("t"), text: m.text });
      for (const u of m.tool_uses) {
        const r = results.get(u.id);
        items.push({
          kind: "tool",
          id: u.id,
          name: u.name,
          input: u.input ?? {},
          summary: String(u.input?.file_path ?? u.input?.command ?? u.input?.pattern ?? ""),
          status: r ? (r.is_error ? "error" : "ok") : "error",
          content: r?.content,
        });
      }
    }
  }
  return items;
}

/** Plain words for the voice assistant: no code blocks, no markdown marks. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/[*_#>]/g, "")
    .replace(/\b([\w-]+\/)+([\w.-]+):(\d+)\b/g, "$2 line $3")
    .replace(/\s+/g, " ")
    .trim();
}
