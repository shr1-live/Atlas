import { useSyncExternalStore } from "react";

/** Something Atlas wants to tell the admin: shown as a small message, and said aloud when talk is open. */
export interface NewsItem {
  id: string;
  text: string;
  /** A security alert (else a reminder). */
  alert: boolean;
  spoken: boolean;
  /** The address a "block it" right after this would mean. */
  ip?: string | null;
  /** An app that is ready: "open it" right after this opens it. */
  project?: string;
  /** The page that "show me" opens. Left out: the Security page. */
  to?: string;
  /** Called once when it was told or closed: only then is it finished, so a reload never loses it. */
  done?: () => void;
}

let items: NewsItem[] = [];
const listeners = new Set<() => void>();
const set = (next: NewsItem[]) => {
  items = next;
  listeners.forEach((l) => l());
};
const MAX = 5; // told ones that stay on the screen; untold ones are never dropped

export function addNews(n: Omit<NewsItem, "spoken">) {
  if (items.some((x) => x.id === n.id)) return;
  let next = [...items, { ...n, spoken: false }].sort((a, b) => Number(b.alert) - Number(a.alert)); // alerts first
  while (next.length > MAX && next.some((x) => x.spoken)) next = next.filter((x) => x !== next.find((y) => y.spoken));
  set(next);
}
function finish(id: string) {
  const x = items.find((i) => i.id === id);
  if (x && !x.spoken) x.done?.();
}
export function dismissNews(id: string) {
  finish(id);
  set(items.filter((x) => x.id !== id));
}
/** Take away untold news that is no longer true: closed in another tab, or an alert that is dealt with. */
export function keepNews(prefix: string, ids: string[]) {
  const next = items.filter((x) => x.spoken || !x.id.startsWith(prefix) || ids.includes(x.id));
  if (next.length !== items.length) set(next);
}
export const clearNews = () => set([]);
export const nextToSay = () => items.find((x) => !x.spoken) ?? null;
export function said(id: string) {
  finish(id);
  set(items.map((x) => (x.id === id ? { ...x, spoken: true } : x)));
}

export function useNews(): NewsItem[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => items,
  );
}
