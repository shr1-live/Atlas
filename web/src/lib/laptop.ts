import { type Api, type AskResponse, type LocalHealth, type Source } from "../api";
import { checkAnswer } from "./guard";
import type { LocalAgentState } from "./useLocalAgent";

/** The laptop model asks Ollama through Atlas Fixer. Retrieval stays on the hosted service; the answer is written and checked here. */

export const PULL_HINT = "no model installed: run ollama pull qwen2.5:7b-instruct";
export const NOTE_UNVERIFIED = "The laptop model's answer could not be verified, so this is quoted from your documents.";
const GENERATE_TIMEOUT_MS = 180_000;

export interface LaptopState {
  /** Ready to answer now. */
  ok: boolean;
  /** Plain reason when not ready (null when ready). */
  reason: string | null;
  /** Ollama is installed but not running: "Start Ollama" can help. */
  canStart: boolean;
  model: string | null;
}

/** What the Model menu says about the laptop entry, from the local agent's own health (never from the hosted status). */
export function laptopState(agent: Pick<LocalAgentState, "state" | "health">, online: boolean, started?: { models: string[] } | null): LaptopState {
  const no = (reason: string, canStart = false): LaptopState => ({ ok: false, reason, canStart, model: null });
  if (!online) return no("needs a connection: Atlas still finds the passages on the hosted service");
  const up = agent.state === "ok" || (agent.state === "checking" && agent.health !== null); // a re-check keeps the last answer
  if (started && up) return fromEngine({ available: true, models: started.models });
  if (!up) return no("needs the local agent (Settings > Local agent)");
  const e = agent.health?.engines.find((x) => x.id === "ollama");
  if (!e) return no("Ollama is not installed");
  return fromEngine(e);
}

function fromEngine(e: NonNullable<LocalHealth["engines"][number]> | { available: boolean; models?: string[]; installed?: boolean; model?: string | null }): LaptopState {
  if (!e.available) {
    if (e.installed === false) return { ok: false, reason: "Ollama is not installed", canStart: false, model: null };
    return { ok: false, reason: "Ollama is installed but not running", canStart: true, model: null };
  }
  if (Array.isArray(e.models) && e.models.length === 0) return { ok: false, reason: PULL_HINT, canStart: false, model: null };
  const model = ("model" in e && e.model) || e.models?.[0] || null;
  return { ok: true, reason: null, canStart: false, model };
}

const CITE = /\[(\d{1,2})\]/g;
/** "1. Connect to the VPN": the number of a step is not a fact. */
const LIST_NO = /^\s*\d{1,2}[.)]\s+/gm;
const NUM = /\d+(?:[.,]\d+)?/g;
const matches = (re: RegExp, s: string) => s.match(re) ?? [];

/** Port of `_verify` in ai/atlas_ai/service/ask.py: citations name real passages, and every number is in a cited passage. */
export function verifyAnswer(text: string, passages: { n: number; text: string }[]): number[] | null {
  const by = new Map(passages.map((p) => [p.n, p.text]));
  const cited = [...new Set(matches(CITE, text).map((m) => Number(m.slice(1, -1))))].sort((a, b) => a - b);
  if (cited.length === 0 || cited.some((n) => !by.has(n))) return null;
  const evidence = cited.map((n) => by.get(n)).join(" ");
  const have = new Set(matches(NUM, evidence).map((x) => x.replace(/,/g, "")));
  const said = matches(NUM, text.replace(LIST_NO, "").replace(CITE, "")).map((x) => x.replace(/,/g, ""));
  return said.every((x) => have.has(x)) ? cited : null;
}

/** Longer than the limit: cut at the last sentence end before it (a hard cut when there is none). */
export function cutAtSentence(text: string, max: number): string {
  if (!(max > 0) || text.length <= max) return text;
  const head = text.slice(0, max);
  let end = -1;
  for (const m of head.matchAll(/[.!?](?:\s*\[\d{1,2}\])*(?=\s|$)/g)) end = m.index + m[0].length;
  return (end > 0 ? head.slice(0, end) : head).trimEnd();
}

