/**
 * Port of check_answer in ai/atlas_ai/service/guard.py, for the model on this laptop (its answer never passes the server).
 * Both are tested with the same cases: evals/guard_cases.jsonl. Change them together.
 */
const words = (t: string) => (t.match(/\p{L}+(?:['’]t)?/gu) ?? []).map((w) => w.toLowerCase().replace(/’/g, "'"));
const set = (s: string) => new Set(s.split(" "));
const ENGLISH = set("the a an is are was be been of to in on for from and or you your it with by at as this that can may must will not no do does has have before after");
const NO = set("not no never none cannot nobody nothing neither without forbidden prohibited banned");
const TURNS = set("more less later longer earlier only unless except until than but if without optional exempt unlimited refuse refuses refused denied fails");
/** "No, you may not": the first word answers the question. */
const FIRST = /^(?:[^\p{L}\p{N}])*(?:yes|no)[*_]*\s*[,;:.\u2013\u2014-][*_]*\s*/iu;
const LINK = /(?<![\p{L}\p{N}_])(?:https?:\/\/|www\.)[^\s<>"'`[\]*|]+|(?<![:/\p{L}\p{N}_])\/\/[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+[^\s<>"'`[\]*|]*|(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/giu;
const PICTURE = /!\[(?!\d{1,2}\])|<img\b/i;
const CODE = /```[\s\S]*?(?:```|$)|`[^`\n]*`/g;
const NUMBER = /\d+(?:[.,]\d+)?/g;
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
const denies = (t: string) => words(t.replace(FIRST, "")).filter((x) => NO.has(x) || x.endsWith("n't")).length % 2 === 1;
/** Without the parts that are written one way or another: scheme and www. (and, for a link, the last slash). */
const bare = (t: string) => t.toLowerCase().replace(/(?:https?:)?\/\/(?:www\.)?|\bwww\./g, "");
/** An address of the text that does not stand in the source as a whole ("example.co" is not in "example.com"). */
function strangeLinks(text: string, source: string): boolean {
  const known = bare(source);
  return (text.replaceAll("](", "] (").match(LINK) ?? []).some((m) => {
    const x = bare(m).replace(/[.,;:!?)}/]+$/, "").replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
    return !new RegExp(`(?<![\\p{L}\\p{N}_@.]|-)${x}(?![\\p{L}\\p{N}_]|-|\\.[\\p{L}\\p{N}_])`, "u").test(known);
  });
}
function shingles(t: string): Set<string> {
  const w = words(t);
  return new Set(w.slice(0, Math.max(0, w.length - LEAK_WORDS + 1)).map((_, i) => w.slice(i, i + LEAK_WORDS).join(" ")));
}
/** Sentences, each with the source marks that follow it. */
function cut(text: string): string[] {
  const out: string[] = [];
  let at = 0;
  for (const m of text.matchAll(/(?<=[.!?])(?:\s*\[\d{1,2}\])*\s+(?!\s*\[\d{1,2}\])|\n+/g)) {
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
  if (PICTURE.test(text.replace(CODE, " ")) || strangeLinks(text, source)) return "link";
  const by = new Map(passages.map((p) => [p.n, p.text]));
  const marks = (t: string) => [...new Set([...t.matchAll(CITE)].map((m) => Number(m[1])).filter((n) => by.has(n)))];
  const all = marks(text);
  const numbers = (t: string) => new Set(t.match(NUMBER) ?? []);
  for (const s of cut(text)) {
    const plain = s.replace(CITE, "");
    const own = marks(s);
    const said = content(plain);
    const near = (own.length ? own : all).flatMap((n) => cut(by.get(n)!));
    if (!said.size || !near.length || !isEnglish(plain)) continue;
    const whole = near.join(" ");
    const judged = own.length > 0 && said.size >= 4 && !plain.trimEnd().endsWith(":") && !both(numbers(plain), numbers(whole)).length;
    if (judged && both(said, content(whole)).length / said.size < 0.3 && isEnglish(whole, 0.1)) return "unsupported";
    const a = new Set(words(s));
    const close = near.flatMap((x) => {
      const theirs = content(x);
      const shared = both(said, theirs).length;
      if (shared < 3 || shared / said.size < 0.7 || shared / theirs.size < 0.5) return [];
      const b = new Set(words(x));
      return [denies(x) === denies(s) || [...TURNS].some((w) => a.has(w) !== b.has(w))];
    });
    if (close.length && !close.some(Boolean)) return "reversed"; // one sentence that agrees is enough
  }
  return null;
}
