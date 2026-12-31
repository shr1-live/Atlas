import { audio, play, sayable, speechParts } from "./atlasVoice";

/** Asks Atlas Fixer on this computer for the sound (MP3). The ElevenLabs key stays there; this page never sees it. */
export type RealVoice = (text: string, voice: string, speed: number, signal: AbortSignal) => Promise<ArrayBuffer>;

/** Whole sentences together sound more natural than one by one. The first stays short, so that Atlas starts soon. */
export function realParts(text: string, most = 260): string[] {
  const [first, ...rest] = speechParts(text);
  const out: string[] = first ? [first] : [];
  let fresh = true;
  for (const p of rest) {
    if (!fresh && out[out.length - 1].length + p.length < most) out[out.length - 1] += ` ${p}`;
    else out.push(p);
    fresh = false;
  }
  return out;
}

/** Speaks with a real voice. Returns what was not said (no credits, no internet), for another voice. */
export async function speakReal(said: string, o: { get: RealVoice; voice: string; speed: number; failed?: (e: unknown) => void }): Promise<string> {
  const text = sayable(said);
  const c = audio();
  if (!c) return text;
  const parts = realParts(text);
  const stop = new AbortController();
  const jobs = new Map<number, Promise<AudioBuffer | null>>();
  const make = (i: number) => {
    if (i < parts.length && !jobs.has(i) && !stop.signal.aborted)
      jobs.set(i, o.get(parts[i], o.voice, o.speed, stop.signal).then((d) => c.decodeAudioData(d)).catch((e: unknown) => {
        if (!stop.signal.aborted) o.failed?.(e);
        return null;
      }));
    return jobs.get(i) ?? Promise.resolve(null);
  };
  // One part ahead only: what is never said must not cost credits.
  const left = await play(c, text, parts, make, { ahead: true, stopped: () => stop.abort(), late: () => o.failed?.(new Error("late")), limit: 9000 });
  stop.abort();
  return left;
}
