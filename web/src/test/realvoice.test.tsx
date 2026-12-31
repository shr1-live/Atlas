import { act, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api/errors";
import type { Api, LocalAgentApi } from "../api";
import { closeTalk } from "../lib/talkState";
import { realParts, speakReal } from "../voice/eleven";
import { resetAtlasVoice, stopAtlasVoice } from "../voice/atlasVoice";
import { readPrefs, writePrefs, DEFAULT_PREFS } from "../voice/prefs";
import { useVoice } from "../voice/useVoice";
import { renderApp } from "./utils";

let sources: { onended: (() => void) | null; start: () => void; stop: () => void }[] = [];
let said: { text: string; onend: (() => void) | null }[] = [];
const node = () => ({ connect: () => {}, type: "", frequency: { value: 0, setValueAtTime() {} }, Q: { value: 0 }, gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, delayTime: { value: 0 }, fftSize: 0, start() {}, stop() {}, getFloatTimeDomainData() {} });
const w = window as unknown as Record<string, unknown>;
const tick = () => new Promise((r) => setTimeout(r, 10));
beforeEach(() => {
  sources = [];
  said = [];
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal("AudioContext", class {
    state = "running";
    currentTime = 0;
    destination = {};
    createAnalyser = node;
    createBiquadFilter = node;
    createDelay = node;
    createGain = node;
    createOscillator = node;
    decodeAudioData = async () => ({ duration: 0.1 });
    createBufferSource = () => {
      const s = { connect: () => {}, buffer: null, onended: null as (() => void) | null, start: () => void setTimeout(() => act(() => s.onended?.()), 1), stop: vi.fn() };
      sources.push(s);
      return s;
    };
  });
  w.SpeechSynthesisUtterance = class {
    onend = null;
    constructor(public text: string) {}
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, writable: true, value: { speak: (u: (typeof said)[number]) => (said.push(u), setTimeout(() => act(() => u.onend?.()), 0)), cancel: () => {}, getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} } });
  resetAtlasVoice();
});
afterEach(() => {
  act(() => closeTalk());
  delete w.SpeechRecognition;
  delete w.SpeechSynthesisUtterance;
  delete w.speechSynthesis;
  vi.unstubAllGlobals();
});
const mp3 = () => new ArrayBuffer(8);

