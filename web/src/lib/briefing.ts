import type { Briefing, BriefingPart } from "../api";

export interface BriefingLine {
  kind: "late" | "flag" | "gap" | "new";
  count: number;
  text: string;
  to: string;
  link: string;
}

const count = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const names = (p: BriefingPart) => {
  const more = p.count - p.titles.length;
  return p.titles.join(", ") + (more > 0 ? ` and ${more} more` : "");
};

/** Plain sentences from the server's counts. The same words are shown and read aloud. */
export function briefingLines(b: Briefing): BriefingLine[] {
  const out: BriefingLine[] = [];
  if (b.overdue.count) out.push({ kind: "late", count: b.overdue.count, text: `${count(b.overdue.count, "document is", "documents are")} past the review day: ${names(b.overdue)}.`, to: "/documents?show=review", link: "Documents" });
  if (b.flagged?.count) out.push({ kind: "flag", count: b.flagged.count, text: `${count(b.flagged.count, "document is", "documents are")} flagged and not used in answers: ${names(b.flagged)}.`, to: "/documents?show=review", link: "Documents" });
  if (b.missing_topics?.count) out.push({ kind: "gap", count: b.missing_topics.count, text: `People asked for ${count(b.missing_topics.count, "topic", "topics")} that no document covers: ${b.missing_topics.titles.map((t) => `“${t}”`).join(", ")}${b.missing_topics.count > b.missing_topics.titles.length ? " and more" : ""}.`, to: "/admin/gaps", link: "Missing topics" });
  if (b.new_documents.count) out.push({ kind: "new", count: b.new_documents.count, text: `${count(b.new_documents.count, "new document", "new documents")} in the last ${b.days} days: ${names(b.new_documents)}.`, to: "/documents", link: "Documents" });
  return out;
}

export function greeting(name: string, hour = new Date().getHours()): string {
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const first = name.trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

export function spokenBriefing(b: Briefing): string {
  const lines = briefingLines(b);
  return lines.length ? lines.map((l) => l.text).join(" ") : "Nothing needs your attention.";
}
