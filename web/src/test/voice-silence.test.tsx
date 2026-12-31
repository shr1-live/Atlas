import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type AskResponse, type SecurityReport } from "../api";
import { patience } from "../components/TalkMode";
import { stopBuild } from "../lib/builds";
import { clearLocalConfig, saveLocalConfig } from "../lib/localAgent";
import { addNews } from "../lib/news";
import { closeTalk } from "../lib/talkState";
import { useVoice } from "../voice/useVoice";
import { renderApp } from "./utils";

/** P9-1: a spoken question must never end with nothing said and nothing shown, and nothing may be called done without its result. */
const RESP: AskResponse = { request_id: "s1", answer: "You get 25 days [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Leave policy", excerpt: "25 days", similarity: 0.8 }] };
const CALM: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, alerts: [], events: [], blocks: [] };
const Q = "how many leave days do I get";

type Rec = { onresult: ((e: unknown) => void) | null; onend: (() => void) | null };
type Say = { text: string; onstart?: () => void; onend: (() => void) | null; onerror: (() => void) | null };
let recs: Rec[] = [];
let said: Say[] = [];
let broken = false;
const w = window as unknown as Record<string, unknown>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("atlas-voice", JSON.stringify({ callMe: "name" }));
  recs = [];
  said = [];
  broken = false;
  w.SpeechRecognition = class {
    onresult = null;
    onerror = null;
    onend = null;
    start() {}
    stop() {}
    abort() {}
    constructor() {
      recs.push(this as unknown as Rec);
    }
  };
  w.SpeechSynthesisUtterance = class {
    onend = null;
    onerror = null;
    constructor(public text: string) {}
  };
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    writable: true,
    value: { speak: (u: Say) => (said.push(u), broken && queueMicrotask(() => u.onerror?.())), cancel: () => said.forEach((u) => u.onend?.()), getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => closeTalk());
  clearLocalConfig();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete w.SpeechRecognition;
  delete w.SpeechSynthesisUtterance;
  delete w.speechSynthesis;
});

const words = () => said.map((s) => s.text).join(" ");
const send = (text: string, isFinal = true) => {
  const r = recs[recs.length - 1];
  r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
  r.onend?.();
};
const hear = (text: string, isFinal = true) => act(async () => send(text, isFinal));
const finish = () => act(async () => said[said.length - 1].onend?.());
const box = () => screen.getByRole("region", { name: "Talk with Atlas" });
async function open(ai: Partial<Api["ai"]> = {}, local: Partial<NonNullable<Api["local"]>> = {}) {
  renderApp({ email: "admin@example.com", api: (b) => ({ ...b, ai: { ...b.ai, security: async () => CALM, ask: async () => RESP, ...ai }, local: { ...b.local!, ...local } }) });
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
  await waitFor(() => expect(words()).toMatch(/^Good /));
  const greeting = said[said.length - 1];
  said = []; // before its end: what comes right after the greeting (an alert) must not be wiped
  await act(async () => greeting.onend?.());
}

