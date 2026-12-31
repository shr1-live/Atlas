import { vi } from "vitest";
import { SpeechGate } from "../voice/ear";
import { atlasVoiceStatus, cancelAtlasVoice, limits, loadAtlasVoice, resetAtlasVoice, sayable, speakAtlasVoice, speechParts, stopAtlasVoice } from "../voice/atlasVoice";
import type { FromWorker, ToWorker } from "../voice/kokoro/worker";

/** Stand-ins for the sound card and the voice thread: the real ones run in the browser check (docs/evidence). */
let sources: { onended: (() => void) | null; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
let sent: ToWorker[] = [];
let port: { onmessage: ((e: MessageEvent<FromWorker>) => void) | null; onerror: ((e: ErrorEvent) => void) | null };
const reply = (m: FromWorker) => port.onmessage?.({ data: m } as MessageEvent<FromWorker>);
const node = () => ({ connect: () => {}, type: "", frequency: { value: 0 }, Q: { value: 0 }, gain: { value: 0 }, delayTime: { value: 0 }, fftSize: 0 });
const says = () => sent.filter((m) => m.do === "say");
const sound = (i: number, samples: Float32Array | null = new Float32Array(2400)) => reply({ is: "sound", id: (says()[i] as { id: number }).id, samples, ms: 10 });
const O = { voice: "george", speed: 1, robot: true };
const tick = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  sources = [];
  sent = [];
  vi.stubGlobal("Worker", class {});
  vi.stubGlobal("caches", {});
  vi.stubGlobal("AudioContext", class {
    state = "running";
    currentTime = 0;
    destination = {};
    createAnalyser = node;
    createBiquadFilter = node;
    createDelay = node;
    createGain = node;
    createBuffer = (_: number, n: number) => ({ duration: n / 24000, copyToChannel: () => {} });
    createBufferSource = () => {
      const s = { connect: () => {}, buffer: null, onended: null, start: vi.fn(), stop: vi.fn() };
      sources.push(s);
      return s;
    };
  });
  resetAtlasVoice(() => (port = { onmessage: null, onerror: null, postMessage: (m: ToWorker) => sent.push(m), terminate: () => {} } as never) as never);
});
afterEach(() => vi.unstubAllGlobals());
const ready = async () => {
  const p = loadAtlasVoice(false);
  reply({ is: "ready" });
  expect(await p).toBe(true);
};

