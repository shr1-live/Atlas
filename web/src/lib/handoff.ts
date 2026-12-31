/**
 * Words that one page gives to another: a question for the Ask page, the start of a sentence for its box, a task for Atlas Code.
 * An event alone is lost when the other page is not open yet, so the words wait here until that page takes them.
 */
export type HandoffKind = "ask" | "write" | "code-task";
const waiting = new Map<HandoffKind, string>();

export function handOver(kind: HandoffKind, text: string) {
  waiting.set(kind, text);
  window.dispatchEvent(new CustomEvent(`atlas:${kind}`, { detail: text }));
}
/** The words that wait, once. */
export function takeOver(kind: HandoffKind): string | null {
  const text = waiting.get(kind) ?? null;
  waiting.delete(kind);
  return text;
}
/** Signing out: the next person in this tab must not get them. */
export const dropHandoffs = () => waiting.clear();
