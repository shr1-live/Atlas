import { useEffect, useSyncExternalStore } from "react";
import type { Api, SecurityAlert } from "../api";
import { useApp } from "../context";
import { addNews, clearNews, keepNews } from "./news";
import { dueNow, removeEntry } from "./notebook";

const ALERTS_MS = 60_000;
const REMINDERS_MS = 10_000;
const TOLD_KEY = "atlas-alerts-told";

let alerts: SecurityAlert[] = [];
const listeners = new Set<() => void>();
const set = (a: SecurityAlert[]) => {
  alerts = a;
  listeners.forEach((l) => l());
};

function told(): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(TOLD_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function markTold(id: string) {
  try {
    sessionStorage.setItem(TOLD_KEY, JSON.stringify([...told(), id].slice(-200)));
  } catch {
    /* storage can be blocked: then it is told again after a reload */
  }
}

export const alertsNow = () => alerts;

/** false: the check failed, so nothing may be said about "no attack". Ask the server for alerts. A new one becomes news once per tab. Older servers have no such route: nothing happens. */
export async function refreshAlerts(api: Api): Promise<boolean> {
  try {
    const r = await api.ai.security(24);
    set(r.alerts.filter((a) => !a.ip || !r.blocks.some((b) => b.ip === a.ip))); // a blocked address is dealt with
    const known = told();
    const fresh = alerts.filter((a) => a.level !== "info" && !known.includes(a.id));
    keepNews("alert-", fresh.map((a) => `alert-${a.id}`));
    fresh.forEach((a) => addNews({ id: `alert-${a.id}`, text: a.text, alert: true, ip: a.ip, done: () => markTold(a.id) }));
    return true;
  } catch {
    return false; // tried again in a minute
  }
}

export function spokenAlerts(list: SecurityAlert[]): string {
  if (!list.length) return "I see no sign of an attack on the AI service in the last 24 hours.";
  const first = list.slice(0, 3).map((a) => a.text).join(" ");
  return `${list.length === 1 ? "There is 1 security alert." : `There are ${list.length} security alerts.`} ${first}`;
}

/** Runs once for a signed-in admin, on every page: new alerts every minute, due reminders every 10 seconds. */
export function useWatch(enabled: boolean) {
  const { api, me } = useApp();
  useEffect(() => {
    if (!enabled) return;
    void refreshAlerts(api);
    const visible = () => document.visibilityState !== "hidden";
    const a = window.setInterval(() => visible() && void refreshAlerts(api), ALERTS_MS);
    const due = () => {
      if (!visible()) return; // a hidden tab must not take it from the one in front
      const now = dueNow(me.id);
      keepNews("reminder-", now.map((r) => `reminder-${r.id}`));
      now.forEach((r) => addNews({ id: `reminder-${r.id}`, text: `this is your reminder: ${r.what}.`, alert: false, done: () => removeEntry(me.id, r.id) }));
    };
    due();
    const b = window.setInterval(due, REMINDERS_MS);
    document.addEventListener("visibilitychange", due);
    return () => {
      document.removeEventListener("visibilitychange", due);
      window.clearInterval(a);
      window.clearInterval(b);
      set([]);
      clearNews();
    };
  }, [enabled, api, me.id]);
}

export function useAlerts(): SecurityAlert[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => alerts,
    () => alerts,
  );
}
