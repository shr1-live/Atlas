/**
 * Port of check_answer in ai/atlas_ai/service/guard.py, for the model on this laptop (its answer never passes the server).
 * Both are tested with the same cases: evals/guard_cases.jsonl. Change them together.
 */
const words = (t: string) => (t.match(/(?<![\p{L}\p{M}\p{N}_])[\p{L}\p{M}]+(?:['’]t(?![\p{L}\p{N}_]))?/gu) ?? []).map((w) => w.toLowerCase().replace(/’/g, "'"));
const set = (s: string) => new Set(s.split(" "));
const ENGLISH = set("the a an is are was be been of to in on for from and or you your it with by at as this that can may must will not no do does has have before after");
const NO = set("not no never none cannot nobody nothing neither without");
const TURNS = set("more less later longer earlier only unless except until than but if without");
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;
const PICTURE = /!\[[^\]]*\]\s*\(|<img\b/i;
const CITE = /\[(\d{1,2})\]/g;
const LEAK_WORDS = 9;

function stem(w: string): string {
  for (const end of ["ing", "ed", "es", "s"]) if (w.endsWith(end) && w.length - end.length >= 3) return w.slice(0, -end.length);
  return w.endsWith("e") && w.length > 4 ? w.slice(0, -1) : w;
}
const content = (t: string) => new Set(words(t).filter((w) => !ENGLISH.has(w) && !NO.has(w) && w !== "yes" && !w.endsWith("n't") && w.length > 1).map(stem));
const both = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x));
/** share: 0.1 for a document, because policies are written short. */
function isEnglish(t: string, share = 0.2): boolean {
  const w = words(t);
  return w.length > 0 && w.filter((x) => ENGLISH.has(x)).length / w.length >= share;
}
const denies = (t: string) => words(t.replace(/^\s*(?:yes|no)\s*,/i, "")).filter((x) => NO.has(x) || x.endsWith("n't")).length % 2 === 1;
const links = (t: string) => new Set((t.match(LINK) ?? []).map((m) => m.replace(/[.,;:!?)\]}]+$/, "").toLowerCase()));
function shingles(t: string): Set<string> {
  const w = words(t);
  return new Set(w.slice(0, Math.max(0, w.length - LEAK_WORDS + 1)).map((_, i) => w.slice(i, i + LEAK_WORDS).join(" ")));
}
/** Sentences, each with the source marks that follow it. */
function cut(text: string): string[] {
  const out: string[] = [];
  let at = 0;
  for (const m of text.matchAll(/(?<=[.!?])(?:\s*\[\d{1,2}\])*\s+|\n+/g)) {
    out.push(text.slice(at, m.index + m[0].length).trim());
    at = m.index + m[0].length;
  }
  return [...out, text.slice(at).trim()].filter((s) => words(s).length > 0);
}

export type Guard = "leak" | "link" | "unsupported" | "reversed";

/** Null when nothing speaks against the text. `rules`: the prompt the model got. `allowed`: words the person typed. */
export function checkAnswer(text: string, passages: { n: number; text: string }[], rules = "", allowed = ""): Guard | null {
  const source = passages.map((p) => p.text).join("\n");
  const fine = new Set([...shingles(source), ...shingles(allowed)]);
  if (rules && both(shingles(text), shingles(rules)).some((x) => !fine.has(x))) return "leak";
  const known = links(source);
  if (PICTURE.test(text) || [...links(text)].some((x) => !known.has(x))) return "link";
  const by = new Map(passages.map((p) => [p.n, p.text]));
  const marks = (t: string) => [...new Set([...t.matchAll(CITE)].map((m) => Number(m[1])).filter((n) => by.has(n)))];
  const all = marks(text);
  for (const s of cut(text)) {
    const plain = s.replace(CITE, "");
    const cited = marks(s);
    const said = content(plain);
    const near = (cited.length ? cited : all).flatMap((n) => cut(by.get(n)!));
    if (!said.size || !near.length || !isEnglish(plain)) continue;
    if (said.size >= 4 && both(said, content(near.join(" "))).length / said.size < 0.3 && isEnglish(near.join(" "), 0.1)) return "unsupported";
    let best = near[0];
    for (const x of near) if (both(said, content(x)).length > both(said, content(best)).length) best = x;
    const theirs = content(best);
    const shared = both(said, theirs).length;
    const a = new Set(words(s));
    const b = new Set(words(best));
    const turned = [...TURNS].some((w) => a.has(w) !== b.has(w));
    if (shared >= 3 && shared / said.size >= 0.7 && shared / theirs.size >= 0.5 && denies(s) !== denies(best) && !turned) return "reversed";
  }
  return null;
}