describe("A spoken question is always answered", () => {
  it("also when the answer is there before the page has drawn the new chat", async () => {
    await open();
    // The bad order, forced: React draws in a later task, and a timer of 0 ms comes before that.
    const real = window.setTimeout;
    vi.spyOn(window, "setTimeout").mockImplementation(((f: () => void, ms?: number, ...a: unknown[]) => (ms === 0 ? (queueMicrotask(f), 0) : real(f, ms, ...a))) as typeof window.setTimeout);
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false; // else React waits for the end of act() and the order is not the one of a browser
    try {
      send(Q);
      await new Promise((r) => real(r, 100));
    } finally {
      env.IS_REACT_ACT_ENVIRONMENT = before;
    }
    expect(words()).toBe("You get 25 days. That is from Leave policy.");
  });

  it("does not read an answer aloud when the person opened a new chat meanwhile", async () => {
    let answer: (r: AskResponse) => void = () => {};
    await open({ ask: () => new Promise((r) => (answer = r)) });
    await hear(Q);
    await userEvent.click(screen.getAllByRole("button", { name: "New chat" })[0]);
    await act(async () => answer(RESP));
    await waitFor(() => expect(within(box()).getByRole("status")).toHaveTextContent("Paused"));
    expect(words()).not.toMatch(/25 days/);
  });

  it("also when news comes in while Atlas still looks for the computer", async () => {
    await open({}, { projects: () => new Promise(() => {}), computer: () => new Promise(() => {}) });
    act(() => saveLocalConfig("http://127.0.0.1:8787", "test"));
    const at = recs.length;
    await hear(Q);
    expect(recs.length).toBe(at); // the microphone stays off while it works
    act(() => addNews({ id: "n1", text: "the app Sales is ready.", alert: false }));
    await waitFor(() => expect(words()).toMatch(/25 days/), { timeout: 8000 });
    expect(words()).not.toMatch(/Sales/);
    await finish();
    await waitFor(() => expect(words()).toMatch(/Sales is ready/)); // told afterwards
  });

  it.each<[string, () => Promise<AskResponse>, RegExp]>([
    ["a refusal without text", async () => ({ ...RESP, answer: "", refused: true, reason: "no_evidence", sources: [] }), /I will not guess\. Nothing in the documents/],
    ["a refusal with a null text and a new reason", async () => ({ ...RESP, answer: null as unknown as string, refused: true, reason: "brand_new", sources: [] }), /I will not guess/],
    ["an empty answer", async () => ({ ...RESP, answer: " ", sources: [] }), /came back empty/],
    ["a network error", async () => Promise.reject(new ApiError({ status: 0, code: "network", message: "Network error" })), /That did not work\. The reason is on the screen/],
    ["an answer of a wrong shape", async () => ({ answer: "x", request_id: "bad" }) as unknown as AskResponse, /did not work|went wrong/],
  ])("%s", async (_, ask, expected) => {
    await open({ ask });
    await hear(Q);
    await waitFor(() => expect(words()).toMatch(expected));
  });

  it("a server that never answers", async () => {
    const old = { ...patience };
    Object.assign(patience, { wait: 900, again: 1700, giveUp: 2600 });
    try {
      await open({ ask: () => new Promise(() => {}) });
      await hear(Q);
      await waitFor(() => expect(words()).toBe("One moment."), { timeout: 4000 });
      await finish();
      await waitFor(() => expect(words()).toMatch(/still looking/), { timeout: 4000 });
      await finish();
      await waitFor(() => expect(words()).toMatch(/no answer for a long time/), { timeout: 4000 });
    } finally {
      Object.assign(patience, old);
    }
  });

  it("words that are too short, and a command that breaks", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let boom = false; // only after the page is up: the real client never throws while it loads
    await open({ briefing: () => { if (boom) throw new Error("boom"); return Promise.resolve({ days: 7, documents: 0, new_documents: { count: 0, titles: [] }, overdue: { count: 0, titles: [] }, flagged: { count: 0, titles: [] } }); } });
    boom = true;
    await hear("hm");
    await waitFor(() => expect(words()).toMatch(/I did not catch that/));
    await finish();
    await hear("what's new");
    await waitFor(() => expect(words()).toMatch(/I cannot say that this was done/));
  });

  it("words the browser was not sure of: asked as a question, never taken as a yes", async () => {
    await open();
    await hear(Q, false);
    await waitFor(() => expect(words()).toMatch(/25 days/));
    await finish();
    await hear("when I say good night, lock my computer");
    await finish();
    expect(within(box()).getByRole("group", { name: "Confirm" })).toBeInTheDocument();
    said = [];
    await hear("yes", false);
    await waitFor(() => expect(words()).toMatch(/did not hear that to the end, so I did nothing/));
    expect(JSON.stringify(localStorage)).not.toContain("good night");
  });

  it("shows the answer in the panel when the voice of the browser does not work", async () => {
    await open();
    broken = true;
    await hear(Q);
    expect(await within(box()).findByText("You get 25 days. That is from Leave policy.")).toBeInTheDocument();
    expect(within(box()).getByRole("alert")).toHaveTextContent("could not say this aloud");
    expect(within(box()).getByRole("status")).toHaveTextContent("Listening");
  });

  it("does not wait for ever for a voice that never begins or never reports its end", async () => {
    localStorage.setItem("atlas-voice", JSON.stringify({ engine: "browser", v: 3 }));
    vi.useFakeTimers();
    const { result } = renderHook(() => useVoice({ onFinal: () => {} }));
    let ok: boolean | null = null;
    act(() => void result.current.speak("Hello there.").then((x) => (ok = x)));
    await act(() => vi.advanceTimersByTimeAsync(11_000));
    expect(ok).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(ok).toBe(false);
    ok = null;
    act(() => void result.current.speak("Hello again.").then((x) => (ok = x)));
    said[said.length - 1].onstart?.();
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(ok).toBe(true);
  });
});

