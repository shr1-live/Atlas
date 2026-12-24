import { useSyncExternalStore } from "react";
import { phraseOf } from "./steps";

/**
 * What Jarvis knows about one admin: routines ("good morning" does these things) and preferences ("I prefer rupees"). Kept in this
 * browser, one book per person. Preferences are given to the AI on this computer when it builds an app; routines go nowhere.
 */
export interface Routine {
  id: string;
  phrase: string;
  steps: string[];
}
interface About {
  routines: Routine[];
  likes: { id: string; text: string }[];
}
const EMPTY: About = { routines: [], likes: [] };
const MAX = 30;
const key = (user: string) => `atlas-about:${user}`;
const cache = new Map<string, { raw: string | null; about: About }>();
const listeners = new Set<() => void>();
const newId = () => Math.random().toString(36).slice(2, 10);

export function readAbout(user: string): About {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key(user));
  } catch {
    /* storage can be blocked */
  }
  const hit = cache.get(user);
  if (hit && hit.raw === raw) return hit.about;
  let about = EMPTY;
  try {
    const v = JSON.parse(raw ?? "null") as Partial<About> | null;
    const arr = (x: unknown) => (Array.isArray(x) ? (x as Record<string, unknown>[]) : []);
    about = {
      routines: arr(v?.routines).filter((r) => typeof r?.id === "string" && typeof r.phrase === "string" && Array.isArray(r.steps) && r.steps.length > 0 && r.steps.every((s) => typeof s === "string")) as unknown as Routine[],
      likes: arr(v?.likes).filter((l) => typeof l?.id === "string" && typeof l.text === "string") as unknown as About["likes"],
    };
  } catch {
    /* broken storage: start again */
  }
  cache.set(user, { raw, about });
  return about;
}
function write(user: string, about: About) {
  let raw: string | null = null;
  try {
    localStorage.setItem(key(user), JSON.stringify(about));
    raw = localStorage.getItem(key(user));
  } catch {
    /* blocked: then it lasts until the page closes */
  }
  cache.set(user, { raw, about });
  listeners.forEach((l) => l());
}

/** These words always keep their meaning, whatever a routine is called. */
const TAKEN = /^(?:yes|yeah|no|ok|okay|stop|cancel|pause|sure|go ahead|do it|confirm|help|go on|repeat|open it|block it|abort|wait|never mind|good ?bye|bye|right|correct|thanks|thank you)$/;
/** Why this cannot be a routine, or "". */
export function whyNotRoutine(phrase: string, steps: string[]): string {
  if (phrase.length < 3 || phrase.length > 60) return "The words for a routine must have 3 to 60 letters.";
  if (TAKEN.test(phrase)) return `“${phrase}” already has a meaning. Choose other words.`;
  if (!steps.length) return "Say at least one thing to do.";
  if (steps.length > 10) return "Ten things are the most for one routine.";
  return "";
}

export const routineFor = (user: string, said: string): Routine | null => {
  const p = phraseOf(said).replace(/^(?:start|run|do) (?:my |the )?(.+?) routine$/, "$1");
  return readAbout(user).routines.find((r) => r.phrase === p) ?? null;
};
/** For a new app: "" or one line for the AI on this computer. */
export const likesLine = (user: string) => {
  const l = readAbout(user).likes.map((x) => x.text);
  return l.length ? `What this person said about their taste (use what fits, ignore the rest): ${l.join("; ")}`.slice(0, 600) : "";
};

export function useAbout(user: string) {
  const about = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      window.addEventListener("storage", l);
      return () => {
        listeners.delete(l);
        window.removeEventListener("storage", l);
      };
    },
    () => readAbout(user),
    () => EMPTY,
  );
  return {
    ...about,
    /** A routine with the same words is replaced. "" when saved, else why not. */
    saveRoutine: (phrase: string, steps: string[]): string => {
      const p = phraseOf(phrase);
      const s = steps.map((x) => x.trim().slice(0, 200)).filter(Boolean);
      const no = whyNotRoutine(p, s);
      if (no) return no;
      const a = readAbout(user);
      const rest = a.routines.filter((r) => r.phrase !== p);
      if (rest.length >= MAX) return "You have the most routines I can keep. Delete one first.";
      write(user, { ...a, routines: [...rest, { id: newId(), phrase: p, steps: s }] });
      return "";
    },
    addLike: (text: string): boolean => {
      const a = readAbout(user);
      if (a.likes.length >= MAX) return false;
      if (!a.likes.some((l) => l.text.toLowerCase() === text.toLowerCase())) write(user, { ...a, likes: [...a.likes, { id: newId(), text: text.slice(0, 200) }] });
      return true;
    },
    remove: (id: string) => {
      const a = readAbout(user);
      write(user, { routines: a.routines.filter((r) => r.id !== id), likes: a.likes.filter((l) => l.id !== id) });
    },
    forgetLikes: () => write(user, { ...readAbout(user), likes: [] }),
  };
}
