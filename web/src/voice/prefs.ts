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
  /** atlas: the British voice that runs in this browser, after it was downloaded once. */
  engine: "browser" | "server" | "atlas" | "real";
  /** The ElevenLabs voice (its id), through Atlas Fixer on this computer. */
  realVoice: string;
  atlasVoice: string;
  /** The light computer effect on the Atlas voice. */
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
export const DEFAULT_PREFS: VoicePrefs = { voiceURI: null, rate: 1, autoSpeak: false, handsFree: false, engine: "atlas", atlasVoice: "george", realVoice: "", robot: false, callMe: "sir", talkOver: true, behind: false, dictation: false };

export function readPrefs(): VoicePrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PREFS;
    const p = JSON.parse(raw);
    // Saved before the rename: the old engine name and voice field are still read, never written
    // Before version 3 the browser voice was the start value and not a choice: the owner wants the Atlas voice for everybody
    const engine = p.engine === "jarvis" || (p.engine === "browser" && !(p.v >= 3)) ? "atlas" : p.engine;
    const atlasVoice = p.atlasVoice ?? p.jarvisVoice;
    return {
      voiceURI: typeof p.voiceURI === "string" && p.v >= 3 ? p.voiceURI : null, // the high voice of before is not kept
      rate: typeof p.rate === "number" && p.rate >= 0.6 && p.rate <= 1.6 ? p.rate : 1,
      autoSpeak: !!p.autoSpeak,
      handsFree: !!p.handsFree,
      engine: engine === "server" || engine === "browser" || (engine === "real" && typeof p.realVoice === "string" && p.realVoice) ? engine : "atlas",
      atlasVoice: typeof atlasVoice === "string" ? atlasVoice : "george",
      realVoice: typeof p.realVoice === "string" ? p.realVoice : "",
      robot: p.v >= 2 && p.robot === true, // it was on by default before, and sounded like a robot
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
    localStorage.setItem(KEY, JSON.stringify({ ...p, v: 3 }));
  } catch {
    /* storage can be blocked */
  }
}
