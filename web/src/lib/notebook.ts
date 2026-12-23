import { useSyncExternalStore } from "react";

/** Notes and reminders for talk. They stay in this browser (localStorage), one book per person; no server sees them. */
export interface Note {
  id: string;
  text: string;
}
export interface Reminder {
  id: string;
  what: string;
  at: number;
}
interface Book {
  notes: Note[];
  reminders: Reminder[];
}
const MAX = 50;
const EMPTY: Book = { notes: [], reminders: [] };
const key = (user: string) => `atlas-notebook:${user}`;
const cache = new Map<string, { raw: string | null; book: Book }>();
const listeners = new Set<() => void>();

function read(user: string): Book {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(user));
  } catch {
    /* storage can be blocked */
  }
  const hit = cache.get(user);
  if (hit && hit.raw === raw) return hit.book;
  let book = EMPTY;
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Book> | null;
    const arr = (x: unknown) => (Array.isArray(x) ? (x as Record<string, unknown>[]) : []);
    book = {
      notes: arr(v?.notes).filter((n) => typeof n?.id === "string" && typeof n.text === "string") as unknown as Note[],
      reminders: arr(v?.reminders).filter((r) => typeof r?.id === "string" && typeof r.what === "string" && Number.isFinite(r.at)) as unknown as Reminder[],
    };
  } catch {
    /* broken storage: start again */
  }
  cache.set(user, { raw, book });
  return book;
}
function write(user: string, book: Book) {
  const raw = JSON.stringify(book);
  try {
    localStorage.setItem(key(user), raw);
  } catch {
    /* storage can be blocked: then it lasts until the page closes */
  }
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(key(user));
  } catch {
    /* blocked */
  }
  cache.set(user, { raw: stored, book });
  listeners.forEach((l) => l());
}
const newId = () => Math.random().toString(36).slice(2, 10);

/** Removes and returns the reminders whose time has come (also the ones missed while Atlas was closed). */
export function takeDue(user: string, now = Date.now()): Reminder[] {
  const b = read(user);
  const due = b.reminders.filter((r) => r.at <= now);
  if (due.length) write(user, { ...b, reminders: b.reminders.filter((r) => r.at > now) });
  return due;
}

export function useNotebook(user: string) {
  const book = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => read(user),
    () => EMPTY,
  );
  return {
    ...book,
    addNote: (text: string) => write(user, { ...read(user), notes: [...read(user).notes, { id: newId(), text: text.slice(0, 200) }].slice(-MAX) }),
    addReminder: (r: { what: string; at: number }) => write(user, { ...read(user), reminders: [...read(user).reminders, { id: newId(), ...r }].sort((a, b) => a.at - b.at).slice(0, MAX) }),
    remove: (id: string) => write(user, { notes: read(user).notes.filter((n) => n.id !== id), reminders: read(user).reminders.filter((r) => r.id !== id) }),
    clear: () => write(user, EMPTY),
  };
}

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, "forty five": 45, sixty: 60 };
const NUM = `(\\d{1,4}|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const UNIT: Record<string, number> = { sec: 1_000, min: 60_000, hou: 3_600_000, day: 86_400_000 };

/** "remind me in ten minutes to call Raj", "remind me tomorrow at 9 to send the report", "remind me to leave at 5:30 pm". null: no clear time. */
export function parseReminder(text: string, now = new Date()): { what: string; at: number } | null {
  let rest = text.replace(/[’]/g, "'").replace(/^.*?\bremind me\b/i, " ").trim();
  let at: number | null = null;
  const half = /\bin half an hour\b/i.exec(rest);
  const inn = new RegExp(`\\bin ${NUM} (sec|min|hou|day)\\w*`, "i").exec(rest);
  const clock = /\b(tomorrow\s+)?at (\d{1,2})(?:[:. ](\d{2}))?\s*(a\.?m\b\.?|p\.?m\b\.?)?(\s+tomorrow)?/i.exec(rest);
  if (half) {
    at = now.getTime() + 1_800_000;
    rest = rest.replace(half[0], " ");
  } else if (inn) {
    const n = WORDS[inn[1].toLowerCase()] ?? Number(inn[1]);
    at = now.getTime() + n * UNIT[inn[2].toLowerCase()];
    rest = rest.replace(inn[0], " ");
  } else if (clock) {
    let h = Number(clock[2]);
    const m = Number(clock[3] ?? 0);
    const half12 = clock[4]?.[0].toLowerCase();
    const tomorrow = !!(clock[1] || clock[5]) || /\btomorrow\b/i.test(rest);
    if (h > 23 || m > 59 || (half12 && (h > 12 || h === 0))) return null;
    if (half12) h = (h % 12) + (half12 === "p" ? 12 : 0);
    const d = new Date(now);
    d.setHours(h, m, 0, 0);
    if (tomorrow) d.setDate(d.getDate() + 1);
    else if (d <= now) {
      // "at 5" said at 3 pm means 5 pm today; otherwise the next day
      if (!half12 && h < 12) d.setHours(h + 12);
      if (d <= now) {
        d.setHours(h, m, 0, 0);
        d.setDate(d.getDate() + 1);
      }
    }
    at = d.getTime();
    rest = rest.replace(clock[0], " ").replace(/\btomorrow\b/i, " ");
  }
  if (at === null || at - now.getTime() > 400 * 86_400_000) return null;
  const what = rest.replace(/\s+/g, " ").trim().replace(/^(to|about|that|of)\s+/i, "").replace(/[\s.,!?]+$/, "").slice(0, 200);
  return { what: what || "your reminder", at };
}

export function formatWhen(at: number, now = new Date()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${d.toLocaleDateString([], { day: "numeric", month: "long" })} at ${time}`;
}
