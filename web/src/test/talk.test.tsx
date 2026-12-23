import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { Api, AskResponse } from "../api";
import { closeTalk } from "../lib/talkState";
import { afterWakeWord } from "../lib/talk";
import { britishVoice } from "../voice/voices";
import { briefingLines, greeting, spokenBriefing } from "../lib/briefing";
import { spokenAnswer, talkCommand } from "../lib/talk";
import { renderApp } from "./utils";

const RESP: AskResponse = { request_id: "t1", answer: "You get **25 days** [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Leave policy", excerpt: "25 days", similarity: 0.8 }] };

type Rec = { onresult: ((e: unknown) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; start: () => void; stop: () => void; abort: ReturnType<typeof vi.fn> };
let recs: Rec[] = [];
let said: { text: string; onend: (() => void) | null }[] = [];
const w = window as unknown as Record<string, unknown>;

beforeEach(() => {
  recs = [];
  said = [];
  w.SpeechRecognition = class {
    onresult = null;
    onerror = null;
    onend: (() => void) | null = null;
    start = vi.fn();
    stop = vi.fn(() => setTimeout(() => this.onend?.(), 0)); // late, like a real browser
    abort = vi.fn();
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
    value: { speak: (u: (typeof said)[number]) => said.push(u), cancel: () => said.forEach((u) => u.onend?.()), getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} },
  });
});
afterEach(() => {
  act(() => closeTalk());
  delete w.SpeechRecognition;
  delete w.SpeechSynthesisUtterance;
  delete w.speechSynthesis;
});

const mic = () => recs[recs.length - 1];
const hear = (text: string) =>
  act(async () => {
    const r = mic();
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    r.onend?.();
  });
const silence = () => act(async () => mic().onend?.());
const finishSpeaking = () => act(async () => said[said.length - 1].onend?.());
const api = (ask = vi.fn(async (_q: string, _o?: { previous?: string }) => RESP)) => ({ ask, api: (b: Api): Api => ({ ...b, ai: { ...b.ai, ask: ask as Api["ai"]["ask"] } }) });
const admin = "admin@example.com";
const words = () => said.map((s) => s.text).join(" ");
const state = () => within(screen.getByRole("region", { name: "Talk with Atlas" })).getByRole("status");
async function open(greet = true) {
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
  const box = await screen.findByRole("region", { name: "Talk with Atlas" });
  if (greet) {
    expect(words()).toMatch(/^Good (morning|afternoon|evening), Hana\. What do you need\?$/);
    await finishSpeaking();
    said = [];
  }
  return box;
}

