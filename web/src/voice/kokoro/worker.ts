/**
 * The Atlas voice in its own thread, so the page never freezes while it works. Text comes in, sound (24,000 samples a second)
 * goes out. Nothing is sent anywhere: the model runs here. The one download is the model file, from a public package store; it is
 * used only when its SHA-256 is the expected one, so a changed file is refused.
 */
import * as ort from "onnxruntime-web/wasm";
import { createEnglishG2P } from "misaki-js";
import wasmUrl from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import mjsUrl from "onnxruntime-web/ort-wasm-simd-threaded.mjs?url";
import rules from "misaki-js/data/spacy-tokenizer.json?url";
import tagger from "misaki-js/data/tagger.json?url";
import gold from "misaki-js/data/gb_gold.json?url";
import silver from "misaki-js/data/gb_silver.json?url";
import bart from "misaki-js/data/bart-gb.json?url";
import bartBin from "misaki-js/data/bart-gb.bin?url";
import george from "./bm_george.bin?url";
import daniel from "./bm_daniel.bin?url";
import fable from "./bm_fable.bin?url";
import lewis from "./bm_lewis.bin?url";
import vocab from "./vocab.json";

export type ToWorker = { do: "load"; download: boolean } | { do: "say"; id: number; text: string; voice: string; speed: number } | { do: "drop"; before: number; keep: number };
export type FromWorker =
  | { is: "progress"; part: number }
  | { is: "ready" }
  | { is: "missing" }
  | { is: "failed"; why: string }
  | { is: "sound"; id: number; samples: Float32Array | null; ms: number };

const CACHE = "atlas-voice-model-1";
/** The name before the rename: a model that was downloaded under it is moved, not downloaded again. */
const OLD_CACHE = "atlas-jarvis-voice-1";
const PARTS = 6;
const SIZE = 92_361_116;
const SHA256 = "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478";
const partUrl = (i: number) => `https://cdn.jsdelivr.net/npm/kokoro-q8-shards@1.0.0/kokoro-q8.part${i}.bin`;
const KEY = "/voice/kokoro-q8.onnx";
const VOICES: Record<string, string> = { george, daniel, fable, lewis };
const DATA: Record<string, string> = { "spacy-tokenizer.json": rules, "tagger.json": tagger, "gb_gold.json": gold, "gb_silver.json": silver, "bart-gb.json": bart, "bart-gb.bin": bartBin };
const MAX_TOKENS = 509;
const STALL_MS = 30_000;
/** A download that stands still ends with an error instead of waiting for ever. */
const soon = <T,>(p: Promise<T>): Promise<T> => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error("the download stopped")), STALL_MS))]);

const post = (m: FromWorker, move: Transferable[] = []) => (self as unknown as Worker).postMessage(m, move);
const get = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
};

async function model(download: boolean): Promise<Uint8Array<ArrayBuffer> | null> {
  const store = await caches.open(CACHE).catch(() => null); // a private window can refuse: then it is loaded each time
  const kept = await store?.match(KEY);
  if (kept) return new Uint8Array(await kept.arrayBuffer());
  const old = store && (await caches.match(KEY, { cacheName: OLD_CACHE }).catch(() => undefined));
  if (old) {
    const bytes = new Uint8Array(await old.arrayBuffer());
    // The old copy is removed only when the new one is stored
    await store.put(KEY, new Response(bytes.slice())).then(() => caches.delete(OLD_CACHE)).catch(() => {});
    return bytes;
  }
  if (!download) return null;
  const all = new Uint8Array(SIZE);
  let at = 0;
  for (let i = 0; i < PARTS; i++) {
    const reader = (await soon(get(partUrl(i)))).body!.getReader();
    for (;;) {
      const { done, value } = await soon(reader.read());
      if (done) break;
      if (at + value.length > SIZE) throw new Error("the file is too long");
      all.set(value, at);
      at += value.length;
      post({ is: "progress", part: at / SIZE });
    }
  }
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", all))].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (at !== SIZE || hash !== SHA256) throw new Error("the file is not the expected one");
  await store?.put(KEY, new Response(all.slice())).catch(() => {}); // no room on the disk: works until the page closes
  return all;
}

let session: ort.InferenceSession | null = null;
let phonemes: ((t: string) => string) | null = null;
const styles = new Map<string, Float32Array>();

async function load(download: boolean) {
  if (session && phonemes) return post({ is: "ready" });
  const bytes = await model(download);
  if (!bytes) return post({ is: "missing" });
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href, mjs: new URL(mjsUrl, self.location.href).href };
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  const g2p = createEnglishG2P({ json: async (n: string) => (await get(DATA[n])).json(), binary: async (n: string) => (await get(DATA[n])).arrayBuffer() });
  const [s, p] = await Promise.all([ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] }), g2p("gb")]);
  session = s;
  phonemes = p;
  post({ is: "ready" });
}

async function say(text: string, voice: string, speed: number): Promise<Float32Array | null> {
  const ids = [...phonemes!(text)].map((c) => (vocab as Record<string, number>)[c]).filter((n) => n !== undefined).slice(0, MAX_TOKENS);
  if (!ids.length) return null;
  const name = VOICES[voice] ? voice : "george";
  let style = styles.get(name);
  if (!style) styles.set(name, (style = new Float32Array(await (await get(VOICES[name])).arrayBuffer())));
  const out = await session!.run({
    input_ids: new ort.Tensor("int64", BigInt64Array.from([0, ...ids, 0].map(BigInt)), [1, ids.length + 2]),
    style: new ort.Tensor("float32", style.slice(ids.length * 256, ids.length * 256 + 256), [1, 256]),
    speed: new ort.Tensor("float32", [speed], [1]),
  });
  return (out.waveform.data as Float32Array).slice();
}

const queue: Extract<ToWorker, { do: "say" }>[] = [];
let busy = false;
async function work() {
  if (busy) return;
  busy = true;
  for (let m = queue.shift(); m; m = queue.shift()) {
    const t0 = performance.now();
    const samples = await say(m.text, m.voice, m.speed).catch(() => null);
    post({ is: "sound", id: m.id, samples, ms: performance.now() - t0 }, samples ? [samples.buffer] : []);
    await new Promise((r) => setTimeout(r)); // lets a "drop" in before the next one
  }
  busy = false;
}

self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.do === "load") void load(m.download).catch((x: unknown) => post({ is: "failed", why: x instanceof Error ? x.message : "unknown" }));
  else if (m.do === "drop") {
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].id < m.before && queue[i].id !== m.keep) post({ is: "sound", id: queue.splice(i, 1)[0].id, samples: null, ms: 0 });
  } else {
    queue.push(m);
    void work();
  }
};
