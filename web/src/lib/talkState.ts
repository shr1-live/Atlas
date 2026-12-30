import { readPrefs } from "../voice/prefs";
import { useSyncExternalStore } from "react";
import type { AskResponse } from "../api";
import { canSpeak, getRecognition } from "./speech";

/** "stopped": the person moved on (Stop, a newer question, another chat). "failed": the reason is on the page. */
export type AskResult = AskResponse | "stopped" | "failed";
export interface AskHandler {
  ask: (question: string) => Promise<AskResult>;
  cancel: () => void;
  /** Search in one document (its title, or null when none or several match); null: search everywhere. */
  searchIn: (name: string | null) => string | null;
  /** The document that is chosen on the page, or null. */
  chosen?: () => string | null;
  /** Starts a code job in the chat, after the person's Yes. The change is shown there and waits for approval. */
  /** Gives null when Atlas Fixer took the job, else the reason why not. */
  code?: (job: { task: string; repo: string; branch: string | null }) => Promise<string | null>;
}

let open = false;
let handler: AskHandler | null = null;
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  if (open === v) return;
  open = v;
  listeners.forEach((l) => l());
};

/** With a dictation program (Wispr Flow) the browser needs no speech recognition of its own. */
export const talkSupported = () => (getRecognition() !== null || readPrefs().dictation) && canSpeak();
export const talkOpen = () => open;
export const openTalk = () => set(true);
export const closeTalk = () => set(false);
/** Words that were typed on the home screen. Atlas answers them on the screen, without a microphone and without a voice. */
let typed: { text: string; n: number } | null = null;
let count = 0;
export function tellAtlas(text: string) {
  typed = { text, n: ++count };
  if (open) listeners.forEach((l) => l());
  else set(true);
}
/** A question that was typed, and the Ask page was left before it was clear where it goes. It waits for the box. */
let unsent = "";
export const keepUnsent = (text: string) => void (unsent = text);
export const unsentNow = () => unsent;
/** Who is signed in. Words that somebody typed are never shown to, or done for, the next person in this tab. */
let user = "";
export const talkUser = () => user;
export function setTalkUser(id: string) {
  user = id;
  typed = null;
  unsent = "";
  set(false);
}
export const typedNow = () => typed;
export function useTyped() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => typed,
    () => null,
  );
}
export const typedDone = (n: number) => {
  if (typed?.n === n) typed = null;
};

export const setAskHandler = (h: AskHandler | null) => {
  handler = h;
};
export const askHandler = () => handler;

export function useTalkOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
}

/** The Ask page's handler, waiting a moment while that page opens. */
export async function waitForAsk(ms = 4000): Promise<AskHandler | null> {
  for (let t = 0; t < ms && !handler; t += 50) await new Promise((r) => setTimeout(r, 50));
  return handler;
}
