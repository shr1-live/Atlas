/**
 * Voice settings, kept in this browser only (localStorage). Shared by Read aloud on the Ask page and
 * the voice assistant on the Code page.
 */
export interface VoicePrefs {
  voiceURI: string | null;
  rate: number;
  autoSpeak: boolean;
  handsFree: boolean;
  engine: "browser" | "server";
}

const KEY = "atlas-voice";
export const DEFAULT_PREFS: VoicePrefs = { voiceURI: null, rate: 1, autoSpeak: false, handsFree: false, engine: "browser" };

export function readPrefs(): VoicePrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw);
    return {
      voiceURI: typeof p.voiceURI === "string" ? p.voiceURI : null,
      rate: typeof p.rate === "number" && p.rate >= 0.6 && p.rate <= 1.6 ? p.rate : 1,
      autoSpeak: !!p.autoSpeak,
      handsFree: !!p.handsFree,
      engine: p.engine === "server" ? "server" : "browser",
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writePrefs(p: VoicePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* storage can be blocked */
  }
}
