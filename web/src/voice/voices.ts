/**
 * Picking a natural voice. Browsers ship many voices; the old "desktop" ones sound robotic, while
 * the network and neural ones (Edge "… Online (Natural)", Chrome "Google …", Apple "Premium" and
 * "Enhanced", Android neural) sound human. We rank them and pick the best for the language.
 */
export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  voiceURI: string;
  default?: boolean;
}

const ROBOTIC = /espeak|compact|zarvox|bad news|bahh|bells|boing|bubbles|cellos|deranged|good news|hysterical|jester|organ|superstar|trinoids|whisper|wobble|albert|fred|junior|ralph|kathy|princess/i;

export function voiceScore(v: VoiceLike, lang: string): number {
  let s = 0;
  const want = lang.toLowerCase();
  const have = (v.lang || "").toLowerCase().replace("_", "-");
  if (have === want) s += 30;
  else if (have.split("-")[0] === want.split("-")[0]) s += 20;
  else s -= 100;
  const n = v.name;
  if (/natural/i.test(n)) s += 60;
  if (/neural/i.test(n)) s += 55;
  if (/premium/i.test(n)) s += 45;
  if (/enhanced/i.test(n)) s += 40;
  if (/siri/i.test(n)) s += 35;
  if (/google/i.test(n)) s += 30;
  if (/online/i.test(n)) s += 15;
  if (!v.localService) s += 5;
  if (/desktop/i.test(n)) s -= 25;
  if (ROBOTIC.test(n)) s -= 80;
  return s;
}

export function isNatural(v: VoiceLike): boolean {
  return /natural|neural|premium|enhanced|siri|google/i.test(v.name) && !ROBOTIC.test(v.name);
}

export function rankVoices<T extends VoiceLike>(voices: T[], lang: string): T[] {
  return [...voices].sort((a, b) => voiceScore(b, lang) - voiceScore(a, lang) || a.name.localeCompare(b.name));
}

export function bestVoice<T extends VoiceLike>(voices: T[], lang: string, preferredURI?: string | null): T | null {
  if (preferredURI) {
    const p = voices.find((v) => v.voiceURI === preferredURI);
    if (p) return p;
  }
  const ranked = rankVoices(voices, lang);
  return ranked.length && voiceScore(ranked[0], lang) > -100 ? ranked[0] : null;
}

/** A calm British voice when this browser has one: male first, as in the films. It is the browser's own voice, not an actor's. */
export function britishVoice<T extends VoiceLike>(voices: T[]): T | null {
  const gb = voices.filter((v) => /^en[-_]gb/i.test(v.lang) && !ROBOTIC.test(v.name));
  const male = gb.filter((v) => /\b(ryan|thomas|daniel|george|oliver|arthur|noah|elliot|ethan|alfie|male)\b/i.test(v.name) && !/female/i.test(v.name));
  return rankVoices(male, "en-GB")[0] ?? rankVoices(gb, "en-GB")[0] ?? null;
}

/** Splits text into sentence-sized parts: long single utterances get cut off in some browsers. */
export function chunkForSpeech(text: string, max = 220): string[] {
  const parts = text.match(/[^.!?\n]+[.!?]*\s*/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const p of parts) {
    if ((cur + p).length > max && cur) {
      out.push(cur.trim());
      cur = "";
    }
    if (p.length > max) {
      for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max).trim());
    } else cur += p;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.filter(Boolean);
}