describe("Nothing is called done without its result", () => {
  const job = (status: string) => ({ getJob: async () => ({ status, title: "Sales" }) as never, projects: async () => ({ folder: "", running: "b1", projects: [] }), cancel: vi.fn(async () => {}) });
  it.each([["cancelled", /^I stopped\. Nothing was saved/], ["done", /already ended before I could stop it/]])("a build that is %s", async (status, expected) => {
    let now = "running";
    const local = { ...job("running"), getJob: async () => ({ status: now, title: "Sales" }) as never, cancel: vi.fn(async () => void (now = status)) };
    saveLocalConfig("http://127.0.0.1:8787", "test");
    await open({}, local);
    await hear("stop the build");
    await waitFor(() => expect(words()).toMatch(expected));
    expect(local.cancel).toHaveBeenCalled();
  });
  it("a build that has not confirmed the stop is not called stopped", async () => {
    saveLocalConfig("http://127.0.0.1:8787", "test");
    const local = job("running");
    await open({}, local);
    expect(await stopBuild({ local } as unknown as Api, 0)).toBe("asked");
  });
  it("an Atlas Fixer that takes the call and never replies does not hold the stop for ever", async () => {
    saveLocalConfig("http://127.0.0.1:8787", "test");
    const local = job("running");
    await open({}, local);
    const never = () => new Promise<never>(() => {});
    await expect(stopBuild({ local: { ...local, getJob: never } } as unknown as Api, 30)).resolves.toBe("asked");
    await expect(stopBuild({ local: { ...local, cancel: never } } as unknown as Api, 30)).rejects.toThrow("late");
  });
  it("a note that the browser did not save", async () => {
    await open();
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      if (k.startsWith("atlas-notebook")) throw new DOMException("full", "QuotaExceededError");
      set.call(this, k, v);
    });
    await hear("remember that the audit is on Friday");
    await waitFor(() => expect(words()).toMatch(/did not let me save that/));
    expect(words()).not.toMatch(/I noted/);
  });
  it("a block that got no answer from the server", async () => {
    const ALERT: SecurityReport = { ...CALM, alerts: [{ id: "a1", rule: "token_guessing", level: "high", text: "Refused sign-ins from 203.0.113.9.", count: 9, last_at: new Date().toISOString(), ip: "203.0.113.9", user_id: null }] };
    await open({ security: async () => ALERT, blockAddress: async () => Promise.reject(new TypeError("cut off")) });
    await waitFor(() => expect(words()).toMatch(/block it/));
    await finish();
    await hear("block it");
    said = [];
    await userEvent.click(await within(box()).findByRole("button", { name: "Yes" }));
    await waitFor(() => expect(words()).toMatch(/I cannot say that this was done/));
    expect(words()).not.toMatch(/Blocked for|Nothing was changed/);
  });
});
