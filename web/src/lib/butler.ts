/** How Atlas talks to the admin: polite, short, a little dry. It never changes an answer from a document, a number or an alert. */
export type CallMe = "sir" | "ma'am" | "name" | "none";
export const CALL_ME: { id: CallMe; label: string }[] = [
  { id: "sir", label: "Sir" },
  { id: "ma'am", label: "Ma’am" },
  { id: "name", label: "My first name" },
  { id: "none", label: "Nothing" },
];

export function addressOf(call: CallMe, name: string): string {
  return call === "none" ? "" : call === "name" ? (name.trim().split(/\s+/)[0] ?? "") : call;
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function greet(who: string, hour = new Date().getHours()): string {
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return who ? `${part}, ${who}` : part;
}
/** "Sir, 42 refused sign-ins ..." */
export const callOut = (who: string, text: string) => (who ? `${cap(who)}, ${text}` : cap(text));

/** "Opening Documents." becomes "Opening Documents, sir." Only short first sentences, and only for sir and ma'am. */
export function courtesy(text: string, call: CallMe): string {
  if (call !== "sir" && call !== "ma'am") return text;
  return text.replace(/^([^.!?,:]{2,48})([.!?])(?=\s|$)/, `$1, ${call}$2`);
}

const DRY: Record<string, string> = {
  dark: "Dark mode. Much kinder to the eyes.",
  light: "Light mode. Rather bright, but as you wish.",
  "new-chat": "A clean page.",
  faster: "Quicker, then. Is this better?",
  slower: "No hurry. Is this better?",
  forget: "I forgot everything. It was quite a lot.",
  calm: "All quiet. No sign of an attack on the AI service in the last 24 hours.",
  nothing: "Nothing needs your attention. Enjoy it while it lasts.",
};
/** The dry wording for sir and ma'am, else the plain one. */
export const dry = (what: keyof typeof DRY & string, plain: string, call: CallMe) => (call === "sir" || call === "ma'am" ? DRY[what] : plain);

export const waitLine = (call: CallMe) => courtesy("One moment.", call);

const n = (x: number, one: string, many: string) => (x === 1 ? `One ${one}` : `${x} ${many}`);
export interface StartFacts {
  alerts: number;
  reminders: number;
  prs: number | null;
  overdue: number;
}
/** The first words: a greeting and only what is worth saying. */
export function startLine(who: string, f: StartFacts, hour?: number): string {
  const s: string[] = [];
  if (f.alerts) s.push(`${n(f.alerts, "security alert needs", "security alerts need")} you.`);
  if (f.reminders) s.push(`${n(f.reminders, "reminder is", "reminders are")} set for today.`);
  if (f.prs) s.push(`${n(f.prs, "pull request is", "pull requests are")} open.`);
  if (f.overdue) s.push(`${n(f.overdue, "document is", "documents are")} past the review day.`);
  return `${greet(who, hour)}. ${s.length ? s.join(" ") : "What do you need?"}`;
}
