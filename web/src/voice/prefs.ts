import type { CallMe } from "../lib/butler";

/**
 * Voice settings, kept in this browser only (localStorage). Shared by Read aloud on the Ask page and
 * the voice assistant on the Code page.
 */
export interface VoicePrefs {
  voiceURI: string | null;
  rate: number;
  autoSpeak: boolean;
  handsFree: boolean;
  /** jarvis: the British voice that runs in this browser, after it was downloaded once. */
  engine: "browser" | "server" | "jarvis" | "real";
  /** The ElevenLabs voice (its id), through Atlas Fixer on this computer. */
  realVoice: string;
  jarvisVoice: string;
  /** The light computer effect on the Jarvis voice. */
  robot: boolean;
  callMe: CallMe;
  /** Talking while Atlas speaks stops it. */
  talkOver: boolean;
  /** Keep listening when another window or tab is in front. Needed to control the computer by voice. */
  behind: boolean;
  /** The person speaks with a dictation program (Wispr Flow): it writes in the box, Atlas sends it and answers aloud. */
  dictation: boolean;
}

const KEY = "atlas-voice";
export const DEFAULT_PREFS: VoicePrefs = { voiceURI: null, rate: 1, autoSpeak: false, handsFree: false, engine: "browser", jarvisVoice: "george", realVoice: "", robot: false, callMe: "sir", talkOver: true, behind: false, dictation: false };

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
      engine: p.engine === "server" || p.engine === "jarvis" || (p.engine === "real" && typeof p.realVoice === "string" && p.realVoice) ? p.engine : "browser",
      jarvisVoice: typeof p.jarvisVoice === "string" ? p.jarvisVoice : "george",
      realVoice: typeof p.realVoice === "string" ? p.realVoice : "",
      robot: p.v === 2 && p.robot === true, // it was on by default before, and sounded like a robot
      callMe: ["sir", "ma'am", "name", "none"].includes(p.callMe) ? p.callMe : "sir",
      talkOver: p.talkOver !== false,
      behind: p.behind === true,
      dictation: p.dictation === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writePrefs(p: VoicePrefs) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...p, v: 2 }));
  } catch {
    /* storage can be blocked */
  }
}
