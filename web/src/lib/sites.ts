import { useEffect, useSyncExternalStore } from "react";
import type { Api, LocalSite } from "../api";
import { useApp } from "../context";
import { linked, useLinked } from "./linked";
import { addNews, keepNews } from "./news";

/** The owner's web sites. Atlas Fixer on this computer looks at them; this store reads the result and tells what changed. */
const POLL_MS = 60_000;
const KEY = "atlas-sites-told";
let sites: LocalSite[] | null = null;
const listeners = new Set<() => void>();
function set(s: LocalSite[] | null) {
  sites = s;
  listeners.forEach((l) => l());
}
export const sitesNow = () => sites;
export const useSites = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => sites,
    () => sites,
  );

const minutes = (s: number) => (s < 90 ? "about a minute" : s < 5400 ? `${Math.round(s / 60)} minutes` : `${Math.round(s / 3600)} hours`);
/** What was told already, by address: "down-<since>" or "up-<since>". */
function told(): Record<string, string> {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}
function markTold(url: string, what: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...told(), [url]: what }));
  } catch {
    /* blocked: told again after a reload */
  }
}

export function takeSites(list: LocalSite[]) {
  set(list);
  const known = told();
  const open: string[] = [];
  for (const s of list) {
    if (s.up === null || !s.since) continue;
    const what = `${s.up ? "up" : "down"}-${Math.round(s.since)}`;
    // "It is back" is only news for somebody who heard that it was down
    if (known[s.url] === what || (s.up && !known[s.url]?.startsWith("down-"))) continue;
    const id = `site-${s.url}-${what}`;
    open.push(id);
    addNews({
      id,
      text: s.up ? `${s.name} is back.${s.was_down_s ? ` It was down for ${minutes(s.was_down_s)}.` : ""}` : `${s.name} is down: ${s.why}.`,
      alert: !s.up,
      to: "/ask",
      done: () => markTold(s.url, what),
    });
  }
  keepNews("site-", open);
}
export async function refreshSites(api: Api): Promise<void> {
  if (api.local?.sites) takeSites(await api.local.sites());
}
export async function checkSites(api: Api, name?: string): Promise<LocalSite[]> {
  const list = await api.local!.checkSites!(name);
  list.filter((s) => s.up === false && s.since).forEach((s) => (!name || s.name === name) && markTold(s.url, `down-${Math.round(s.since!)}`)); // it is said right now
  takeSites(list);
  return list;
}

/** `name`: only this one was asked for. */
export function spokenSites(list: LocalSite[]): string {
  if (!list.length) return "I do not watch any site yet. Say: watch, and the address of your site.";
  const down = list.filter((s) => s.up === false);
  const not = list.filter((s) => s.up === null);
  const slow = list.filter((s) => s.up && (s.ms ?? 0) > 5000);
  return [
    ...down.map((s) => `${s.name} is down: ${s.why}.`),
    down.length || not.length ? "" : list.length === 1 ? `${list[0].name} is up.` : `All ${list.length} sites are up.`,
    down.length && list.length > down.length + not.length ? "The others are up." : "",
    ...slow.map((s) => `${s.name} needed ${Math.round((s.ms ?? 0) / 1000)} seconds to answer. It was probably asleep.`),
    not.length ? `I could not check ${not.map((s) => s.name).join(" and ")}. Is this computer online?` : "",
  ].filter(Boolean).join(" ");
}

/** "Is Talent Pool up?" The site, "all", or null when the sentence is about something else. An unknown name: the name as text. */
export function siteWish(said: string, list: LocalSite[]): LocalSite | "all" | { unknown: string } | null {
  const t = said.toLowerCase().replace(/[^\p{L}\p{N}. ]/gu, " ").replace(/\b(?:right now|now|please|currently|still)\b/g, " ").replace(/\s+/g, " ").trim();
  if (/^(?:(?:are|check|how are) (?:all )?(?:of )?(?:my |the |our )?(?:web ?)?(?:sites|websites|apps and sites|servers)(?: (?:up|online|down|live|working|running|ok|okay|doing))?|(?:is )?(?:any|anything|one)(?: of my| of the)?(?: sites?| servers?)? down|site status|sites)$/.test(t)) return "all";
  const m = /^(?:is|check(?: if| whether)?) (?:the |my )?(.{2,40}?)(?: site| website| server| service)?(?: is)? (up|down|online|offline|live|working|running|reachable)$/.exec(t) ?? /^check (?:the |my )?(.{2,40}?)(?: site| website| server| service)?()$/.exec(t);
  if (!m) return null;
  const flat = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const hit = list.find((s) => flat(s.name) === flat(m[1])) ?? null;
  // Not on the list: only when a site is clearly meant, else it is a question about the documents
  const clear = !/\b(?:policy|policies|room|leave|request|payroll)\b/.test(m[1]) && (/\b(?:web ?site|site|server)\b/.test(t) || (/^(?:up|down)$/.test(m[2]) && m[1].split(" ").length <= 3 && !/\b(?:leave|policy|request|manager|office|deadline)\b/.test(m[1])));
  return hit ?? (m[2] && clear ? { unknown: m[1] } : null);
}

/** Runs once for a signed-in admin, on every page. */
export function useSiteWatch(enabled: boolean) {
  const { api } = useApp();
  const isLinked = useLinked(); // starts again when the computer comes within reach
  useEffect(() => {
    if (!enabled || !api.local?.sites) return;
    const go = () => void (linked() && document.visibilityState !== "hidden" && refreshSites(api).catch(() => {}));
    go();
    const t = window.setInterval(go, POLL_MS);
    return () => {
      window.clearInterval(t);
      set(null);
    };
  }, [enabled, api, isLinked]);
}
