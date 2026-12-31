import { useSyncExternalStore } from "react";
import type { FromWorker, ToWorker } from "./kokoro/worker";
import { chunkForSpeech } from "./voices";

/**
 * Speaks with the Atlas voice (Kokoro, British, runs in this browser) with a light computer effect, and tells how loud it is right
 * now, so that the rings can follow it. Sentences are made ahead while the first one already plays.
 */
export type AtlasVoiceState = "off" | "checking" | "missing" | "loading" | "ready" | "failed";
interface Status {
  state: AtlasVoiceState;
  /** 0 to 1 while the model is downloaded. */
  progress: number;
  why: string;
}
export const MODEL_MB = 92;
export const ATLAS_VOICES = [
  { id: "george", label: "George, calm" },
  { id: "daniel", label: "Daniel" },
  { id: "fable", label: "Fable, storyteller" },
  { id: "lewis", label: "Lewis, deep" },
];
const RATE = 24_000;

let status: Status = { state: "off", progress: 0, why: "" };
const listeners = new Set<() => void>();
const set = (s: Partial<Status>) => {
  status = { ...status, ...s };
  listeners.forEach((l) => l());
};
export const atlasVoiceSounds = () => voiceLevel() > 0.01;
export const atlasVoiceStatus = () => status;
export function useAtlasVoice(): Status {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => status,
    () => status,
  );
}
export const atlasVoiceSupported = () => typeof Worker === "function" && typeof WebAssembly === "object" && typeof AudioContext === "function" && typeof caches === "object" && !!crypto.subtle;

