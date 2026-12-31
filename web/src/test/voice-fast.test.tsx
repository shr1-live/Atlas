import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { Api, AskResponse, SecurityReport } from "../api";
import { patience } from "../components/TalkMode";
import { closeTalk } from "../lib/talkState";
import { forgetUnderstood, serverCan, understand } from "../lib/understand";
import { mayDownload, speechParts } from "../voice/atlasVoice";
import { DEFAULT_PREFS, readPrefs, writePrefs } from "../voice/prefs";
import { deepVoice, type VoiceLike } from "../voice/voices";
import { renderApp } from "./utils";

const v = (name: string, lang = "en-US"): VoiceLike => ({ name, lang, localService: true, voiceURI: name });

describe("Which voice speaks", () => {
  afterEach(() => localStorage.clear());
  it("the Atlas voice is the start value, also for people who never chose one", () => {
    expect(readPrefs().engine).toBe("atlas");
    localStorage.setItem("atlas-voice", JSON.stringify({ engine: "browser", rate: 1.2, voiceURI: "Google US English", v: 2 }));
    expect(readPrefs()).toMatchObject({ engine: "atlas", rate: 1.2, voiceURI: null }); // the high voice is gone too
    writePrefs({ ...DEFAULT_PREFS, engine: "browser" }); // chosen now, by cancelling the download
    expect(readPrefs().engine).toBe("browser");
  });
  it("until it is there: a British man, then any man, else the best voice spoken low; other languages as before", () => {
    const high = v("Google US English");
    expect(deepVoice([high, v("Google UK English Female", "en-GB"), v("Google UK English Male", "en-GB")], "en-IN")).toMatchObject({ voice: { name: "Google UK English Male" }, pitch: 1 });
    expect(deepVoice([high, v("Microsoft Ravi", "en-IN")], "en-IN")).toMatchObject({ voice: { name: "Microsoft Ravi" }, pitch: 1 });
    expect(deepVoice([high], "en-US")).toEqual({ voice: high, pitch: 0.7 });
    expect(deepVoice([high, v("Swara", "hi-IN")], "hi-IN")).toMatchObject({ voice: { name: "Swara" }, pitch: 1 });
    expect(deepVoice([], "en-US").voice).toBeNull();
  });
  it("is not downloaded over mobile data or with save data on", () => {
    const set = (connection: unknown) => Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
    expect(mayDownload()).toBe(true);
    set({ saveData: true });
    expect(mayDownload()).toBe(false);
    set({ type: "cellular" });
    expect(mayDownload()).toBe(false);
    set(undefined);
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)");
    expect(mayDownload()).toBe(false); // an iPhone does not say what network it is on
    ua.mockRestore();
  });
  it("begins with a short part", () => {
    expect(speechParts("Book flights at least 14 days before you travel, and keep every receipt for 90 days.")[0]).toBe("Book flights at least 14 days before you travel,");
    expect(speechParts("Good afternoon, sir.")).toEqual(["Good afternoon, sir."]);
  });
});

it("a plain question waits 4 seconds for the decision of the AI, an order longer", async () => {
  vi.useFakeTimers();
  try {
    const api = { ai: { understand: (_t: string, _p: string[], _a: string[], o: { signal: AbortSignal }) => new Promise((_, no) => o.signal.addEventListener("abort", () => no(new Error("late")))) } } as unknown as Api;
    for (const [said, ms] of [["how many leave days do I get", 4_000], ["make the thing with the numbers nicer", 15_000]] as const) {
      forgetUnderstood();
      let done = false;
      void understand(api, said).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(ms - 100);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(done).toBe(true);
    }
    // The short limit of a question does not switch the AI off for the order after it
    forgetUnderstood();
    void understand(api, "how many leave days do I get");
    await vi.advanceTimersByTimeAsync(4_100);
    expect(serverCan(api)).toBe(true);
  } finally {
    forgetUnderstood();
    vi.useRealTimers();
  }
});