it("says a long answer in few pieces, and loses no word", () => {
  const text = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i} of the answer.`).join(" ");
  const parts = realParts(text);
  expect(parts.join(" ")).toBe(text);
  expect(parts.length).toBeLessThan(5);
});
it("speaks all parts, and gives back what it could not say", async () => {
  const get = vi.fn(async () => mp3());
  expect(await speakReal("First part. Second part.", { get, voice: "abcdefgh", speed: 1 })).toBe("");
  expect(sources).toHaveLength(2);
  const failed = vi.fn();
  const broken = vi.fn(async (t: string) => (t.startsWith("Second") ? Promise.reject(new ApiError({ status: 402, code: "used_up", message: "Used up." })) : mp3()));
  expect(await speakReal("First part. Second part.", { get: broken, voice: "abcdefgh", speed: 1, failed })).toBe("Second part.");
  expect(failed).toHaveBeenCalledTimes(1);
});
it("asks for nothing more after a stop: no credits for words nobody hears", async () => {
  const asked: string[] = [];
  const get = (t: string, _v: string, _s: number, signal: AbortSignal) => (asked.push(t), new Promise<ArrayBuffer>((_, no) => signal.addEventListener("abort", () => no(new Error("aborted")))));
  const failed = vi.fn();
  const p = speakReal("One. Two. Three.", { get, voice: "abcdefgh", speed: 1, failed });
  await tick();
  expect(stopAtlasVoice()).toBe("One. Two. Three.");
  expect(await p).toBe("");
  await tick();
  expect(asked).toEqual(["One."]);
  expect(failed).not.toHaveBeenCalled();
});
it("buys only one piece ahead", async () => {
  const asked: string[] = [];
  const long = Array.from({ length: 30 }, (_, i) => `This is sentence number ${i} of the long answer.`).join(" ");
  // The first sound plays "for ever" here: only the next piece may be asked for
  const Real = AudioContext as unknown as new () => { decodeAudioData: unknown };
  vi.stubGlobal("AudioContext", class extends Real {
    decodeAudioData = async () => ({ duration: 60 });
    createBufferSource = () => ({ connect: () => {}, buffer: null, onended: null, start: () => {}, stop: () => {} });
  });
  resetAtlasVoice();
  const p = speakReal(long, { get: async (t) => (asked.push(t), mp3()), voice: "abcdefgh", speed: 1 });
  await new Promise((r) => setTimeout(r, 200));
  expect(asked).toHaveLength(2);
  stopAtlasVoice();
  await p;
});
it("does not wait for a broken voice before every sentence", async () => {
  writePrefs({ ...DEFAULT_PREFS, engine: "real", realVoice: "abcdefgh" });
  const real = vi.fn(async () => Promise.reject(new ApiError({ status: 402, code: "used_up", message: "Used up." })));
  const { result } = renderHook(() => useVoice({ onFinal: () => {}, real }));
  await act(() => result.current.speak("One."));
  await act(() => result.current.speak("Two."));
  expect(said.map((s) => s.text)).toEqual(["One.", "Two."]);
  expect(real).toHaveBeenCalledTimes(1);
});
it("the browser voice says the rest when the real voice fails, and not after a stop", async () => {
  writePrefs({ ...DEFAULT_PREFS, engine: "real", realVoice: "abcdefgh" });
  const note = vi.fn();
  const { result } = renderHook(() => useVoice({ onFinal: () => {}, real: async () => Promise.reject(new Error("x")), onRealFailed: note }));
  await act(() => result.current.speak("Hello there."));
  expect(said.map((s) => s.text)).toEqual(["Hello there."]);
  expect(note).toHaveBeenCalled();
  const slow = renderHook(() => useVoice({ onFinal: () => {}, real: () => new Promise(() => {}) }));
  said = [];
  await act(async () => {
    const p = slow.result.current.speak("Long answer.");
    await tick();
    slow.result.current.stopSpeaking();
    await p;
  });
  expect(said).toEqual([]);
  expect(slow.result.current.speaking).toBe(false);
});
it("the computer sound is off now, also for people who had the old default", () => {
  localStorage.setItem("atlas-voice", JSON.stringify({ engine: "atlas", robot: true }));
  expect(readPrefs()).toMatchObject({ engine: "atlas", robot: false });
  writePrefs({ ...readPrefs(), robot: true });
  expect(readPrefs().robot).toBe(true);
  localStorage.setItem("atlas-voice", JSON.stringify({ engine: "real" })); // no voice chosen
  expect(readPrefs().engine).toBe("browser");
});
it("keeps the voice a person saved under the earlier names", () => {
  localStorage.setItem("atlas-voice", JSON.stringify({ engine: "jarvis", jarvisVoice: "fable" })); // as saved before the rename
  expect(readPrefs()).toMatchObject({ engine: "atlas", atlasVoice: "fable" });
  writePrefs(readPrefs());
  expect(JSON.parse(localStorage.getItem("atlas-voice")!)).toMatchObject({ engine: "atlas", atlasVoice: "fable" });
  expect(localStorage.getItem("atlas-voice")).not.toContain("jarvis");
});

async function open(over: Partial<LocalAgentApi>) {
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(32));
  const api = (b: Api): Api => ({ ...b, local: { ...b.local!, ...over } });
  renderApp({ email: "admin@example.com", api });
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
}
it("with Wispr Flow: words that arrive at once are sent by themselves and answered aloud; typed letters are not", async () => {
  writePrefs({ ...DEFAULT_PREFS, dictation: true });
  await open({});
  const box = await screen.findByLabelText("Type to Atlas");
  await waitFor(() => expect(said.map((s) => s.text).join(" ")).toMatch(/Good /));
  await waitFor(() => expect(box).toHaveFocus());
  const n = said.length;
  await userEvent.type(box, "hel");
  await new Promise((r) => setTimeout(r, 1500));
  expect(box).toHaveValue("hel");
  await userEvent.clear(box);
  await userEvent.paste("what time is it");
  await waitFor(() => expect(said.length).toBeGreaterThan(n), { timeout: 5000 });
  expect(box).toHaveValue("");
}, 15000);
it("with Wispr Flow: document answers are spoken, Interrupt opens no microphone, long text is not cut", async () => {
  writePrefs({ ...DEFAULT_PREFS, dictation: true });
  const start = vi.fn();
  w.SpeechRecognition = class { start = start; abort() {} stop() {} };
  await open({});
  const box = await screen.findByLabelText("Type to Atlas");
  await waitFor(() => expect(said.map((s) => s.text).join(" ")).toMatch(/Good /));
  await waitFor(() => expect(box).toHaveFocus());
  await userEvent.paste("x".repeat(600));
  expect(await screen.findByText(/That is 600 letters/)).toBeInTheDocument();
  await new Promise((r) => setTimeout(r, 1500));
  expect(box).toHaveValue("x".repeat(600));
  await userEvent.clear(box);
  // speech never ends by itself from here, so that it can be interrupted
  (window.speechSynthesis as unknown as { speak: unknown }).speak = (u: (typeof said)[number]) => said.push(u);
  const n = said.length;
  await userEvent.paste("How many days of annual leave do I get?");
  await waitFor(() => expect(said.length).toBeGreaterThan(n), { timeout: 8000 });
  await waitFor(() => expect(said.slice(n).map((s) => s.text).join(" ")).toMatch(/I will not guess|leave|days/i), { timeout: 8000 });
  expect(said.slice(n).map((s) => s.text).join(" ")).not.toMatch(/on the page/);
  await userEvent.click(screen.getByRole("button", { name: "Interrupt" }));
  expect(start).not.toHaveBeenCalled();
  expect(box).toHaveFocus();
}, 30000);
it("shows how to connect, never asks for the key, and lets you choose a voice", async () => {
  const voice = vi.fn(async () => ({ on: false, voices: [], left: null }) as Awaited<ReturnType<NonNullable<LocalAgentApi["voice"]>>>);
  w.SpeechRecognition = class { start() {} abort() {} stop() {} };
  await open({ voice, voiceSay: async () => mp3() });
  await userEvent.click(await screen.findByText("Voice and commands"));
  expect(await screen.findByRole("link", { name: "the page on this computer" })).toBeInTheDocument();
  voice.mockResolvedValue({ on: true, voices: [{ id: "abcdefgh", name: "Test Voice", about: "british, male" }], left: 9000 });
  await userEvent.click(screen.getByRole("button", { name: "Check again" }));
  await userEvent.click(await screen.findByRole("button", { name: "Use the real voice" }));
  expect(readPrefs()).toMatchObject({ engine: "real", realVoice: "abcdefgh" });
  expect(screen.getByRole("combobox", { name: "Real voice" })).toHaveValue("abcdefgh");
  expect(screen.getByText(/9,000 credits left/)).toBeInTheDocument();
});
