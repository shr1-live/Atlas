/** One spoken sentence with several orders: "open Chrome, turn the volume up, and then what's new". */

const ASKS = /^(?:what|how|when|which|who|where|why|is|are|do|does|can|summari[sz]e|compare)\b/i;
const SEP = /\s*[,;.]?\s*\b(and then|and after that|after that|and also|then|and)\b\s*,?\s*|\s*[,;]\s+|\.\s+/gi;
/** After these the words are free text, so a plain "and" belongs to them: "remind me to call Raj and open the door". */
const FREE = /^(?:type|write|enter|dictate|draft|compose|remind|remember|note|don'?t forget|search|google|look up|build|create|make|develop|generate|design|prepare|i need|i want|when i say|whenever i say|add|change|i (?:always|never|usually|generally|prefer|like|love|hate|don'?t like)|always|never|from now on|my favou?rite)\b/i;
/** "When I say sick leave does it need a certificate" is a question, not a routine. */
const QUESTION = /\b(?:what|how|why|who|which|does|do i|do we|is it|is that|can i|should i|must i|will)\b/i;
const VERB = /^(open|close|start|launch)\s/i;
export const MAX_STEPS = 10;

/**
 * The orders in the order they were said, or the whole sentence when it is not surely several ones. `isStep`: would these words alone
 * be an order? A part that is none stays with the part before it, so "find the travel and expense policy" is never cut.
 */
export function splitSteps(said: string, isStep: (t: string) => boolean): string[] {
  const text = said.trim().replace(/[.!?]+$/, "");
  const parts: { sep: string; word: string; text: string }[] = [];
  let at = 0;
  let sep = "";
  let word = "";
  for (const m of text.matchAll(SEP)) {
    parts.push({ sep, word, text: text.slice(at, m.index) });
    [sep, word, at] = [m[0], (m[1] ?? "").toLowerCase(), m.index + m[0].length];
  }
  parts.push({ sep, word, text: text.slice(at) });
  const steps: string[] = [];
  for (const p of parts) {
    const t = p.text.trim();
    if (!t && steps.length) continue;
    const last = steps[steps.length - 1];
    if (last === undefined) {
      if (t) steps.push(t);
      continue;
    }
    const then = /then|after that/.test(p.word);
    const free = FREE.test(last) && !(then && isStep(t)) && !(/^(?:open|show|start) it(?: to me)?$/i.test(t) && /^(?:build|create|make|develop|generate|design|prepare)\b/i.test(last));
    const verb = VERB.exec(last)?.[1];
    if (!free && (isStep(t) || (t.split(/\s+/).length >= 3 && (then || ASKS.test(t))))) steps.push(t);
    else if (!free && verb && isStep(last) && isStep(`${verb} ${t}`)) steps.push(`${verb} ${t}`); // "open Chrome and Excel"
    else steps[steps.length - 1] = `${last}${p.sep}${p.text}`;
  }
  return steps.length > 1 && steps.length <= MAX_STEPS && isStep(steps[0]) ? steps : [said];
}

const words = (t: string) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\s+/g, " ").trim();
export const phraseOf = (t: string) => words(t).replace(/^(?:hey |hi )?(?:atlas|jarvis) /, "").replace(/ (?:atlas|jarvis|please)$/, "");

/**
 * "When I say good night, lock my computer and pause the music." Speech has no commas, so the shortest phrase whose rest is all orders
 * wins. null: no such sentence. `steps` empty: it is one, but the orders were not understood.
 */
export function routineWish(said: string, isStep: (t: string) => boolean): { phrase: string; steps: string[] } | null {
  const m = /^when(?:ever)? i say[,:]? (.+)$/i.exec(said.trim().replace(/[.!?]+$/, ""));
  if (!m) return null;
  const all = m[1].split(/\s+/);
  for (let n = 1; n <= Math.min(5, all.length - 1); n++) {
    const rest = all.slice(n).join(" ").replace(/^(?:then|you should|you must|please|i want you to|do)\s+/i, "");
    const phrase = phraseOf(all.slice(0, n).join(" "));
    if (all[n - 1].endsWith(",") || !all.slice(0, -1).some((x) => x.endsWith(",")) || n > all.findIndex((x) => x.endsWith(","))) {
      const steps = splitSteps(rest, isStep);
      if (phrase && steps.every(isStep)) return { phrase, steps };
    }
  }
  return QUESTION.test(m[1]) ? null : { phrase: "", steps: [] };
}
