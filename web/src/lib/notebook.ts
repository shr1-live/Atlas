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

/** The reminders whose time has come (also the ones missed while Atlas was closed). They stay until told or closed: `removeEntry`. */
export const dueNow = (user: string, now = Date.now()): Reminder[] => read(user).reminders.filter((r) => r.at <= now);
export function removeEntry(user: string, id: string) {
  const b = read(user);
  write(user, { notes: b.notes.filter((n) => n.id !== id), reminders: b.reminders.filter((r) => r.id !== id) });
}

export function useNotebook(user: string) {
  const book = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      window.addEventListener("storage", l); // changed in another tab
      return () => {
        listeners.delete(l);
        window.removeEventListener("storage", l);
      };
    },
    () => read(user),
    () => EMPTY,
  );
  return {
    ...book,
    /** false: the list is full, nothing was saved. */
    addNote: (text: string): boolean => {
      const b = read(user);
      if (b.notes.length >= MAX) return false;
      write(user, { ...b, notes: [...b.notes, { id: newId(), text: text.slice(0, 300) }] });
      return true;
    },
    addReminder: (r: { what: string; at: number }): boolean => {
      const b = read(user);
      if (b.reminders.length >= MAX) return false;
      write(user, { ...b, reminders: [...b.reminders, { id: newId(), ...r }].sort((x, y) => x.at - y.at) });
      return true;
    },
    remove: (id: string) => removeEntry(user, id),
    clear: () => write(user, EMPTY),
  };
}

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, "forty five": 45, sixty: 60 };
const NUM = `(\\d{1,4}|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const UNIT: Record<string, number> = { sec: 1_000, min: 60_000, hou: 3_600_000 };
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const WD = `(${WEEKDAYS.join("|")})`;
const MON = `(${MONTHS.join("|")})`;

/** What the time words say so far. Phrases are taken from the start and the end of the sentence only, never from its middle. */
interface When {
  ms?: number;
  plusDays?: number;
  date?: Date;
  part?: "morning" | "afternoon" | "evening" | "night";
  clock?: { h: number; m: number; half?: "a" | "p" };
}
const midnight = (d: Date, plus = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus);
const count = (t: string) => WORDS[t.toLowerCase()] ?? Number(t);
/** Each rule returns false when its words make no sense or say the same thing twice. */
const RULES: [string, (m: string[], w: When, now: Date) => boolean][] = [
  ["in half an hour", (_, w) => ((w.ms = 1_800_000), true)],
  [`in (?:an|1|one) hour and a half`, (_, w) => ((w.ms = 5_400_000), true)],
  [`in ${NUM} and a half (hours|minutes)`, (m, w) => ((w.ms = (count(m[1]) + 0.5) * UNIT[m[2].slice(0, 3)]), true)],
  [`in ${NUM} hours? and ${NUM} minutes?`, (m, w) => ((w.ms = count(m[1]) * UNIT.hou + count(m[2]) * UNIT.min), true)],
  [`in ${NUM} (sec|min|hou)(?:onds?|s|utes?|rs?)?`, (m, w) => ((w.ms = count(m[1]) * UNIT[m[2].toLowerCase()]), true)],
  [`in ${NUM} (day|week)s?`, (m, w) => ((w.plusDays = count(m[1]) * (m[2].toLowerCase() === "week" ? 7 : 1)), true)],
  ["(?:on )?(?:the )?day after tomorrow", (_, w, now) => !w.date && ((w.date = midnight(now, 2)), true)],
  ["tomorrow", (_, w, now) => !w.date && ((w.date = midnight(now, 1)), true)],
  ["tonight", (_, w, now) => !w.date && !w.part && ((w.date = midnight(now)), (w.part = "evening"), true)],
  ["today", (_, w, now) => !w.date && ((w.date = midnight(now)), true)],
  [`(?:on |this |next |on next )?${WD}`, (m, w, now) => !w.date && ((w.date = midnight(now, (WEEKDAYS.indexOf(m[1].toLowerCase()) - now.getDay() + 7) % 7 || 7)), true)],
  [`(?:on )?${MON} (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?`, (m, w, now) => monthDay(w, now, m[1], m[2], m[3])],
  [`(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)? (?:of )?${MON}(?:,? (\\d{4}))?`, (m, w, now) => monthDay(w, now, m[2], m[1], m[3])],
  ["(?:in the |this )?(morning|afternoon|evening)", (m, w, now) => !w.part && ((w.part = m[1].toLowerCase() as When["part"]), /^this/i.test(m[0]) && (w.date ??= midnight(now)), true)],
  ["at night", (_, w) => !w.part && ((w.part = "night"), true)],
  ["at noon", (_, w) => !w.clock && ((w.clock = { h: 12, m: 0, half: "p" }), true)],
  [
    "at (\\d{1,2})(?:[:. ](\\d{2}))?\\s*(?:o'?clock)?\\s*(a\\.? ?m\\.?|p\\.? ?m\\.?)?",
    (m, w) => {
      const h = Number(m[1]);
      const min = Number(m[2] ?? 0);
      const half = m[3]?.[0].toLowerCase() as "a" | "p" | undefined;
      if (w.clock || h > 23 || min > 59 || (half && (h > 12 || h === 0))) return false;
      w.clock = { h, m: min, half };
      return true;
    },
  ],
];
function monthDay(w: When, now: Date, month: string, day: string, year?: string): boolean {
  const mon = MONTHS.indexOf(month.toLowerCase());
  let d = new Date(year ? Number(year) : now.getFullYear(), mon, Number(day));
  if (!year && d < midnight(now)) d = new Date(now.getFullYear() + 1, mon, Number(day));
  if (w.date || d.getMonth() !== mon || d.getDate() !== Number(day)) return false;
  w.date = d;
  return true;
}
const AT_START = RULES.map(([p, f]) => [new RegExp(`^${p}(?=$|[ ,.])[ ,.]*`, "i"), f] as const);
// "a book about tomorrow", "the plan for Friday": there the day belongs to the thing, not to the reminder
const AT_END = RULES.map(([p, f]) => [new RegExp(`(?<!\\b(?:about|for|of|by|until|from|before|after|the))(?:^|[ ,])${p}[ ,.!?]*$`, "i"), f] as const);
/** Left-over words that change the time and that Atlas does not understand. Then it asks again instead of guessing. */
const UNCLEAR = /\b(every|each) \w+|\band a half\b|^(on|in|at|next|this|before|after|and|or|by|the (first|last|end))\b|\b(next|this|every) (week|month|year|weekend)$|\bat \d{1,2}$/i;

/** "remind me in ten minutes to call Raj", "remind me on Friday at 9 to send the report". null: no clear time, so Atlas asks again. */
export function parseReminder(text: string, now = new Date()): { what: string; at: number } | null {
  let rest = text.replace(/[’]/g, "'").replace(/^.*?\bremind me\b/i, " ").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const w: When = {};
  for (let found = true; found && w.ms === undefined; ) {
    found = false;
    for (const [rx, apply] of [...AT_START, ...AT_END]) {
      const m = rx.exec(rest);
      if (!m) continue;
      if (!apply(m, w, now)) return null;
      rest = (rx.source.startsWith("^") ? rest.slice(m[0].length) : rest.slice(0, m.index)).trim();
      found = true;
      break;
    }
  }
  let what = rest.replace(/^[ ,]+|[ ,]+$/g, "");
  if (UNCLEAR.test(what)) return null;
  what = what.replace(/^(to|about|that|of)\s+/i, "").slice(0, 200) || "your reminder";
  if (w.ms !== undefined) return w.ms > 0 ? { what, at: now.getTime() + w.ms } : null;
  if (w.plusDays !== undefined && w.date) return null;

  const date = w.plusDays !== undefined ? midnight(now, w.plusDays) : w.date;
  if (!date && !w.clock) return null; // "in the morning" alone: which one?
  if (!w.clock && w.plusDays !== undefined && !w.part) return { what, at: new Date(date!.getFullYear(), date!.getMonth(), date!.getDate(), now.getHours(), now.getMinutes()).getTime() };
  // a day without a time: a usual hour. Atlas says the time back, so a wrong guess is heard
  const c = w.clock ?? { h: { morning: 9, afternoon: 14, evening: 18, night: 21 }[w.part ?? "morning"], m: 0, half: undefined };
  const on = (d: Date, h: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, c.m);
  let h = c.h;
  let sure = !!c.half || h > 12 || h === 0 || !!w.part;
  if (c.half) h = (h % 12) + (c.half === "p" ? 12 : 0);
  else if (w.part === "afternoon" || w.part === "evening") h = h < 12 ? h + 12 : h;
  else if (w.part === "night") h = h >= 6 && h < 12 ? h + 12 : h === 12 ? 24 : h;
  else if (date && date > now && h >= 1 && h <= 6 && !sure) h += 12; // "tomorrow at 3" is the afternoon
  let at = on(date ?? now, h);
  if (at <= now && !sure && h < 12) at = on(date ?? now, h + 12); // "at 5" said at 3 pm means 5 pm
  if (at <= now) {
    if (date) return null; // "today at 9 am" when it is over
    at = on(midnight(now, 1), h);
  }
  sure = at.getTime() - now.getTime() <= 400 * 86_400_000;
  return sure ? { what, at: at.getTime() } : null;
}

export function formatWhen(at: number, now = new Date()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((midnight(d).getTime() - midnight(now).getTime()) / 86_400_000);
  if (days === 0) return `at ${time}`;
  if (days === 1) return `tomorrow at ${time}`;
  return `on ${d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" })} at ${time}`;
}