describe("Talk listens soon", () => {
  type Rec = { onresult: ((e: unknown) => void) | null; onend: (() => void) | null };
  let recs: Rec[] = [];
  let said: string[] = [];
  const w = window as unknown as Record<string, unknown>;
  const old = { ...patience };
  const RESP: AskResponse = { request_id: "s1", answer: "You get 25 days [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Leave policy", excerpt: "25 days", similarity: 0.8 }] };
  const ALERTS: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, events: [], blocks: [], alerts: [{ id: "f1", rule: "token_guessing", level: "high", text: "Refused sign-ins from 203.0.113.9.", count: 9, last_at: new Date().toISOString(), ip: "203.0.113.9", user_id: null }] };
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    recs = [];
    said = [];
    w.SpeechRecognition = class {
      onresult = null;
      onend = null;
      start() {}
      stop() {}
      abort() {}
      constructor() {
        recs.push(this as unknown as Rec);
      }
    };
    w.SpeechSynthesisUtterance = class {
      onend: (() => void) | null = null;
      constructor(public text: string) {}
    };
    Object.defineProperty(window, "speechSynthesis", { configurable: true, writable: true, value: { speak: (u: { text: string; onend: (() => void) | null }) => (said.push(u.text), setTimeout(() => u.onend?.(), 5)), cancel: () => {}, getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} } });
  });
  afterEach(() => {
    act(() => closeTalk());
    Object.assign(patience, old);
    delete w.SpeechRecognition;
    delete w.SpeechSynthesisUtterance;
    delete w.speechSynthesis;
  });
  const open = async (ai: Record<string, unknown>) => {
    const zero = { count: 0, titles: [] };
    renderApp({ email: "admin@example.com", api: (base) => ({ ...base, local: undefined, ai: { ...base.ai, understand: undefined, command: async () => ({ command: null, text: null }), security: async () => ALERTS, briefing: async () => ({ days: 7, documents: 0, new_documents: zero, overdue: zero, flagged: zero }), ...ai } }) as unknown as Api });
    await userEvent.click((await screen.findAllByRole("button", { name: /talk/i }))[0]);
    const box = await screen.findByRole("region", { name: "Talk with Atlas" });
    await waitFor(() => expect(within(box).getByRole("status")).toHaveTextContent("Listening"), { timeout: 5000 });
  };
  const hear = async (text: string) => {
    const r = recs[recs.length - 1];
    await act(async () => {
      r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      r.onend?.();
    });
  };

  it("an alert is named in the greeting and told in full later: it does not close the microphone at once", async () => {
    Object.assign(patience, { hold: 900 });
    await open({ ask: async () => RESP });
    expect(said.join(" ")).toMatch(/security alert/i);
    expect(said.join(" ")).not.toMatch(/203\.0\.113\.9/);
    const mics = recs.length;
    await act(() => new Promise((r) => setTimeout(r, 400)));
    expect(recs.length).toBe(mics); // the same microphone is still open
    await waitFor(() => expect(said.join(" ")).toMatch(/203\.0\.113\.9/), { timeout: 4000 }); // nobody spoke: now it is told
  });
  it("an alert is still told when the microphone is blocked", async () => {
    await open({ ask: async () => RESP });
    const r = recs[recs.length - 1] as Rec & { onerror: (e: unknown) => void };
    await act(async () => {
      r.onerror({ error: "not-allowed" });
      r.onend?.();
    });
    await waitFor(() => expect(said.join(" ")).toMatch(/203\.0\.113\.9/), { timeout: 2000 });
  });
  it("says One moment only once for a question", async () => {
    Object.assign(patience, { wait: 60, hold: 9_000 });
    const slow = (x: unknown) => () => new Promise((r) => setTimeout(() => r(x), 250));
    await open({ understand: slow({ do: "ask" }), ask: slow(RESP) });
    said = [];
    await hear("how many leave days do I get");
    await waitFor(() => expect(said.join(" ")).toMatch(/25 days/), { timeout: 5000 });
    expect(said.filter((t) => /One moment/.test(t))).toHaveLength(1);
  });
});
