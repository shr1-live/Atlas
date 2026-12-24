import { useEffect, useSyncExternalStore } from "react";
import type { Api, DayPlan } from "../api";
import { useApp } from "../context";
import { linked, useLinked } from "./linked";
import { addNews, keepNews } from "./news";

/** The own calendar for today, read by Atlas Fixer. Nothing of it goes to an AI. */
const EVERY_MS = 5 * 60_000;
const BEFORE_S = 10 * 60;
const KEY = "atlas-meetings-told";
let plan: DayPlan | null = null;
const listeners = new Set<() => void>();
const set = (p: DayPlan | null) => {
  plan = p;
  listeners.forEach((l) => l());
};
export const useDay = () =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => plan,
    () => null,
  );

const clock = (s: number) => new Date(s * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export const eventTime = (e: DayPlan["events"][number]) => (e.all_day || e.start === null ? "All day" : e.end && e.end > e.start ? `${clock(e.start)} to ${clock(e.end)}` : clock(e.start));

export function spokenDay(p: DayPlan, tomorrow = false, now = Date.now() / 1000): string {
  const day = tomorrow ? "Tomorrow" : "Today";
  if (!p.on) return "";
  const left = tomorrow ? p.events : p.events.filter((e) => e.all_day || (e.end ?? e.start ?? 0) > now);
  const missed = p.missed ? ` ${p.missed === 1 ? "One entry" : `${p.missed} entries`} of your calendar I could not read, so look there too.` : "";
  if (!left.length) return `${day}${!tomorrow && p.events.length ? " there is nothing more" : " there is nothing"} in your calendar.${missed}`;
  return `${day}: ${left.slice(0, 8).map((e) => (e.all_day ? `${e.what}, all day` : `${clock(e.start!)}, ${e.what}`)).join(". ")}.${left.length > 8 ? ` And ${left.length - 8} more.` : ""}${missed}`;
}

function told(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
/** A meeting that starts soon becomes news, once. */
export function soon(now = Date.now() / 1000) {
  const next = (plan?.events ?? []).filter((e) => e.start !== null && e.start > now && e.start - now <= BEFORE_S);
  keepNews("meet-", next.map((e) => `meet-${e.start}-${e.what}`));
  for (const e of next) {
    const id = `meet-${e.start}-${e.what}`;
    if (told().includes(id)) continue;
    const min = Math.max(1, Math.round((e.start! - now) / 60));
    addNews({
      id,
      text: `${e.what} starts in ${min === 1 ? "a minute" : `${min} minutes`}${e.where ? `, ${/^https?:/.test(e.where) ? "online" : e.where}` : ""}.`,
      alert: false,
      done: () => {
        try {
          sessionStorage.setItem(KEY, JSON.stringify([...told(), id].slice(-50)));
        } catch {
          /* blocked: told again after a reload */
        }
      },
    });
  }
}

export async function refreshDay(api: Api): Promise<void> {
  if (api.local?.day) set(await api.local.day(false));
}
/** Runs once for a signed-in admin, on every page. */
export function useDayWatch(enabled: boolean) {
  const { api } = useApp();
  const isLinked = useLinked(); // starts again when the computer comes within reach
  useEffect(() => {
    if (!enabled || !api.local?.day) return;
    const load = () => void (linked() && document.visibilityState !== "hidden" && refreshDay(api).then(() => soon(), () => {}));
    load();
    const a = window.setInterval(load, EVERY_MS);
    const b = window.setInterval(() => document.visibilityState !== "hidden" && soon(), 30_000);
    return () => {
      window.clearInterval(a);
      window.clearInterval(b);
      set(null);
    };
  }, [enabled, api, isLinked]);
}