it("cuts a long first sentence at a comma, and keeps numbers whole", () => {
  expect(speechParts("You get 25.5 days. Ask first.")).toEqual(["You get 25.5 days.", "Ask first."]);
  const parts = speechParts("If you travel for work inside the country, the company pays for the hotel up to the limit in the travel policy.");
  expect(parts[0]).toBe("If you travel for work inside the country,");
  expect(speechParts("")).toEqual([]);
});
it("a download that is asked for while it still looks on the computer is not forgotten", async () => {
  void loadAtlasVoice(false);
  const p = loadAtlasVoice(true);
  reply({ is: "missing" });
  expect(sent[sent.length - 1]).toEqual({ do: "load", download: true });
  reply({ is: "ready" });
  expect(await p).toBe(true);
});
it("downloads only when asked", async () => {
  const p = loadAtlasVoice(false);
  expect(sent).toEqual([{ do: "load", download: false }]);
  reply({ is: "missing" });
  expect(await p).toBe(false);
  expect(atlasVoiceStatus().state).toBe("missing");
  const q = loadAtlasVoice(true);
  expect(sent[1]).toEqual({ do: "load", download: true });
  reply({ is: "progress", part: 0.5 });
  expect(atlasVoiceStatus()).toMatchObject({ state: "loading", progress: 0.5 });
  reply({ is: "failed", why: "the file is not the expected one" });
  expect(await q).toBe(false);
  expect(atlasVoiceStatus().why).toMatch(/not the expected/);
});
it("speaks the parts in order and ends after the last one", async () => {
  await ready();
  let ended = false;
  const p = speakAtlasVoice("One. Two.", O).then((left) => ((ended = true), left));
  sound(1); // the second is ready first: it still waits for its turn
  await tick();
  expect(sources).toHaveLength(0);
  sound(0);
  await tick();
  expect(sources).toHaveLength(2);
  sources[0].onended?.();
  await tick();
  expect(ended).toBe(false);
  sources[1].onended?.();
  expect(await p).toBe("");
});
it("stops at once and gives back what was not said", async () => {
  await ready();
  const p = speakAtlasVoice("One. Two. Three.", O);
  [0, 1].forEach((i) => sound(i));
  await tick();
  sources[0].onended?.();
  expect(stopAtlasVoice()).toBe("Two. Three.");
  expect(await p).toBe("");
  expect(sources[1].stop).toHaveBeenCalled();
  expect(sent.at(-1)?.do).toBe("drop");
  expect(stopAtlasVoice()).toBe("");
});
it("lets another voice speak when it cannot", async () => {
  expect(await speakAtlasVoice("One.", O)).toBe("One."); // not loaded
  await ready();
  const p = speakAtlasVoice("One.", O);
  sound(0, null);
  expect(await p).toBe("One.");
  const q = speakAtlasVoice("Two.", O);
  port.onerror?.({} as ErrorEvent); // the thread died in the middle
  expect(await q).toBe("Two.");
  expect(atlasVoiceStatus().state).toBe("failed");
});
it("never leaves a sentence out: the rest goes to the other voice", async () => {
  await ready();
  const p = speakAtlasVoice("You can claim it. Not for taxis. Ask first.", O);
  sound(0);
  sound(1, null);
  await tick();
  sources[0].onended?.();
  expect(await p).toBe("Not for taxis. Ask first.");
});
it("says the rest again right after it was stopped, before the worker is free", async () => {
  await ready();
  const p = speakAtlasVoice("One. Two. Three.", O);
  const rest = stopAtlasVoice();
  await p;
  const q = speakAtlasVoice(rest, O);
  await tick();
  expect(says().map((m) => (m as { text: string }).text)).toEqual(["One.", "Two.", "Three.", "Two.", "Three."]); // "One." is still being made: not twice
  expect(sent.find((m) => m.do === "drop")).toMatchObject({ keep: (says()[0] as { id: number }).id });
  [0, 3, 4].forEach((i) => sound(i));
  await tick();
  expect(sources).toHaveLength(3);
  sources[2].onended?.();
  expect(await q).toBe("");
});
it("gives up on a voice that does not answer, and on a download the person cancels", async () => {
  await ready();
  limits.first = 20;
  expect(await speakAtlasVoice("One.", O)).toBe("One.");
  expect(atlasVoiceStatus().state).toBe("ready"); // one late start can be a busy moment
  expect(await speakAtlasVoice("Two.", O)).toBe("Two.");
  limits.first = 10_000;
  expect(atlasVoiceStatus().state).toBe("failed");
  const p = loadAtlasVoice(true);
  cancelAtlasVoice();
  expect(await p).toBe(false);
  expect(atlasVoiceStatus().state).toBe("missing");
});
it("says rupees, and leaves Hindi to the browser voice", async () => {
  expect(sayable("Up to ₹2,500 per day, Rs. 1 a page, INR 3 lakh.")).toBe("Up to 2,500 rupees per day, 1 rupee a page, 3 lakh rupees.");
  await ready();
  expect(await speakAtlasVoice("आपके पास पच्चीस दिन हैं।", O)).toBe("आपके पास पच्चीस दिन हैं।");
  expect(says()).toHaveLength(0);
});
it("does not make the same sentence twice", async () => {
  await ready();
  for (let i = 0; i < 2; i++) {
    const p = speakAtlasVoice("One moment.", O);
    if (i === 0) sound(0);
    await tick();
    sources.at(-1)?.onended?.();
    await p;
  }
  expect(says()).toHaveLength(1);
});

describe("hearing somebody talk over Atlas", () => {
  const run = (levels: (t: number) => number, ms = 6000) => {
    const g = new SpeechGate();
    g.begin(0);
    for (let t = 0; t < ms; t += 30) if (g.push(levels(t), t, 30)) return t;
    return null;
  };
  it("hears a person within half a second", () => {
    const at = run((t) => (t > 2000 ? 0.12 : 0.02))!;
    expect(at).toBeGreaterThan(2000);
    expect(at).toBeLessThan(2500);
  });
  it("is not fooled by its own echo, a click or a quiet room", () => {
    expect(run((t) => 0.05 + 0.03 * Math.sin(t / 90))).toBeNull();
    expect(run((t) => (t > 3000 && t < 3120 ? 0.5 : 0.003))).toBeNull();
    expect(run(() => 0.001)).toBeNull();
  });
});
