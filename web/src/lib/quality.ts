import type { Defect, DefectStatus, QaComputer, QaProject, QaReview, Severity } from "../api";
import { safeHttpsUrl } from "./format";

export const SEVERITY: Record<Severity, { label: string; chip: string; order: number }> = {
  high: { label: "High", chip: "chip chip-failed", order: 0 },
  medium: { label: "Medium", chip: "chip chip-warning", order: 1 },
  low: { label: "Low", chip: "chip", order: 2 },
};
export const STATUS: Record<DefectStatus, { label: string; chip: string }> = {
  found: { label: "Found", chip: "chip chip-warning" },
  fixing: { label: "Being fixed", chip: "chip chip-processing" },
  fix_ready: { label: "Waits for the merge", chip: "chip chip-processing" },
  checking: { label: "Merged, being checked", chip: "chip chip-processing" },
  ready: { label: "Ready for QA", chip: "chip chip-ready" },
  closed: { label: "Closed", chip: "chip" },
  rejected: { label: "Not a defect", chip: "chip" },
};
/** The way of a defect, for the line at the top of its page. */
export const WAY: { status: DefectStatus; label: string }[] = [
  { status: "found", label: "Found" },
  { status: "fixing", label: "Fix" },
  { status: "fix_ready", label: "Merge" },
  { status: "checking", label: "Check" },
  { status: "ready", label: "QA test" },
  { status: "closed", label: "Closed" },
];

export const COMPUTER: Record<QaComputer, { label: string; chip: string; why: string }> = {
  ready: { label: "Computer connected", chip: "chip chip-ready", why: "Atlas looks for new merges every two minutes." },
  busy: { label: "Computer is working", chip: "chip chip-processing", why: "It does another job first. New merges are reviewed after that." },
  limit: { label: "Limit for today reached", chip: "chip chip-warning", why: "The computer used its budget for today. Reviews go on tomorrow, or when the limit is raised in Atlas Fixer." },
  claude: { label: "Claude gives no answers", chip: "chip chip-warning", why: "Its limit is reached, or it is not signed in on the computer. Reviews wait and go on by themselves." },
  off: { label: "Computer not connected", chip: "chip chip-failed", why: "The code is on a computer, not on this server. Start Atlas Fixer there. Merges that happen in the meantime are reviewed later." },
};

export const REVIEW: Record<QaReview["status"], { label: string; chip: string }> = {
  waiting: { label: "Waits for its review", chip: "chip" },
  reviewing: { label: "Being reviewed", chip: "chip chip-processing" },
  done: { label: "Reviewed", chip: "chip chip-ready" },
  failed: { label: "Could not be reviewed", chip: "chip chip-failed" },
};

/** What was found, in one short sentence. Atlas never says "no defects": it can miss some. */
export const foundWords = (r: Pick<QaReview, "status">, n: number) => (r.status !== "done" ? REVIEW[r.status].label : n === 0 ? "Nothing found" : `${n} possible ${n === 1 ? "defect" : "defects"}`);

export const openCount = (p: QaProject) => Object.values(p.counts).reduce((a, b) => a + b, 0);

export const bySeverity = (a: Defect, b: Defect) => SEVERITY[a.severity].order - SEVERITY[b.severity].order || b.created_at.localeCompare(a.created_at);

/** The settings page of Atlas Fixer. It opens only on the computer that Atlas Fixer runs on. */
export const SETUP_URL = "http://127.0.0.1:8787/setup";

const LATE_MIN = 15; // the computer looks every two minutes
/** Does somebody see new merges? "list": the project is not in the list of the computer. "late": it is there and has not looked for a while. */
export function watchState(p: Pick<QaProject, "watched" | "looked_at" | "created_at">, computer: QaComputer, now = Date.now()): "ok" | "list" | "late" {
  if (computer === "off") return "ok"; // the state of the computer says it already
  if (!p.watched) return "list";
  return now - Date.parse(p.looked_at ?? p.created_at) > LATE_MIN * 60_000 ? "late" : "ok";
}

/** Something happens on the computer now: look more often. */
export const moves = (p: { state?: string; reviews?: { status: string }[]; defects?: { status: string; fixer?: string | null }[] } | null) =>
  !!p && (p.state === "reading" || !!p.reviews?.some((r) => r.status === "waiting" || r.status === "reviewing") || !!p.defects?.some((d) => d.status === "checking" || (d.status === "fixing" && d.fixer === "atlas")));

/** The place on GitHub. The path was written by an AI, so only a plain path inside the repository becomes a link. */
export function codeLink(repo: string, branch: string, file: string, line?: number | null): string | null {
  const parts = file.replace(/^\.?\//, "").split("/");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !file || parts.some((p) => !p || p === "." || p === ".." || /[\\:?#\s]/.test(p))) return null;
  return safeHttpsUrl(`https://github.com/${repo}/blob/${branch.split("/").map(encodeURIComponent).join("/")}/${parts.map(encodeURIComponent).join("/")}${line ? `#L${line}` : ""}`);
}
/** Only a pull request on github.com. */
export const pullLink = (url: string | null) => (url && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(url) ? url : null);
