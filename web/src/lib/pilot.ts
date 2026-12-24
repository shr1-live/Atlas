import { useEffect, useSyncExternalStore } from "react";
import type { Api, Pilot, PilotNews } from "../api";
import { useApp } from "../context";
import { linked, useLinked, viaServer } from "./linked";
import { addNews } from "./news";

/** Self-repair: Atlas Fixer does the work on this computer; this store shows it, and tells only what matters. */
const POLL_MS = 60_000;
const KEY = "atlas-pilot-told";
let pilot: Pilot | null = null;
const listeners = new Set<() => void>();
export function takePilot(p: Pilot | null) {
  pilot = p;
  listeners.forEach((l) => l());
}
export const pilotNow = () => pilot;
export const usePilot = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => pilot,
    () => pilot,
  );

/** Ids that were told or closed. null: this browser never looked before. */
function told(): string[] | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : null;
  } catch {
    return null;
  }
}
function mark(ids: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set([...(told() ?? []), ...ids])].slice(-200)));
  } catch {
    /* blocked: told again after a reload */
  }
}
/** What is worth a word: a pull request that waits, something that needs the person, a repair that worked. Not "I started". */
export const worthTelling = (h: PilotNews) => h.kind === "pr" || h.kind === "needs-you" || (h.kind === "good" && /waits for you|green again|works again/.test(h.text));

function tell(p: Pilot) {
  const known = told();
  if (!known) return mark(p.history.map((h) => h.id)); // the first look on this browser: old news is no news
  for (const h of p.history.filter((x) => !known.includes(x.id) && worthTelling(x)).reverse())
    addNews({ id: `pilot-${h.id}`, text: h.text, alert: false, to: "/ask", done: () => mark([h.id]) });
}

let watching = 0; // 0: nobody is signed in who may see this
export async function refreshPilot(api: Api): Promise<void> {
  if (!api.local?.pilot || viaServer()) return;
  const mine = watching;
  const p = await api.local.pilot();
  if (mine !== watching) return; // signed out meanwhile
  takePilot(p);
  tell(p);
}

/** Runs once for a signed-in admin, on every page. */
export function usePilotWatch(enabled: boolean) {
  const { api } = useApp();
  const isLinked = useLinked();
  useEffect(() => {
    if (!enabled || !api.local?.pilot) return;
    watching = Date.now();
    const go = () => void (linked() && document.visibilityState !== "hidden" && refreshPilot(api).catch(() => {}));
    go();
    const t = window.setInterval(go, POLL_MS);
    return () => {
      window.clearInterval(t);
      watching = 0;
      takePilot(null);
    };
  }, [enabled, api, isLinked]);
}

/** "What did you repair?" */
export function spokenPilot(p: Pilot | null): string {
  if (!p) return "Self-repair works when Atlas Fixer runs on this computer.";
  if (!p.on) return "Self-repair is off. You can switch it on in the list of everything I can do.";
  if (p.doing) return `I work on this now: ${p.doing}.`;
  const wait = p.prs.length ? `${p.prs.length === 1 ? "One pull request waits" : `${p.prs.length} pull requests wait`} for you: ${p.prs.slice(0, 3).map((x) => x.title).join(", ")}. ` : "";
  const last = p.history.find((h) => h.kind !== "work" && h.kind !== "quiet");
  return `${wait}${p.done ? `You merged ${p.done} of my repairs so far. ` : ""}${last && !wait ? last.text : wait || p.done ? "" : "Nothing had to be repaired yet."}`.trim();
}

/** Opens the window with everything Atlas can do, on one of its parts. */
export type HubTab = "all" | "repair" | "memory" | "cost" | "health" | "accounts" | "log";
export const openHub = (tab: HubTab = "all") => window.dispatchEvent(new CustomEvent("atlas:open-hub", { detail: tab }));
/** Puts the beginning of a sentence into the question box on the home screen. */
export const writeInBox = (text: string) => window.dispatchEvent(new CustomEvent("atlas:write", { detail: text }));
