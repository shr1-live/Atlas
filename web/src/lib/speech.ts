/**
 * Voice helpers on top of the browser's own Web Speech API (no extra packages, no extra hosts).
 * Dictation uses SpeechRecognition; Read aloud uses speechSynthesis. Both are optional: callers hide
 * their buttons when the browser does not offer them.
 */
import { useSyncExternalStore } from "react";
import { readPrefs } from "../voice/prefs";
import { chunkForSpeech, deepVoice } from "../voice/voices";

/* ---------- Dictation (speech to text) ---------- */

/** The small part of SpeechRecognition that Atlas uses, typed here because TypeScript's DOM types lack it. */
export interface RecognitionAlternative {
  readonly transcript: string;
}
export interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: RecognitionAlternative;
}
export interface RecognitionResultList {
  readonly length: number;
  readonly [index: number]: RecognitionResult;
}
export interface RecognitionResultEvent {
  readonly resultIndex: number;
  readonly results: RecognitionResultList;
}
export interface RecognitionErrorEvent {
  readonly error: string;
}
export interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type RecognitionConstructor = new () => Recognition;

/** The browser's SpeechRecognition (or the webkit-prefixed one), or null when there is none. */
export function getRecognition(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as RecognitionConstructor) : null;
}

/** Everything heard so far in this dictation, final and in-progress parts together. */
export function transcriptOf(e: RecognitionResultEvent): string {
  let text = "";
  for (let i = 0; i < e.results.length; i++) text += e.results[i][0]?.transcript ?? "";
  return text.trim();
}

/** The question box text with the dictated words added after what was already typed. */
export function appendDictation(before: string, heard: string, max: number): string {
  if (!heard) return before;
  const gap = before && !/\s$/.test(before) ? " " : "";
  return (before + gap + heard).slice(0, max);
}

/** A plain-words message for a dictation error, or null when nothing needs saying (the person stopped it). */
export function dictationErrorMessage(code: string): string | null {
  switch (code) {
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Atlas cannot use the microphone. Allow the microphone for this site in your browser, then try again.";
    case "no-speech":
      return "No speech was heard. Press the microphone and start speaking.";
    case "audio-capture":
      return "No microphone was found. Check that one is connected, or type the question.";
    case "network":
      return "Dictation needs an internet connection. Check your connection, or type the question.";
    default:
      return "Dictation stopped because of a problem. Try again, or type the question.";
  }
}

/* ---------- Read aloud (text to speech) ---------- */

/** True when the browser can read text aloud. */
export function canSpeak(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    !!window.speechSynthesis &&
    typeof window.SpeechSynthesisUtterance === "function"
  );
}

/** Answer text as it should sound: no citation markers like [1], no ** or bullet marks. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\[\d+(?:\s*[,–-]\s*\d+)*\]/g, "")
    .replace(/\*\*|__/g, "")
    .replace(/^\s*#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/`/g, "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (/[.!?:;,]$/.test(line) ? line : `${line}.`))
    .join(" ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// One utterance at a time across the whole app: who is reading now, and who wants to know.
let current: { owner: string; utterance: SpeechSynthesisUtterance } | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

/**
 * The most natural voice the browser has for this language (Edge "Natural", Chrome "Google", Apple
 * "Premium"/"Enhanced"), or the one the person picked. Null means the browser default.
 */
export function naturalVoice(lang: string): SpeechSynthesisVoice | null {
  return pick(lang).voice;
}
/** The voice and how low it is spoken: a voice that is not a man's is spoken low. */
function pick(lang: string): { voice: SpeechSynthesisVoice | null; pitch: number } {
  if (!canSpeak() || typeof window.speechSynthesis.getVoices !== "function") return { voice: null, pitch: 1 };
  return deepVoice(window.speechSynthesis.getVoices(), lang, readPrefs().voiceURI);
}

/** Read text aloud for one owner (an answer id). Stops whatever was reading before. */
export function speak(owner: string, text: string): void {
  if (!canSpeak()) return;
  const synth = window.speechSynthesis;
  current = null;
  synth.cancel();
  const lang = (typeof navigator !== "undefined" && navigator.language) || "en-US";
  const { voice, pitch } = pick(lang);
  const rate = readPrefs().rate;
  // Sentence-sized parts: some browsers cut one long utterance off after about 15 seconds.
  const parts = chunkForSpeech(text);
  if (!parts.length) return;
  const utterances = parts.map((part) => {
    const u = new window.SpeechSynthesisUtterance(part);
    u.lang = voice?.lang || lang;
    if (voice) u.voice = voice;
    u.rate = rate;
    u.pitch = pitch;
    return u;
  });
  const last = utterances[utterances.length - 1];
  const finish = () => {
    // A cancelled older utterance can still report its end: only the current one clears the state.
    if (current?.utterance === last) {
      current = null;
      notify();
    }
  };
  last.onend = finish;
  last.onerror = finish;
  current = { owner, utterance: last };
  notify();
  utterances.forEach((u) => synth.speak(u));
}

/** Stop reading. With an owner, only stops if that owner is the one reading. */
export function stopSpeaking(owner?: string): void {
  if (!canSpeak()) return;
  if (owner !== undefined && current?.owner !== owner) return;
  const was = current;
  current = null;
  window.speechSynthesis.cancel();
  if (was) notify();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** True while this owner's text is being read aloud. */
export function useSpeaking(owner: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => current?.owner === owner,
    () => false,
  );
}
