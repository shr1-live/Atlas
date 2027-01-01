// Shared by Team tasks, Quality and the notices: data that stays fresh, one action at a time, names of colleagues, words for times.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ApiError, type Colleague, type TeamEvent } from "../api";
import { useApp } from "../context";
import { formatDate, todayIso } from "./format";

/**
 * Data of one page that stays fresh while somebody looks at it. `load` must be stable (useCallback): a new one starts from nothing.
 * `every`: seconds between two looks, 0 = never. A look in the background that fails changes nothing on the page.
 */
export function useLive<T>(load: () => Promise<T>, every: (now: T | null) => number = () => 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const turn = useRef(0);
  const again = useCallback(
    async (quiet = false) => {
      const mine = ++turn.current; // an older answer that comes late is dropped
      try {
        const d = await load();
        if (mine !== turn.current) return;
        setData(d);
        setError(null);
      } catch (e) {
        if (mine === turn.current && !quiet) setError(e);
      }
    },
    [load],
  );
  useEffect(() => {
    setData(null);
    setError(null);
    void again();
    return () => void turn.current++;
  }, [again]);
  const seconds = every(data);
  useEffect(() => {
    if (!seconds) return;
    const t = window.setInterval(() => document.visibilityState !== "hidden" && void again(true), seconds * 1000);
    return () => window.clearInterval(t);
  }, [seconds, again]);
  return { data, error, again };
}

export interface Act {
  busy: boolean;
  error: unknown;
  /** What was done, in words for a screen reader and the eye. */
  said: string;
  saidRef: RefObject<HTMLParagraphElement>;
  /** Do one thing, then load the page again. True when it worked. */
  act: (work: () => Promise<unknown>, done: string) => Promise<boolean>;
}
/** One action at a time. The pressed button is often gone afterwards: a keyboard then goes on at the message and not at the top. */
export function useAct(again: (quiet?: boolean) => Promise<void>): Act {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [said, setSaid] = useState("");
  const saidRef = useRef<HTMLParagraphElement>(null);
  const here = useRef(true);
  const running = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const act = useCallback(
    async (work: () => Promise<unknown>, done: string) => {
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      setError(null);
      setSaid("");
      let ok = true;
      try {
        await work();
      } catch (e) {
        ok = false;
        if (here.current) setError(e);
      }
      running.current = false;
      if (!here.current) return ok;
      if (ok) noticesChanged();
      await again(true);
      if (!here.current) return ok;
      setBusy(false);
      if (ok) setSaid(done);
      window.setTimeout(() => {
        if (here.current && (!document.activeElement || document.activeElement === document.body)) saidRef.current?.focus({ preventScroll: true });
      });
      return ok;
    },
    [again],
  );
  return { busy, error, said, saidRef, act };
}

/** The bell looks again. */
export const NOTICES_CHANGED = "atlas:notices";
export const noticesChanged = () => void window.dispatchEvent(new Event(NOTICES_CHANGED));

export interface People {
  all: Colleague[];
  /** Those who can be given work, by name, the person themself first. */
  active: Colleague[];
  /** "You", the name, "Atlas" for null, "Somebody" for an account that is gone. */
  name: (id: string | null) => string;
  /** The names are known, and this person has no account any more. */
  gone: (id: string) => boolean;
  /** Why the names could not be loaded. The pages still work, but nobody can be chosen. */
  error: unknown;
  again: () => void;
}
export function usePeople(): People {
  const { api, me } = useApp();
  const [all, setAll] = useState<Colleague[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    api.ai.team.people().then(
      (p) => live && (setAll(p), setError(null)),
      (e) => live && setError(e),
    );
    return () => void (live = false);
  }, [api, turn]);
  return useMemo(
    () => ({
      all,
      error,
      again: () => setTurn((n) => n + 1),
      gone: (id) => all.length > 0 && !all.some((p) => p.id === id && p.active),
      active: all.filter((p) => p.active).sort((a, b) => Number(b.id === me.id) - Number(a.id === me.id) || a.name.localeCompare(b.name)),
      name: (id) => (id === null ? "Atlas" : id === me.id ? "You" : (all.find((p) => p.id === id)?.name ?? (all.length ? "Somebody" : "\u2026"))), // the names come a moment later
    }),
    [all, error, me.id],
  );
}

