/**
 * Which sentences of a source passage does the answer rest on? The panel next to an answer highlights them, so a
 * person checks one line and not a whole passage. Word overlap only: it points at text, it never proves the answer.
 */
const WORD = /[\p{L}\p{N}]+/gu;
const STOP = new Set(
  "a an and are as at be by can do does for from has have how if in is it its may must not of on or our so that the their them they this to was we were what when which who will with you your".split(" "),
);
const words = (t: string) => new Set((t.toLowerCase().match(WORD) ?? []).filter((w) => !STOP.has(w) && (w.length > 2 || /\d/.test(w))));

/** Split at sentence ends, keeping every character, so the parts join back to the passage exactly. */
export function sentencesOf(text: string): string[] {
  return text.match(/[\s\S]+?(?:[.!?](?=\s+["'(\[]?[\p{Lu}\p{N}])\s+|$)/gu) ?? [];
}

export interface EvidencePart {
  text: string;
  hit: boolean;
}

export function markEvidence(excerpt: string, answer: string, n: number): EvidencePart[] {
  const parts = sentencesOf(excerpt);
  // Only the parts of the answer that cite this source count. A line can hold several cited sentences.
  const claims = answer
    .split(/\n+|(?<=\][.!?]?)\s+(?=[\p{Lu}\p{N}*-])/u)
    .filter((l) => l.includes(`[${n}]`))
    .map((l) => words(l.replace(/\[\d+\]/g, "")))
    .filter((w) => w.size > 0);
  const hits = new Set<number>();
  for (const claim of claims) {
    let best = -1;
    let bestScore = 0;
    parts.forEach((p, i) => {
      const have = words(p);
      if (have.size === 0) return;
      const shared = [...have].filter((w) => claim.has(w)).length;
      const score = shared / Math.min(have.size, claim.size);
      if (shared >= 2 && score > bestScore) {
        best = i;
        bestScore = score;
      }
    });
    if (best >= 0 && bestScore >= 0.5) hits.add(best);
  }
  return parts.map((text, i) => ({ text, hit: hits.has(i) }));
}
