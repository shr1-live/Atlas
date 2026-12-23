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
}

let open = false;
let handler: AskHandler | null = null;
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  if (open === v) return;
  open = v;
  listeners.forEach((l) => l());
};

export const talkSupported = () => getRecognition() !== null && canSpeak();
export const talkOpen = () => open;
export const openTalk = () => set(true);
export const closeTalk = () => set(false);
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
