import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPrefs, useVoice } from "../voice/useVoice";
import { bestVoice, deepVoice, chunkForSpeech, isNatural, rankVoices, voiceScore, type VoiceLike } from "../voice/voices";

const v = (name: string, lang = "en-US", localService = true): VoiceLike => ({ name, lang, localService, voiceURI: name });

const VOICES = [
  v("Microsoft David Desktop - English (United States)"),
  v("Microsoft Aria Online (Natural) - English (United States)", "en-US", false),
  v("Google US English", "en-US", false),
  v("eSpeak English"),
  v("Fred"),
  v("Samantha (Enhanced)"),
  v("Microsoft Swara Online (Natural) - Hindi (India)", "hi-IN", false),
  v("Google UK English Female", "en-GB", false),
];

describe("natural voice ranking", () => {
  it("puts neural voices first and robotic ones last", () => {
    const ranked = rankVoices(VOICES, "en-US").map((x) => x.name);
    expect(ranked[0]).toMatch(/Aria Online \(Natural\)/);
    expect(ranked.indexOf("Google US English")).toBeLessThan(ranked.indexOf("Microsoft David Desktop - English (United States)"));
    expect(ranked.slice(-3)).toContain("eSpeak English");
    expect(voiceScore(v("Fred"), "en-US")).toBeLessThan(0);
  });

  it("matches the language, falls back to the same language family, honours a saved choice", () => {
    expect(bestVoice(VOICES, "hi-IN")?.name).toMatch(/Swara/);
    expect(bestVoice(VOICES, "en-IN")?.name).toMatch(/Aria/);
    expect(bestVoice(VOICES, "en-US", "Google US English")?.name).toBe("Google US English");
    expect(bestVoice([v("Thomas", "fr-FR")], "ja-JP")).toBeNull();
  });

  it("labels natural voices", () => {
    expect(isNatural(v("Microsoft Jenny Online (Natural)"))).toBe(true);
    expect(isNatural(v("Microsoft Zira Desktop"))).toBe(false);
  });

  it("splits long text into sentence chunks", () => {
    const text = "One sentence here. " + "Another one that is longer. ".repeat(20);
    const parts = chunkForSpeech(text, 120);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 120)).toBe(true);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(text.trim().replace(/\s+/g, " "));
  });
});

class FakeRecognition {
  static last: FakeRecognition | null = null;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  started = false;
  constructor() {
    FakeRecognition.last = this;
  }
  start() {
    this.started = true;
  }
  stop() {
    this.onend?.();
  }
  abort() {}
}

describe("useVoice", () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;
    localStorage.clear();
  });

  it("turns speech into text through the browser recogniser", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const onFinal = vi.fn();
    const { result } = renderHook(() => useVoice({ onFinal, lang: "en-US" }));
    expect(result.current.canListen).toBe(true);
    act(() => result.current.listen());
    expect(result.current.listening).toBe(true);
    const rec = FakeRecognition.last!;
    const res = (t: string, isFinal: boolean) => Object.assign([{ transcript: t }], { isFinal });
    act(() => rec.onresult?.({ resultIndex: 0, results: [res("fix the ", false)] }));
    expect(result.current.interim).toBe("fix the");
    act(() => rec.onresult?.({ resultIndex: 0, results: [res("fix the tests", true)] }));
    act(() => rec.stop());
    expect(onFinal).toHaveBeenCalledWith("fix the tests");
    expect(result.current.listening).toBe(false);
  });

  it("explains a blocked microphone", () => {
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = FakeRecognition;
    const { result } = renderHook(() => useVoice({ onFinal: () => undefined }));
    act(() => result.current.listen());
    act(() => FakeRecognition.last!.onerror?.({ error: "not-allowed" }));
    expect(result.current.error).toMatch(/cannot use the microphone/);
  });

  it("without recognition support says so instead of failing", () => {
    const { result } = renderHook(() => useVoice({ onFinal: () => undefined }));
    expect(result.current.canListen).toBe(false);
    act(() => result.current.listen());
    expect(result.current.error).toMatch(/no speech recognition/);
  });

  it("keeps voice settings in this browser and ignores bad values", () => {
    const { result } = renderHook(() => useVoice({ onFinal: () => undefined }));
    act(() => result.current.setPrefs({ rate: 1.2, autoSpeak: true }));
    expect(readPrefs()).toMatchObject({ rate: 1.2, autoSpeak: true, engine: "atlas" });
    localStorage.setItem("atlas-voice", JSON.stringify({ rate: 99, engine: "evil" }));
    expect(readPrefs()).toMatchObject({ rate: 1, engine: "atlas" });
    localStorage.setItem("atlas-voice", "{broken");
    expect(readPrefs().rate).toBe(1);
  });

  it("uses the server neural voice when chosen and available", async () => {
    const tts = vi.fn(async () => new Blob(["mp3"], { type: "audio/mpeg" }));
    const play = vi.fn(function (this: HTMLAudioElement) {
      setTimeout(() => this.onended?.(new Event("ended")), 0);
      return Promise.resolve();
    });
    vi.spyOn(window.HTMLMediaElement.prototype, "play").mockImplementation(play);
    const createURL = vi.fn(() => "blob:x");
    (URL as unknown as Record<string, unknown>).createObjectURL = createURL;
    (URL as unknown as Record<string, unknown>).revokeObjectURL = vi.fn();
    localStorage.setItem("atlas-voice", JSON.stringify({ engine: "server" }));
    const { result } = renderHook(() => useVoice({ onFinal: () => undefined, serverTts: tts, serverAvailable: true }));
    await act(async () => {
      await result.current.speak("Hello there");
    });
    expect(tts).toHaveBeenCalledWith("Hello there");
    expect(play).toHaveBeenCalled();
  });
});

describe("Read aloud uses a natural voice", () => {
  it("picks the natural voice and splits long answers", async () => {
    const { speak, stopSpeaking } = await import("../lib/speech");
    const spoken: { text: string; voice?: VoiceLike; rate: number }[] = [];
    class U {
      voice?: VoiceLike;
      rate = 1;
      lang = "";
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public text: string) {}
    }
    const synth = { speak: vi.fn((u: U) => spoken.push(u)), cancel: vi.fn(), getVoices: () => VOICES };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, writable: true, value: synth });
    (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance = U;
    localStorage.setItem("atlas-voice", JSON.stringify({ rate: 1.1 }));
    speak("a1", "First sentence. " + "More words here to make it long. ".repeat(12));
    expect(spoken.length).toBeGreaterThan(1);
    expect(new Set(spoken.map((u) => u.voice?.name)).size).toBe(1); // one voice for all of it
    expect(spoken[0].voice).toBe(deepVoice(VOICES, navigator.language).voice);
    expect(spoken[0].rate).toBe(1.1);
    stopSpeaking();
    delete (window as unknown as Record<string, unknown>).speechSynthesis;
    delete (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance;
  });
});
