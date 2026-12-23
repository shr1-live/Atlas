import { useSyncExternalStore } from "react";
import type { FromWorker, ToWorker } from "./kokoro/worker";
import { chunkForSpeech } from "./voices";

/**
 * Speaks with the Jarvis voice (Kokoro, British, runs in this browser) with a light computer effect, and tells how loud it is right
 * now, so that the rings can follow it. Sentences are made ahead while the first one already plays.
 */
export type JarvisState = "off" | "checking" | "missing" | "loading" | "ready" | "failed";
interface Status {
  state: JarvisState;
  /** 0 to 1 while the model is downloaded. */
  progress: number;
  why: string;
}
export const MODEL_MB = 92;
export const JARVIS_VOICES = [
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
export const jarvisStatus = () => status;
export function useJarvis(): Status {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => status,
    () => status,
  );
}
export const jarvisSupported = () => typeof Worker === "function" && typeof WebAssembly === "object" && typeof AudioContext === "function" && typeof caches === "object" && !!crypto.subtle;

type Port = Pick<Worker, "postMessage" | "terminate"> & { onmessage: ((e: MessageEvent<FromWorker>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
let makeWorker = (): Port => new Worker(new URL("./kokoro/worker.ts", import.meta.url), { type: "module" }) as Port;
let worker: Port | null = null;
const waiting = new Map<number, (s: Float32Array | null) => void>();
let settle: ((ok: boolean) => void)[] = [];
let nextId = 1;
/** Seconds of work for one second of speech on this computer. Measured on every sentence. */
let cost = 1;

/** Forget sentences that were asked for but not made yet. */
function drop() {
  send({ do: "drop", before: nextId });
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
  } else if (m.is === "missing") {
    set({ state: "missing" });
    done(false);
  } else if (m.is === "failed") {
    set({ state: "failed", why: m.why });
    done(false);
  } else {
    if (m.samples?.length && m.ms) cost = cost * 0.6 + (m.ms / 1000 / (m.samples.length / RATE)) * 0.4;
    waiting.get(m.id)?.(m.samples);
    waiting.delete(m.id);
  }
}

/** Gets the voice ready. Without `download` it uses only a model that is already on this computer. */
export function loadJarvis(download: boolean): Promise<boolean> {
  if (!jarvisSupported()) return Promise.resolve(false);
  if (status.state === "ready") return Promise.resolve(true);
  return new Promise((resolve) => {
    settle.push(resolve);
    if (status.state === "checking" || (status.state === "loading" && worker)) return; // already on its way
    if (!worker) {
      worker = makeWorker();
      worker.onmessage = (e) => onMessage(e.data);
      worker.onerror = () => {
        set({ state: "failed", why: "the voice stopped" });
        worker?.terminate();
        worker = null;
        waiting.forEach((f) => f(null));
        waiting.clear();
        done(false);
      };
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
  if (first && first.length > 90) {
    const cut = first.slice(20, 90).search(/[,;:]\s/);
    if (cut >= 0) out.splice(0, 1, first.slice(0, 20 + cut + 1), first.slice(20 + cut + 1).trim());
  }
  return out;
}

const LRU = 40;
const made = new Map<string, Float32Array>();
const making = new Map<string, Promise<Float32Array | null>>();
function make(text: string, voice: string, speed: number): Promise<Float32Array | null> {
  const key = `${voice}|${speed}|${text}`;
  const old = made.get(key);
  if (old) return Promise.resolve(old);
  const now = making.get(key);
  if (now) return now; // it is being made already
  const id = nextId++;
  const sound = new Promise<Float32Array | null>((r) => waiting.set(id, r)).then((s) => {
    making.delete(key);
    if (s) {
      made.set(key, s);
      if (made.size > LRU) made.delete(made.keys().next().value!);
    }
    return s;
  });
  making.set(key, sound);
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
const seconds = (text: string, speed: number) => text.length / 15 / speed; // about 15 letters a second

/** Speaks and ends when the last word was said or it was stopped. false: this voice cannot speak now, use another. */
export async function speakJarvis(text: string, o: SpeakOptions): Promise<boolean> {
  const c = status.state === "ready" ? audio() : null;
  if (!c || !input) return false;
  stopJarvis();
  const parts = speechParts(text);
  if (!parts.length) return true;
  let stopped = false;
  let saying = 0;
  let halt: () => void = () => {};
  const halted = new Promise<null>((r) => (halt = () => r(null)));
  const sources: AudioBufferSourceNode[] = [];
  const me = {
    stop: () => {
      stopped = true;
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
  const jobs = parts.map((p) => make(p, o.voice, o.speed));
  let from = 0; // when the next part starts, in the time of the audio chain
  let last: Promise<unknown> | null = null;
  for (let i = 0; i < parts.length; i++) {
    const s = await Promise.race([jobs[i], halted]);
    if (stopped) break;
    if (!s) {
      if (last) continue;
      break; // nothing was said yet: another voice can say it
    }
    // On a slow computer: wait a little now, instead of a gap in the middle of the answer.
    if (i === 0 && cost > 1 && parts.length > 1) {
      const left = parts.slice(1).reduce((n, p) => n + seconds(p, o.speed), 0);
      const wait = Math.min(2.5, Math.max(0, left * (cost - 1) - s.length / RATE));
      if (wait > 0.2) await Promise.race([new Promise((r) => setTimeout(r, wait * 1000)), halted]);
      if (stopped) break;
    }
    const b = c.createBuffer(1, s.length, RATE);
    b.copyToChannel(s as Float32Array<ArrayBuffer>, 0);
    const n = c.createBufferSource();
    n.buffer = b;
    n.connect(o.robot ? input.robot : input.clean);
    const at = Math.max(c.currentTime + 0.02, from);
    from = at + b.duration;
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
  return stopped || last !== null;
}
/** Stops and returns what was not said yet, from the start of the sentence that was cut. */
export function stopJarvis(): string {
  const p = playing;
  playing = null;
  const rest = p?.rest() ?? "";
  p?.stop();
  return rest;
}

/** Only for tests. */
export function resetJarvis(port?: () => Port) {
  stopJarvis();
  worker = null;
  waiting.clear();
  made.clear();
  making.clear();
  settle = [];
  cost = 1;
  ctx = null;
  input = null;
  meter = null;
  if (port) makeWorker = port;
  set({ state: "off", progress: 0, why: "" });
}
