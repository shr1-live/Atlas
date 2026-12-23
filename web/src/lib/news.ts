import { useSyncExternalStore } from "react";

/** Something Atlas wants to tell the admin: shown as a small message, and said aloud when talk is open. */
export interface NewsItem {
  id: string;
  text: string;
  /** A security alert (else a reminder). */
  alert: boolean;
  spoken: boolean;
}

let items: NewsItem[] = [];
const listeners = new Set<() => void>();
const set = (next: NewsItem[]) => {
  items = next;
  listeners.forEach((l) => l());
};
const MAX = 5;

export function addNews(n: { id: string; text: string; alert: boolean }) {
  if (!items.some((x) => x.id === n.id)) set([...items, { ...n, spoken: false }].slice(-MAX));
}
export const dismissNews = (id: string) => set(items.filter((x) => x.id !== id));
export const clearNews = () => set([]);
export const nextToSay = () => items.find((x) => !x.spoken) ?? null;
export const said = (id: string) => set(items.map((x) => (x.id === id ? { ...x, spoken: true } : x)));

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
