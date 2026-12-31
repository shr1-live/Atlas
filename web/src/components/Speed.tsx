import type { Generation } from "../api";

const ENGINE: Record<string, string> = { ollama: "Laptop", llamacpp: "llama.cpp", claude: "Claude", gemini: "Gemini", extractive: "No AI" };
const LONG: Record<string, string> = { ollama: "Laptop (Ollama)", llamacpp: "Local (llama.cpp)", claude: "Claude", gemini: "Gemini", extractive: "Extractive" };

const whole = (n: number) => Math.round(n);

/** "42 tokens/s · qwen2.5 · Laptop". Nothing at all when the speed is not known. For the eyes only (aria-hidden). */
export function LiveSpeed({ tokensPerS, model, engine, waiting }: { tokensPerS: number | null | undefined; model?: string | null; engine?: string | null; waiting?: boolean }) {
  if (tokensPerS == null || !Number.isFinite(tokensPerS)) {
    if (!waiting) return null;
    return (
      <p className="speed-live" role="status">
        Waiting for the model to start writing. A laptop model can take a minute or two before the first words.
      </p>
    );
  }
  const parts = [`${whole(tokensPerS)} tokens/s`, model, engine ? (ENGINE[engine] ?? engine) : null].filter(Boolean);
  return (
    <p className="speed-live" aria-hidden="true">
      {parts.join(" · ")}
    </p>
  );
}

/** The server's fallback_reason (ai/atlas_ai/service/ask.py), in plain words. */
const WHY_NO_AI: Record<string, string> = {
  key_rejected: "the AI key was refused; tell an admin",
  quota: "today's AI answers are used up",
  timeout: "the AI took too long",
  model_error: "the AI call failed; an admin can see why in the server log",
  unverified: "the AI's answer could not be checked against your documents",
  guard_reversed: "the AI said the opposite of your document, so its text is not shown",
  guard_unsupported: "the AI said something that is not in your document, so its text is not shown",
  guard_link: "the AI added a link that is not in your documents, so its text is not shown",
  guard_leak: "the AI repeated its own instructions, so its text is not shown",
};

/** What a finished answer says about who wrote it and how fast. Null when the server sent nothing. */
export function generationCaption(g: Generation | undefined, generator: "llm" | "extractive" | "general", fallbackReason?: string | null): string | null {
  if (generator === "extractive" || g?.provider === "extractive") {
    // The reason is said, or an admin cannot tell a full quota from a wrong key from no model at all
    const why = fallbackReason ? WHY_NO_AI[fallbackReason] : undefined;
    return why ? `Quoted from your documents · no AI (${why})` : "Quoted from your documents · no AI";
  }
  if (!g) return null;
  const parts: string[] = [LONG[g.provider] ?? g.provider];
  if (g.model) parts.push(g.model);
  if (g.tokens_per_s != null) parts.push(`${whole(g.tokens_per_s)} tokens/s`);
  if (Number.isFinite(g.seconds)) parts.push(`${g.seconds.toFixed(1)} s`);
  return parts.join(" · ");
}