export interface LaptopHooks {
  previous?: string;
  signal: AbortSignal;
  documentId?: string;
  onStatus: (phase: "searching" | "writing") => void;
  onDelta: (text: string) => void;
  onStats: (s: { tokens: number; tokens_per_s: number | null; model: string | null }) => void;
  onReset: () => void;
  /** Test hook: generation time limit in ms. */
  timeoutMs?: number;
}
export interface LaptopResult {
  resp: AskResponse;
  /** A quiet line to show before the answer (the laptop answer fell back to quotes). */
  note: string | null;
  /** The answer came from the hosted quote, not the laptop model. */
  fellBack: boolean;
}

const noEvidence = (id: string): AskResponse => ({
  request_id: id, answer: "", refused: true, reason: "no_evidence", cited: 0, generator: "llm", fallback_reason: null, sources: [],
});

/**
 * Documents mode with the laptop model. The question goes only to the hosted service (retrieval) and the prompt only to
 * the person's own local agent. The streamed text is grey and never an answer until it passes the same checks as the server.
 */
export async function askWithLaptop(api: Api, question: string, h: LaptopHooks): Promise<LaptopResult> {
  const local = api.local;
  h.onStatus("searching");
  const ctx = await api.ai.askContext(question, { documentId: h.documentId, previous: h.previous, signal: h.signal });
  const read = ctx.standalone_question ? { standalone_question: ctx.standalone_question } : {};
  if (ctx.refused) return { resp: { ...ctx, answer: ctx.answer ?? "", generator: ctx.generator ?? "extractive", sources: ctx.sources ?? [] }, note: null, fellBack: false };

  const fallback = async (): Promise<LaptopResult> => {
    h.onReset();
    const resp = await api.ai.ask(question, { documentId: h.documentId, provider: "extractive", previous: h.previous, signal: h.signal });
    return { resp, note: resp.refused ? null : NOTE_UNVERIFIED, fellBack: true };
  };
  if (!local) return fallback();

  h.onStatus("writing");
  // One signal: Stop (outer) or the time limit cancels the fetch, which cancels generation on the laptop.
  const inner = new AbortController();
  const stop = () => inner.abort();
  h.signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, h.timeoutMs ?? GENERATE_TIMEOUT_MS);
  let text = "";
  let tokens = 0;
  type Done = { text: string; tokens_out: number; tokens_per_s: number | null; model: string | null; seconds: number };
  const box: { final: Done | null } = { final: null };
  let failed = false;
  try {
    await local.generate(
      { system: ctx.system, prompt: ctx.prompt, max_tokens: null },
      (e) => {
        if (e.type === "token") {
          text += e.text;
          tokens++;
          h.onDelta(e.text);
        } else if (e.type === "stats") h.onStats({ tokens: e.tokens, tokens_per_s: e.tokens_per_s, model: e.model });
        else if (e.type === "done") box.final = e;
        else failed = true;
      },
      { signal: inner.signal },
    );
  } catch (e) {
    if (h.signal.aborted) throw e; // Stop: nothing to fall back to
    failed = true; // unreachable, busy (429), refused, or the time limit
  } finally {
    clearTimeout(timer);
    h.signal.removeEventListener("abort", stop);
  }
  if (h.signal.aborted) throw new DOMException("Aborted", "AbortError");
  const done = box.final;
  if (failed || !done) return fallback();

  const raw = cutAtSentence((done.text || text).trim(), ctx.max_chars);
  // Same as the server: a reply that starts with REFUSE is a refusal.
  if (raw.toUpperCase().startsWith("REFUSE")) {
    h.onReset();
    return { resp: { ...noEvidence(ctx.request_id), ...read, generation: gen(done, tokens) }, note: null, fellBack: false };
  }
  const cited = verifyAnswer(raw, ctx.passages);
  if (!cited || checkAnswer(raw, ctx.passages, `${ctx.system}\n${ctx.prompt}`, `${question} ${h.previous ?? ""}`)) return fallback();
  const sources: Source[] = ctx.sources.filter((s) => cited.includes(s.n));
  const resp: AskResponse = {
    request_id: ctx.request_id,
    answer: raw,
    ...read,
    refused: false,
    reason: null,
    cited: cited.length,
    generator: "llm",
    fallback_reason: null,
    sources,
    generation: gen(done, tokens),
  };
  return { resp, note: null, fellBack: false };
}

function gen(d: { tokens_out: number; tokens_per_s: number | null; model: string | null; seconds: number }, counted: number) {
  return { provider: "ollama", model: d.model, tokens_out: d.tokens_out ?? counted, tokens_per_s: d.tokens_per_s, seconds: d.seconds };
}