describe("Talk with Atlas", () => {
  it("listens, answers aloud with the source, then listens again and keeps the chat", async () => {
    const a = api();
    renderApp({ email: admin, api: a.api });
    await open();
    expect(state()).toHaveTextContent("Listening");
    await hear("how many leave days do I get");
    await waitFor(() => expect(words()).toBe("You get 25 days. That is from Leave policy."));
    const before = recs.length;
    expect(state()).toHaveTextContent("Speaking");
    await finishSpeaking();
    expect(recs.length).toBe(before + 1);
    expect(screen.getByRole("article", { name: "Atlas answer" })).toBeInTheDocument();
    expect(screen.getByLabelText("Ask about your documents")).not.toHaveFocus();
    await hear("and for part-time staff");
    await waitFor(() => expect(a.ask).toHaveBeenCalledTimes(2));
    expect(a.ask.mock.calls[1][1]?.previous).toBe("how many leave days do I get");
  });

  it("is for admins only", async () => {
    renderApp({ email: "sam@example.com" });
    await screen.findByLabelText("Ask about your documents");
    expect(screen.queryByRole("button", { name: "Talk with Atlas" })).toBeNull();
    expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull();
  });

  it("opens a page by voice and stays there, then asks from that page", async () => {
    const a = api();
    renderApp({ email: admin, api: a.api });
    await open();
    await hear("Open documents");
    expect(await screen.findByRole("heading", { level: 1, name: "Documents" })).toBeInTheDocument();
    expect(words()).toBe("Opening Documents.");
    await finishSpeaking();
    await hear("how many leave days");
    await waitFor(() => expect(a.ask).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole("article", { name: "Atlas answer" })).toBeInTheDocument();
  });

  it("does not listen while it speaks, and one button interrupts it", async () => {
    renderApp({ email: admin, api: api().api });
    const box = await open();
    await hear("how many leave days");
    const at = recs.length;
    const btn = await within(box).findByRole("button", { name: "Interrupt" });
    expect(recs.length).toBe(at);
    await userEvent.click(btn);
    expect(recs.length).toBe(at + 1);
    expect(state()).toHaveTextContent("Listening");
  });

  it("turns the microphone off after two silent rounds", async () => {
    renderApp({ email: admin, api: api().api });
    const box = await open();
    await silence();
    await silence();
    expect(state()).toHaveTextContent("microphone is off");
    const at = recs.length;
    await userEvent.click(within(box).getByRole("button", { name: "Start listening" }));
    expect(recs.length).toBe(at + 1);
  });

  it("pause then start: the old recogniser is dropped, and closing leaves no microphone on", async () => {
    const a = api();
    renderApp({ email: admin, api: a.api });
    const box = await open();
    const old = mic();
    old.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "secret words" }], { isFinal: true })] });
    await userEvent.click(within(box).getByRole("button", { name: "Pause" }));
    expect(old.abort).toHaveBeenCalled();
    await userEvent.click(within(box).getByRole("button", { name: "Start listening" }));
    const now = mic();
    const n = recs.length;
    await act(async () => old.onend?.());
    expect(recs.length).toBe(n);
    expect(a.ask).not.toHaveBeenCalled();
    await userEvent.click(within(box).getByRole("button", { name: "End talk" }));
    expect(now.abort).toHaveBeenCalled();
  });

  it("switches off when the tab is hidden, and on Escape", async () => {
    renderApp({ email: admin, api: api().api });
    await open();
    const r = mic();
    const spy = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    spy.mockRestore();
    expect(r.abort).toHaveBeenCalled();
    expect(state()).toHaveTextContent("Paused");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Talk with Atlas" })).toBeNull();
  });

  it("says nothing and turns the microphone off when the person stops the question on the page", async () => {
    const never = vi.fn((_q: string, o?: { signal?: AbortSignal }) => new Promise<AskResponse>((_, no) => o?.signal?.addEventListener("abort", () => no(new DOMException("x", "AbortError")))));
    renderApp({ email: admin, api: (b) => ({ ...b, ai: { ...b.ai, ask: never as Api["ai"]["ask"] } }) });
    await open();
    await hear("how many leave days");
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));
    await waitFor(() => expect(state()).toHaveTextContent("Paused"));
    expect(said).toHaveLength(0);
  });

  it("says when the microphone is not allowed and does not try again by itself", async () => {
    renderApp({ email: admin, api: api().api });
    const box = await open();
    const n = recs.length;
    await act(async () => {
      mic().onerror?.({ error: "not-allowed" });
      mic().onend?.();
    });
    expect(within(box).getByRole("alert")).toHaveTextContent("Allow the microphone");
    expect(recs).toHaveLength(n);
    expect(state()).toHaveTextContent("Paused");
  });

  it("waits for its name when asked to, and drops what is not for it", async () => {
    const a = api();
    renderApp({ email: admin, api: a.api });
    const box = await open();
    await userEvent.click(within(box).getByText("Voice and commands"));
    await userEvent.click(within(box).getByRole("checkbox", { name: /Wait for/ }));
    await silence();
    await silence();
    await waitFor(() => expect(state()).toHaveTextContent("Waiting for"));
    const n = recs.length;
    await waitFor(() => expect(recs.length).toBeGreaterThan(n - 1));
    await new Promise((r) => setTimeout(r, 350));
    await hear("we should fire Bob");
    expect(a.ask).not.toHaveBeenCalled();
    expect(within(box).queryByText(/fire Bob/)).toBeNull();
    expect(state()).toHaveTextContent("Waiting for");
    await hear("Hey Atlas, how many leave days");
    await waitFor(() => expect(a.ask.mock.calls[0]?.[0]).toBe("how many leave days"));
  });

  it("ends on the word stop, without asking anything", async () => {
    const a = api();
    renderApp({ email: admin, api: a.api });
    await open();
    await hear("Okay Atlas, stop.");
    expect(screen.queryByRole("region", { name: "Talk with Atlas" })).toBeNull();
    expect(a.ask).not.toHaveBeenCalled();
  });

  it("reads the briefing and the numbers", async () => {
    const a = api();
    renderApp({ email: admin, api: a.api });
    await open();
    await hear("What\u2019s new?");
    await waitFor(() => expect(words()).toMatch(/past the review day: Contractor handbook/));
    await finishSpeaking();
    said = [];
    await hear("status report");
    await waitFor(() => expect(words()).toMatch(/In the last 7 days people asked \d+ questions/));
    expect(a.ask).not.toHaveBeenCalled();
  });

  it("changes speed and theme by voice", async () => {
    renderApp({ email: admin, api: api().api });
    const box = await open();
    await hear("speak slower");
    await waitFor(() => expect(words()).toBe("Is this better?"));
    expect(within(box).getByLabelText("Speed: 0.8")).toBeInTheDocument();
    await finishSpeaking();
    await hear("dark mode");
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    localStorage.clear();
    document.documentElement.removeAttribute("data-theme");
  });

  it("is not offered when the browser cannot listen", async () => {
    delete w.SpeechRecognition;
    renderApp({ email: admin, api: api().api });
    await screen.findByLabelText("Ask about your documents");
    expect(screen.queryByRole("button", { name: "Talk with Atlas" })).toBeNull();
  });
});

