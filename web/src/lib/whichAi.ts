import { useEffect, useState } from "react";
import type { LlmStatus } from "../api";
import { useApp } from "../context";

const AI_NAME: Record<string, string> = { gemini: "Google Gemini", claude: "Anthropic Claude", ollama: "Ollama", llamacpp: "llama.cpp" };
export const aiName = (id: string) => AI_NAME[id] ?? id;
const OUTSIDE = ["gemini", "claude"];

/** Which AI the server uses now. null: not known yet, or the server did not say it. */
export function useLlmStatus(): LlmStatus | null {
  const { api } = useApp();
  const [s, setS] = useState<LlmStatus | null>(null);
  useEffect(() => {
    const c = new AbortController();
    Promise.resolve()
      .then(() => api.ai.llmStatus({ signal: c.signal }))
      .then((x) => c.signal.aborted || setS(x), () => {});
    return () => c.abort();
  }, [api]);
  return s;
}

export const noAi = (s: LlmStatus | null) => s?.default === "extractive";

/** Where a text goes, so that a person can decide what to put in. Outside: the provider's own rules hold there. */
export function goesTo(s: LlmStatus | null, picked = ""): string {
  const ids = picked ? [picked] : [s?.default, ...(s?.backup ?? [])].filter((x): x is string => !!x && x !== "extractive");
  const outside = ids.filter((x) => OUTSIDE.includes(x));
  if (ids.length && !outside.length) return `${ids.map(aiName).join(" or ")}, an AI on the company's own computer. Atlas does not keep it.`;
  const who = outside.length ? `${outside.map(aiName).join(" or ")}, an outside service` : "an outside AI service";
  return `${who}. Atlas does not keep it, but that service may, above all on a free plan. Use nothing private.`;
}