type Port = Pick<Worker, "postMessage" | "terminate"> & { onmessage: ((e: MessageEvent<FromWorker>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
let makeWorker = (): Port => new Worker(new URL("./kokoro/worker.ts", import.meta.url), { type: "module" }) as Port;
let worker: Port | null = null;
const waiting = new Map<number, (s: Float32Array | null) => void>();
let settle: ((ok: boolean) => void)[] = [];
let wish = false; // a download was asked for while it was still being looked up
let nextId = 1;
/** Seconds of work for one second of speech on this computer. Measured on every sentence. */
let cost = 1;

const making = new Map<string, { id: number; sound: Promise<Float32Array | null> }>();
/**
 * Forget the sentences that were asked for but not made yet. Whoever waits for them is told now, not when the worker comes to it:
 * else a new speech with the same words would wait for sound that never comes. The one being made is kept, it is ready soon.
 */
function drop() {
  const keep = Math.min(...waiting.keys());
  send({ do: "drop", before: nextId, keep: Number.isFinite(keep) ? keep : 0 });
  for (const [k, m] of making) if (m.id !== keep) making.delete(k);
  for (const [id, tell] of [...waiting])
    if (id !== keep) {
      waiting.delete(id);
      tell(null);
    }
}
const send = (m: ToWorker) => worker?.postMessage(m);
function done(ok: boolean) {
  settle.forEach((f) => f(ok));
  settle = [];
}
function onMessage(m: FromWorker) {
  if (m.is === "progress") set({ state: "loading", progress: m.part });
  else if (m.is === "ready") {
    set({ state: "ready", progress: 1, why: "" });
    done(true);
  } else if (m.is === "missing" && wish) {
    wish = false;
    set({ state: "loading", progress: 0 });
    send({ do: "load", download: true });
  } else if (m.is === "missing") {
    set({ state: "missing" });
    done(false);
  } else if (m.is === "failed") {
    set({ state: "failed", why: m.why });
    done(false);
  } else {
    if (m.samples?.length) misses = 0;
    if (m.samples?.length && m.ms) cost = cost * 0.6 + (m.ms / 1000 / (m.samples.length / RATE)) * 0.4;
    waiting.get(m.id)?.(m.samples);
    waiting.delete(m.id);
  }
}

function end(s: Partial<Status>) {
  wish = false;
  worker?.terminate();
  worker = null;
  making.clear();
  const all = [...waiting.values()];
  waiting.clear();
  all.forEach((tell) => tell(null));
  set(s);
  done(false);
}
/** Stop a download. */
export const cancelAtlasVoice = () => end({ state: "missing", progress: 0, why: "" });

/** The voice comes by itself the first time, but not over mobile data or with "save data" on: then the person asks for it in the settings. */
export function mayDownload(): boolean {
  const net = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection;
  // Phones and tablets always ask first: not all of them tell what network they are on
  if (/iPhone|iPad|Android/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return false;
  return !net?.saveData && net?.type !== "cellular";
}
/** This computer was too slow for the voice: not tried again by itself until the page is loaded again. */
let tooSlow = false;
/** Late first words in a row. One can be a busy moment, two are not. */
let misses = 0;
/** For Talk, when it opens: the voice comes by itself where that is fine. After a failure only the button tries again (92 MB). */
export const autoLoad = () => (tooSlow || status.state === "failed" ? Promise.resolve(false) : loadAtlasVoice(mayDownload()));

/** Gets the voice ready. Without `download` it uses only a model that is already on this computer. */
export function loadAtlasVoice(download: boolean): Promise<boolean> {
  if (!atlasVoiceSupported()) return Promise.resolve(false);
  if (status.state === "ready") return Promise.resolve(true);
  return new Promise((resolve) => {
    settle.push(resolve);
    if (download) tooSlow = false;
    if (status.state === "checking" || (status.state === "loading" && worker)) {
      wish ||= download && status.state === "checking";
      return; // already on its way
    }
    if (!worker) {
      worker = makeWorker();
      worker.onmessage = (e) => onMessage(e.data);
      worker.onerror = () => end({ state: "failed", why: "the voice stopped" });
    }
    set({ state: download ? "loading" : "checking", progress: 0, why: "" });
    send({ do: "load", download });
  });
}

/* ---- sound ---- */
let ctx: AudioContext | null = null;
let input: { clean: AudioNode; robot: AudioNode } | null = null;
let meter: AnalyserNode | null = null;
let buf: Float32Array<ArrayBuffer> | null = null;

/** One audio chain for everything Atlas plays. Must first be called from a click, or browsers keep it silent. */
export function audio(): AudioContext | null {
  if (typeof AudioContext !== "function") return null;
  if (!ctx) {
    ctx = new AudioContext();
    meter = ctx.createAnalyser();
    meter.fftSize = 512;
    buf = new Float32Array(512);
    meter.connect(ctx.destination);
    // The computer effect, kept light so every word stays clear: less bass, a little edge, a very short metal-like echo.
    const low = ctx.createBiquadFilter();
    low.type = "highpass";
    low.frequency.value = 130;
    const edge = ctx.createBiquadFilter();
    edge.type = "peaking";
    edge.frequency.value = 2600;
    edge.Q.value = 0.9;
    edge.gain.value = 3.5;
    low.connect(edge);
    edge.connect(meter);
    for (const [ms, gain] of [[11, 0.2], [23, 0.12], [41, 0.06]]) {
      const d = ctx.createDelay(0.1);
      d.delayTime.value = ms / 1000;
      const g = ctx.createGain();
      g.gain.value = gain;
      edge.connect(d);
      d.connect(g);
      g.connect(meter);
    }
    input = { clean: meter, robot: low };
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** How loud Atlas is at this moment, 0 to about 1. */
export function voiceLevel(): number {
  if (!meter || !buf) return 0;
  meter.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const x of buf) sum += x * x;
  return Math.min(1, Math.sqrt(sum / buf.length) * 5);
}

/** Two soft rising tones when Talk opens. */
export function chime() {
  const c = audio();
  if (!c || !input) return;
  for (const [f, at] of [[392, 0], [587.3, 0.13], [880, 0.26]]) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "sine";
    o.frequency.value = f;
    g.gain.setValueAtTime(0, c.currentTime + at);
    g.gain.linearRampToValueAtTime(0.09, c.currentTime + at + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0008, c.currentTime + at + 0.55);
    o.connect(g);
    g.connect(input.robot);
    o.start(c.currentTime + at);
    o.stop(c.currentTime + at + 0.6);
  }
}

/** Sentences; a long first one is cut at a comma so that Atlas starts sooner. */
export function speechParts(text: string): string[] {
  const parts = text.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const out = parts.flatMap((s) => (s.length > 240 ? chunkForSpeech(s) : [s]));
  const first = out[0];
  if (first && first.length > 50) {
    const cut = first.slice(12, 90).search(/[,;:]\s/);
    if (cut >= 0) out.splice(0, 1, first.slice(0, 12 + cut + 1), first.slice(12 + cut + 1).trim());
  }
  return out;
}

const LRU = 40;
const made = new Map<string, Float32Array>();

function make(text: string, voice: string, speed: number): Promise<Float32Array | null> {
  const key = `${voice}|${speed}|${text}`;
  const old = made.get(key);
  if (old) return Promise.resolve(old);
  const now = making.get(key);
  if (now) return now.sound; // it is being made already
  const id = nextId++;
  const sound = new Promise<Float32Array | null>((r) => waiting.set(id, r)).then((s) => {
    if (making.get(key)?.id === id) making.delete(key);
    if (s) {
      made.set(key, s);
      if (made.size > LRU) made.delete(made.keys().next().value!);
    }
    return s;
  });
  making.set(key, { id, sound });
  send({ do: "say", id, text, voice, speed });
  return sound;
}
/** Make short fixed sentences ahead, so that they come at once later. */
export function prepare(lines: string[], voice: string, speed: number) {
  if (status.state === "ready") lines.forEach((l) => speechParts(l).forEach((p) => void make(p, voice, speed)));
}

let playing: { stop: () => void; rest: () => string } | null = null;
export interface SpeakOptions {
  voice: string;
  speed: number;
  robot: boolean;
}
/** A sentence that takes longer than this will not come any more. */
export const limits = { sentence: 25_000, first: 10_000 };
/** Money as it is spoken (the voice knows $ and £, but not ₹). */
export const sayable = (t: string) =>
  t.replace(/(?:₹|\bRs\.?|\bINR)\s?(\d[\d,]*(?:\.\d+)?)((?:\s(?:lakhs?|crores?|thousand|million))?)/g, (_, n: string, big: string) => `${n}${big} ${n === "1" && !big ? "rupee" : "rupees"}`);
/** The voice speaks English. Hindi and other scripts are left to the browser's own voice. */
const english = (t: string) => {
  const letters = t.match(/\p{L}/gu)?.length ?? 0;
  return letters === 0 || (t.match(/\p{Script=Latin}/gu)?.length ?? 0) / letters > 0.9;
};
const seconds = (text: string, speed: number) => text.length / 15 / speed; // about 15 letters a second

/** Speaks until the last word was said or it was stopped. Returns what it could NOT say ("" when all is said), for another voice. */
export async function speakAtlasVoice(said: string, o: SpeakOptions): Promise<string> {
  const text = sayable(said);
  const c = status.state === "ready" && english(text) ? audio() : null;
  if (!c) return text;
  stopAtlasVoice(); // before anything new is made: stopping also drops what waits
  if (waiting.size) drop(); // lines made ahead must not stand in front of an answer
  const parts = speechParts(text);
  const jobs = parts.map((p) => make(p, o.voice, o.speed));
  return play(c, text, parts, async (i) => {
    const s = await jobs[i];
    if (!s) return null;
    const b = c.createBuffer(1, s.length, RATE);
    b.copyToChannel(s as Float32Array<ArrayBuffer>, 0);
    return b;
  }, { robot: o.robot, first: limits.first, late: () => {
    // The wait includes sentences that were in front. A computer that was fast enough gets one more try.
    if (++misses < 2 && cost <= 1) return drop();
    tooSlow = true;
    end({ state: "failed", why: "this computer is too slow for it" });
  }, slow: (i, b) => (i === 0 && cost > 1 && parts.length > 1 ? Math.min(1, Math.max(0, parts.slice(1).reduce((n, p) => n + seconds(p, o.speed), 0) * (cost - 1) - b.duration)) : 0) });
}
/** Any voice that can make a sentence into sound: in order, without gaps, and it can be stopped. Returns what was not said. */
export async function play(c: AudioContext, text: string, parts: string[], sound: (i: number) => Promise<AudioBuffer | null>, o: { robot?: boolean; late?: () => void; slow?: (i: number, b: AudioBuffer) => number; stopped?: () => void; limit?: number; /** The same for the first part: nobody waits long in silence. */ first?: number; ahead?: boolean }): Promise<string> {
  if (!input) return text;
  stopAtlasVoice();
  if (!parts.length) return "";
  let stopped = false;
  let saying = 0;
  let halt: () => void = () => {};
  const halted = new Promise<null>((r) => (halt = () => r(null)));
  const sources: AudioBufferSourceNode[] = [];
  const me = {
    stop: () => {
      stopped = true;
      o.stopped?.();
      sources.forEach((s) => {
        s.onended = null;
        s.stop();
      });
      drop();
      halt();
    },
    rest: () => parts.slice(saying).join(" "),
  };
  playing = me;
  if (c.state !== "running") {
    await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 800)), halted]);
    if (stopped) return "";
    if ((c.state as string) !== "running") {
      if (playing === me) playing = null;
      return text; // the browser allows no sound here yet
    }
  }
  let begins = 0; // when the newest part starts
  let from = 0; // when the next part starts, in the time of the audio chain
  let last: Promise<unknown> | null = null;
  let unsaid = "";
  for (let i = 0; i < parts.length; i++) {
    // A voice that costs credits is asked for the next part only when the part before it has begun.
    if (o.ahead && i > 1) {
      const wait = begins - c.currentTime;
      if (wait > 0) await Promise.race([new Promise((r) => setTimeout(r, wait * 1000)), halted]);
      if (stopped) break;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), (i === 0 ? o.first : undefined) ?? o.limit ?? limits.sentence)));
    const s = await Promise.race([sound(i).catch(() => null), halted, late]);
    clearTimeout(timer);
    if (stopped) break;
    if (s === "late") o.late?.();
    if (!s || s === "late") {
      // Never leave a sentence out: "Not for taxis" could be the important one. Another voice says all that is left.
      unsaid = parts.slice(i).join(" ");
      break;
    }
    // On a slow computer: wait a little now, instead of a gap in the middle of the answer.
    const wait = o.slow?.(i, s) ?? 0;
    if (wait > 0.2) await Promise.race([new Promise((r) => setTimeout(r, wait * 1000)), halted]);
    if (stopped) break;
    const n = c.createBufferSource();
    n.buffer = s;
    n.connect(o.robot ? input.robot : input.clean);
    const at = Math.max(c.currentTime + 0.02, from);
    begins = at;
    from = at + s.duration;
    sources.push(n);
    last = new Promise<void>((r) => {
      n.onended = () => {
        saying = i + 1;
        r();
      };
    });
    n.start(at);
  }
  if (last && !stopped) await Promise.race([last, halted]);
  if (playing === me) playing = null;
  return stopped ? "" : unsaid;
}
/** Stops and returns what was not said yet, from the start of the sentence that was cut. */
export function stopAtlasVoice(): string {
  const p = playing;
  playing = null;
  const rest = p?.rest() ?? "";
  p?.stop();
  return rest;
}

/** Only for tests. */
export function resetAtlasVoice(port?: () => Port) {
  stopAtlasVoice();
  worker = null;
  waiting.clear();
  made.clear();
  making.clear();
  settle = [];
  wish = false;
  tooSlow = false;
  misses = 0;
  cost = 1;
  ctx = null;
  input = null;
  meter = null;
  if (port) makeWorker = port;
  set({ state: "off", progress: 0, why: "" });
}
