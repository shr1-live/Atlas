import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { Api, AskResponse } from "../api";
import { briefingLines, greeting, spokenBriefing } from "../lib/briefing";
import { spokenAnswer, talkCommand } from "../lib/talk";
import { renderApp } from "./utils";

const RESP: AskResponse = { request_id: "t1", answer: "You get **25 days** [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Leave policy", excerpt: "25 days", similarity: 0.8 }] };

type Rec = { onresult: ((e: unknown) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; start: () => void; stop: () => void; abort: () => void };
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
    stop = vi.fn(() => this.onend?.());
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
async function open() {
  await userEvent.click(await screen.findByRole("button", { name: "Talk with Atlas" }));
  return screen.findByRole("region", { name: "Talk with Atlas" });
}

describe("Talk with Atlas", () => {
  it("listens, answers aloud with the source, then listens again and keeps the chat", async () => {
    const a = api();
    renderApp({ api: a.api });
    const box = await open();
    expect(within(box).getByRole("status")).toHaveTextContent("Listening");
    await hear("how many leave days do I get");
    await waitFor(() => expect(said.length).toBeGreaterThan(0));
    expect(said.map((s) => s.text).join(" ")).toBe("You get 25 days. That is from Leave policy.");
    expect(within(box).getByRole("status")).toHaveTextContent("Speaking");
    const before = recs.length;
    await finishSpeaking();
    expect(recs.length).toBe(before + 1);
    expect(within(box).getByRole("status")).toHaveTextContent("Listening");
    expect(screen.getByRole("article", { name: "Atlas answer" })).toBeInTheDocument();
    await hear("and for part-time staff");
    await waitFor(() => expect(a.ask).toHaveBeenCalledTimes(2));
    expect(a.ask.mock.calls[1][1]?.previous).toBe("how many leave days do I get");
  });

  it("does not listen while it speaks, and one button interrupts it", async () => {
    renderApp({ api: api().api });
    const box = await open();
    await hear("how many leave days");
    const at = recs.length;
    const btn = await within(box).findByRole("button", { name: "Interrupt" });
    expect(recs.length).toBe(at);
    await userEvent.click(btn);
    expect(recs.length).toBe(at + 1);
    expect(within(box).getByRole("status")).toHaveTextContent("Listening");
  });

  it("turns the microphone off after two silent rounds", async () => {
    renderApp({ api: api().api });
    const box = await open();
    await silence();
    await silence();
    expect(within(box).getByRole("status")).toHaveTextContent("microphone is off");
    const at = recs.length;
    await userEvent.click(within(box).getByRole("button", { name: "Start listening" }));
    expect(recs.length).toBe(at + 1);
  });

  it("says when the microphone is not allowed and does not try again by itself", async () => {
    renderApp({ api: api().api });
    const box = await open();
    await act(async () => {
      mic().onerror?.({ error: "not-allowed" });
      mic().onend?.();
    });
    expect(within(box).getByRole("alert")).toHaveTextContent("Allow the microphone");
    expect(recs).toHaveLength(1);
    expect(within(box).getByRole("status")).toHaveTextContent("Paused");
  });

  it("ends on the word stop, without asking anything", async () => {
    const a = api();
    renderApp({ api: a.api });
    await open();
    await hear("Okay Atlas, stop.");
    expect(screen.queryByRole("region", { name: "Talk with Atlas" })).toBeNull();
    expect(a.ask).not.toHaveBeenCalled();
  });

  it("reads the briefing", async () => {
    const a = api();
    renderApp({ email: "admin@example.com", api: a.api });
    await open();
    await hear("What's new?");
    await waitFor(() => expect(said.map((s) => s.text).join(" ")).toMatch(/past the review day: Contractor handbook/));
    expect(a.ask).not.toHaveBeenCalled();
  });

  it("is not offered when the browser cannot listen", async () => {
    delete w.SpeechRecognition;
    renderApp({ api: api().api });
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
    expect(spokenAnswer({ ...RESP, refused: true, answer: "" })).toMatch(/I will not guess/);
  });
  it.each([["Stop.", "stop"], ["thank you", "stop"], ["what's new", "briefing"], ["say that again", "repeat"], ["how do I stop my pension", null], ["what is new in the travel policy", null]])("%s is %s", (t, c) => {
    expect(talkCommand(t)).toBe(c);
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
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, briefing: async () => Promise.reject(new Error("404")) } }) });
    await screen.findByLabelText("Ask about your documents");
    expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull();
  });
  it("uses plain sentences", () => {
    const none = { count: 0, titles: [] };
    expect(spokenBriefing({ days: 7, new_documents: none, overdue: none })).toBe("Nothing needs your attention.");
    expect(briefingLines({ days: 7, new_documents: { count: 5, titles: ["A", "B", "C"] }, overdue: none })[0].text).toBe("5 new documents in the last 7 days: A, B, C and 2 more.");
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
});