describe("What is said", () => {
  it("is short, names the source, and warns about an old document", () => {
    const long = spokenAnswer({ ...RESP, answer: Array.from({ length: 12 }, (_, i) => `Sentence number ${i} says something about 2.5 days off [1].`).join(" "), sources: [{ ...RESP.sources[0], review: "overdue" }] });
    expect(long).toContain("The rest is on the screen.");
    expect(long).toContain("past its review day");
    expect(long.length).toBeLessThan(620);
    expect(spokenAnswer({ ...RESP, answer: "word ".repeat(300) + "[1]" }).length).toBeLessThan(620);
  });
  it("gives the real reason of a refusal, and says when questions were joined", () => {
    const no = { ...RESP, refused: true, answer: "" };
    expect(spokenAnswer({ ...no, reason: "pick_document" })).toMatch(/Which document do you mean/);
    expect(spokenAnswer({ ...no, reason: "other_person" })).toMatch(/another person's personal details/);
    expect(spokenAnswer({ ...RESP, standalone_question: "a? b" })).toMatch(/^Taken together with your last question/);
  });
  const nav = [{ to: "/documents", label: "Documents" }, { to: "/admin/gaps", label: "Missing topics" }];
  it.each([
    ["Stop.", "stop"], ["what\u2019s new", "briefing"], ["Hey Atlas, say that again", "repeat"], ["open the documents page", "go"], ["go to missing topics", "go"],
    ["search only in the travel policy", "search-in"], ["where is that from?", "sources"], ["british voice", "british"], ["what time is it", "time"],
    ["how do I stop my pension", undefined], ["what is new in the travel policy", undefined], ["show me the travel policy", undefined], ["open a bank account", undefined],
    ["delete all documents", undefined], ["cancel my leave", undefined], ["what time is lunch", undefined],
  ])("%s is %s", (t, c) => {
    expect(talkCommand(t, nav)?.do).toBe(c);
  });
  it("hears its name", () => {
    expect(afterWakeWord("Hey Atlas, what's new")).toBe("what's new");
    expect(afterWakeWord("atlas")).toBe("");
    expect(afterWakeWord("the atlas is on the shelf")).toBeNull();
  });
  it("finds a British voice", () => {
    const v = (name: string, lang: string) => ({ name, lang, localService: true, voiceURI: name });
    expect(britishVoice([v("Google US English", "en-US"), v("Google UK English Female", "en-GB"), v("Google UK English Male", "en-GB")])?.name).toBe("Google UK English Male");
    expect(britishVoice([v("Hindi", "hi-IN")])).toBeNull();
  });
});

describe("Briefing", () => {
  it("shows an admin what needs attention, with links", async () => {
    renderApp({ email: "admin@example.com" });
    const box = await screen.findByRole("region", { name: /Good (morning|afternoon|evening), Hana/ });
    expect(within(box).getByText(/1 document is past the review day: Contractor handbook/)).toBeInTheDocument();
    expect(within(box).getByRole("link", { name: "Missing topics" })).toHaveAttribute("href", "/admin/gaps");
  });
  it("stays away when there is nothing to say or the server has no such route", async () => {
    renderApp({ email: admin, api: (b) => ({ ...b, ai: { ...b.ai, briefing: async () => Promise.reject(new Error("404")) } }) });
    await screen.findByLabelText("Ask about your documents");
    expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull();
  });
  it("uses plain sentences", () => {
    const none = { count: 0, titles: [] };
    const rest = { documents: 3, flagged: none };
    expect(spokenBriefing({ days: 7, new_documents: none, overdue: none, ...rest })).toBe("Nothing needs your attention.");
    expect(briefingLines({ days: 7, new_documents: { count: 5, titles: ["A", "B", "C"] }, overdue: none, ...rest })[0].text).toBe("5 new documents in the last 7 days: A, B, C and 2 more.");
    expect(greeting("Hana Admin", 9)).toBe("Good morning, Hana");
  });
});

describe("Follow-up questions", () => {
  it("shows that it was read with the last question, and can ask it alone", async () => {
    const ask = vi.fn(async (q: string, o?: { previous?: string }) => ({ ...RESP, request_id: q + (o?.previous ?? ""), ...(o?.previous ? { standalone_question: `${o.previous} ${q}` } : {}) }));
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask } }) });
    const box = await screen.findByLabelText("Ask about your documents");
    await userEvent.type(box, "How many leave days?{enter}");
    await screen.findByRole("article", { name: "Atlas answer" });
    await userEvent.type(box, "and in London?{enter}");
    await screen.findByText(/Read together with your last question/);
    expect(ask.mock.calls[1][1]?.previous).toBe("How many leave days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask it as a new question" }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(3));
    expect(ask.mock.calls[2][0]).toBe("and in London?");
    expect(ask.mock.calls[2][1]?.previous).toBeUndefined();
    await waitFor(() => expect(screen.queryByText(/Read together/)).toBeNull());
  });

  it("gives no topic from a refused question or another document choice", async () => {
    const ask = vi.fn(async (q: string, _o?: { previous?: string }) => (q.includes("joke") ? { ...RESP, request_id: q, refused: true, answer: "", reason: "no_evidence", sources: [] } : { ...RESP, request_id: q }));
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask } }) });
    const box = await screen.findByLabelText("Ask about your documents");
    await userEvent.type(box, "Tell me a joke{enter}");
    await screen.findByText(/I will not guess/);
    await userEvent.type(box, "what about sick leave?{enter}");
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask.mock.calls[1][1]?.previous).toBeUndefined();
  });
});