/** A form that opens in the place of its button. Call `back()` when it is cancelled: the keyboard goes back to the button that `btn` is on. */
export function useReturn() {
  const btn = useRef<HTMLButtonElement>(null);
  const wanted = useRef(false);
  useEffect(() => {
    if (!wanted.current || !btn.current) return;
    wanted.current = false;
    btn.current.focus();
  });
  return { btn, back: () => void (wanted.current = true) };
}

/** The version the person saw when the form was opened. After "somebody else changed this" it is the one on the page now: the words stay, and a second press counts. */
export function useSeenRev(now: number, error: unknown): number {
  const [rev, setRev] = useState(now);
  const changed = error instanceof ApiError && error.code === "changed";
  useEffect(() => {
    if (changed) setRev(now);
  }, [changed, now]);
  return rev;
}

export const initialsOf = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
};

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "5 minutes ago", "yesterday", "12 Jan 2027": by the person's own clock. */
export function ago(iso: string, now = Date.now()): string {
  const at = new Date(iso);
  const min = Math.floor((now - at.getTime()) / 60_000);
  if (Number.isNaN(min)) return "";
  if (min < 1) return "just now";
  if (min < 60) return `${plural(min, "minute")} ago`;
  if (min < 24 * 60) return `${plural(Math.floor(min / 60), "hour")} ago`;
  if (min < 7 * 24 * 60) return `${plural(Math.floor(min / 60 / 24), "day")} ago`;
  const p = (n: number) => String(n).padStart(2, "0");
  return formatDate(`${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`);
}

/** Days from today to a date: below 0 = late. Both as plain days, so a change of the clocks moves nothing. */
export const daysTo = (due: string, today = todayIso()) => Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000);

export function dueWords(due: string, done = false, today = todayIso()): { words: string; late: boolean; soon: boolean } {
  const d = daysTo(due, today);
  if (done) return { words: `Was due ${formatDate(due)}`, late: false, soon: false };
  if (d < 0) return { words: `Late by ${plural(-d, "day")}`, late: true, soon: false };
  return { words: d === 0 ? "Due today" : d === 1 ? "Due tomorrow" : `Due ${formatDate(due)}`, late: false, soon: d <= 1 };
}

const STATUS: Record<string, string> = { todo: "To do", doing: "In work", done: "Done" };
/** One line of a history, without the name in front of it. */
export function eventWords(e: TeamEvent): string {
  switch (e.what) {
    case "created": return "gave this task";
    case "given": return `gave it to ${e.note}`;
    case "status": return `set it to ${STATUS[e.note] ?? e.note}`;
    case "due": return e.note ? `set the date to ${formatDate(e.note)}` : "took the date away";
    case "edited": return "changed the text";
    case "comment": return "wrote";
    case "found": return e.note ? `found it in pull request ${e.note}` : "found it";
    case "reported": return "reported it";
    case "fix": return "asked Atlas to fix it";
    case "assign": return `gave it to ${e.note}`;
    case "fix_url": return "has a pull request with a fix";
    case "fixed": return "says it is fixed";
    case "merged": return `saw the merge of ${e.note || "the fix"}`;
    case "looks_gone": return "looked again: the defect is gone";
    case "not_checked": return "looked again and is not sure";
    case "still_there": return "looked again: the defect is still there";
    case "fix_failed": return "could not write a fix";
    case "fix_closed": return "saw that the fix was closed without a merge";
    case "fix_elsewhere": return "saw that the fix was merged into another branch";
    case "left": return "took the person who had it out of the project";
    case "reject": return "says it is not a defect";
    case "close": return "tested it and closed it";
    case "reopen": return "opened it again";
    default: return e.what;
  }
}
/** The note is shown below the line when the line does not say it already. */
export const eventNote = (e: TeamEvent) => (["created", "given", "status", "due", "assign", "merged", "found", "fix_url", "fix_closed", "fix_elsewhere"].includes(e.what) ? "" : e.note);

/** Why a feature does not work, when it is not the usual reason. */
export const notReady = (e: unknown, what: string) =>
  e instanceof ApiError && e.code === "team_not_ready" ? `${what} is not switched on yet. Please tell an admin.` : undefined;

/** Only pages of these two features: the words of a notice come from people and from an AI, the link decides where a click goes. */
export const safeLink = (link: string) => (/^\/(team|quality)(\/[a-z]+)?(\/[A-Za-z0-9-]{1,64})?$/.test(link) ? link : null);
