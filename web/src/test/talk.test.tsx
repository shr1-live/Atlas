import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { Api, AskResponse } from "../api";
import { closeTalk } from "../lib/talkState";
import { ApiError } from "../api";
import { formatWhen, parseReminder } from "../lib/notebook";
import { fromAi, maybeCommand } from "../lib/talk";
import type { SecurityReport } from "../api";
import { afterWakeWord } from "../lib/talk";
import { britishVoice } from "../voice/voices";
import { briefingLines, greeting, spokenBriefing } from "../lib/briefing";
import { spokenAnswer, talkCommand } from "../lib/talk";
import { addressOf, courtesy, startLine } from "../lib/butler";
import { renderApp } from "./utils";

const RESP: AskResponse = { request_id: "t1", answer: "You get **25 days** [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Leave policy", excerpt: "25 days", similarity: 0.8 }] };

type Rec = { onresult: ((e: unknown) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null; start: () => void; stop: () => void; abort: ReturnType<typeof vi.fn> };
let recs: Rec[] = [];
let said: { text: string; onend: (() => void) | null }[] = [];
const w = window as unknown as Record<string, unknown>;

const CALM: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, alerts: [], events: [], blocks: [] };
const ALERT: SecurityReport = { ...CALM, alerts: [{ id: "a1b2c3d4e5f60718", rule: "token_guessing", level: "high", text: "42 refused sign-ins from the address 203.0.113.9 in 10 minutes.", count: 42, last_at: new Date().toISOString(), ip: "203.0.113.9", user_id: null }] };
const withAi = (ai: Partial<Api["ai"]>) => (b: Api): Api => ({ ...b, ai: { ...b.ai, security: async () => CALM, ask: async () => RESP, ...ai } });

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("atlas-voice", JSON.stringify({ callMe: "name" })); // sir is the default; see "Butler" below
  sessionStorage.clear();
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
const api = (ask = vi.fn(async (_q: string, _o?: { previous?: string }) => RESP)) => ({ ask, api: (b: Api): Api => ({ ...b, ai: { ...b.ai, security: async () => CALM, ask: ask as Api["ai"]["ask"] } }) });
const admin = "admin@example.com";
const words = () => said.map((s) => s.text).join(" ");
const state = () => within(screen.getByRole("region", { name: "Talk with Atlas" })).getByRole("status");
async function open(greet = true) {
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
  const box = await screen.findByRole("region", { name: "Talk with Atlas" });
  if (greet) {
    await waitFor(() => expect(words()).toMatch(/^Good (morning|afternoon|evening), Hana\. /));
    const greeting = said.length;
    await finishSpeaking();
    said = said.slice(greeting);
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
    renderApp({ email: admin, api: (b) => ({ ...b, ai: { ...b.ai, security: async () => CALM, ask: never as Api["ai"]["ask"] } }) });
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

describe("Security, by voice", () => {
  it("speaks first about an attack, and blocks only after a press of Yes", async () => {
    let report = ALERT;
    const blockAddress = vi.fn(async (ip: string) => {
      report = { ...ALERT, blocks: [{ ip, until: "2099-01-01T00:00:00Z", by: "u" }] };
    });
    renderApp({ email: admin, api: withAi({ security: async () => report, blockAddress }) });
    const box = await open();
    await waitFor(() => expect(words()).toBe("Hana, 42 refused sign-ins from the address 203.0.113.9 in 10 minutes. Say show me, or block it."));
    await finishSpeaking();
    said = [];
    await hear("block it");
    await waitFor(() => expect(words()).toMatch(/Press Yes on the screen/));
    await finishSpeaking();
    await hear("yes");
    expect(blockAddress).not.toHaveBeenCalled();
    await finishSpeaking();
    said = [];
    expect(within(box).getByRole("alert")).toHaveTextContent("Block the address 203.0.113.9 for 24 hours?");
    await userEvent.click(within(box).getByRole("button", { name: "Yes" }));
    expect(blockAddress).toHaveBeenCalledWith("203.0.113.9", 24);
    await waitFor(() => expect(words()).toMatch(/^Blocked for 24 hours/));
    await waitFor(() => expect(within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", { name: "Manage" })).toBeInTheDocument());
  });

  it("does nothing on No, and says the server's reason when a block is refused", async () => {
    const blockAddress = vi.fn(async () => Promise.reject(new ApiError({ status: 409, code: "own_address", message: "You are using this address yourself." })));
    renderApp({ email: admin, api: withAi({ security: async () => ALERT, blockAddress }) });
    const box = await open();
    await waitFor(() => expect(said.length).toBeGreaterThan(0));
    await finishSpeaking();
    await hear("block it");
    await userEvent.click(await within(box).findByRole("button", { name: "No" }));
    expect(within(box).queryByRole("group", { name: "Confirm" })).toBeNull();
    expect(blockAddress).not.toHaveBeenCalled();
    await finishSpeaking();
    await hear("block it");
    await waitFor(() => expect(within(box).getByRole("button", { name: "Yes" })).toBeInTheDocument());
    said = [];
    await userEvent.click(within(box).getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(words()).toBe("You are using this address yourself."));
  });

  it("blocks the address of the alert it just told, never another one", async () => {
    const two: SecurityReport = { ...ALERT, alerts: [{ ...ALERT.alerts[0], id: "z", rule: "mass_delete", text: "One person deleted 9 documents.", ip: null, user_id: "u" }, ALERT.alerts[0]] };
    renderApp({ email: admin, api: withAi({ security: async () => two }) });
    const box = await open();
    await waitFor(() => expect(words()).toBe("Hana, One person deleted 9 documents. Say show me."));
    await finishSpeaking(); // then the next alert
    await waitFor(() => expect(words()).toMatch(/203\.0\.113\.9 in 10 minutes\. Say show me, or block it\.$/));
    await finishSpeaking();
    await hear("block it");
    expect(await within(box).findByRole("alert")).toHaveTextContent("Block the address 203.0.113.9");
  });

  it("stays quiet while paused", async () => {
    let report = CALM;
    renderApp({ email: admin, route: "/documents", api: withAi({ security: async () => report }) });
    const box = await open();
    await userEvent.click(within(box).getByRole("button", { name: "Pause" }));
    report = ALERT;
    const { addNews } = await import("../lib/news");
    act(() => addNews({ id: "x", text: "test.", alert: true, ip: null }));
    expect(said).toHaveLength(0);
    expect(screen.getByText("Test.")).toBeInTheDocument(); // still shown on the page
  });
});

describe("Reminders and notes", () => {
  const now = new Date(2026, 11, 23, 15, 0); // 3 pm
  it.each([
    ["remind me in ten minutes to call Raj", "call Raj", 15, 10, 0], ["Hey Atlas, remind me to leave in half an hour", "leave", 15, 30, 0],
    ["remind me at 5:30 to go home", "go home", 17, 30, 0], ["remind me at 5 30 pm about the audit", "the audit", 17, 30, 0],
    ["remind me tomorrow at 9 to send the report.", "send the report", 9, 0, 1], ["remind me at 9 am to stand up", "stand up", 9, 0, 1], ["remind me in 2 hours", "your reminder", 17, 0, 0],
  ])("%s", (text, what, h, m, days) => {
    const r = parseReminder(text, now)!;
    const d = new Date(r.at);
    expect([r.what, d.getHours(), d.getMinutes(), d.getDate() - 23]).toEqual([what, h, m, days]);
  });
  it.each(["remind me to call Raj", "remind me at 25 to x", "remind me at 13 pm"])("asks again when there is no clear time: %s", (t) => {
    expect(parseReminder(t, now)).toBeNull();
  });
  const thu = (d: number, h: number, m = 0, mon = 11, y = 2026) => new Date(y, mon, d, h, m).getTime(); // 23 Dec 2026 is a Wednesday
  it.each([
    ["remind me on Friday at 9 to send the report", "send the report", thu(25, 9)], ["remind me next Monday at 10", "your reminder", thu(28, 10)],
    ["remind me on December 28 at 9 to pay", "pay", thu(28, 9)], ["remind me on the 5th of January at 2 to pay", "pay", thu(5, 14, 0, 0, 2027)],
    ["remind me in 2 days at 9 to pay", "pay", thu(25, 9)], ["remind me the day after tomorrow at 9 to pay", "pay", thu(25, 9)],
    ["remind me in an hour and a half to eat", "eat", thu(23, 16, 30)], ["remind me in two and a half hours to eat", "eat", thu(23, 17, 30)], ["remind me in 1 hour and 20 minutes to eat", "eat", thu(23, 16, 20)],
    ["remind me at 7 tomorrow evening to eat", "eat", thu(24, 19)], ["remind me at 8 in the evening to eat", "eat", thu(23, 20)], ["remind me tonight to eat", "eat", thu(23, 18)],
    ["remind me tomorrow to call Raj", "call Raj", thu(24, 9)], ["remind me tomorrow at 3 to call Raj", "call Raj", thu(24, 15)], ["remind me to call Raj tomorrow at 11:15", "call Raj", thu(24, 11, 15)],
    ["remind me in ten minutes to ask Raj about tomorrow", "ask Raj about tomorrow", thu(23, 15, 10)], ["remind me at 5 to read the plan for Friday", "read the plan for Friday", thu(23, 17)],
    ["remind me on Wednesday at 9 to pay", "pay", thu(30, 9)], ["remind me at noon to eat", "eat", thu(24, 12)], ["remind me in 3 days to pay", "pay", thu(26, 15)],
    ["remind me tomorrow 5 pm to call Raj", "call Raj", thu(24, 17)], ["remind me Friday night at 8 to call mum", "call mum", thu(25, 20)], ["remind me tomorrow night to call mum", "call mum", thu(24, 21)],
    ["remind me tonight at 12 to take the pill", "take the pill", thu(24, 0)], ["remind me to call Raj at five tomorrow", "call Raj", thu(24, 17)], ["remind me tomorrow to call Raj at half past 5", "call Raj", thu(24, 17, 30)],
    ["remind me in 2 hours 30 minutes to call Raj", "call Raj", thu(23, 17, 30)], ["remind me to pay the rent on the 1st at 9", "pay the rent", thu(1, 9, 0, 0, 2027)], ["remind me to pay on Jan 5 at 9", "pay", thu(5, 9, 0, 0, 2027)],
    ["Tomorrow at 9 remind me to call the bank", "call the bank", thu(24, 9)], ["remind me tomorrow at 1730 to call", "call", thu(24, 17, 30)], ["remind me tomorrow quarter to 6 to go", "go", thu(24, 17, 45)],
  ])("understands days and dates: %s", (text, what, at) => {
    const r = parseReminder(text, now);
    expect([r?.what, r && new Date(r.at).toString()]).toEqual([what, new Date(at).toString()]);
  });
  it.each([
    "remind me to look at 3 documents", "remind me every day at 9 to stretch", "remind me at 9 on February 30 to pay", "remind me today at 9 am to pay", "remind me next week to pay",
    "remind me in the morning to pay", "remind me to call Raj at midnight tomorrow", "remind me at 10 to 5 to call", "remind me to pay on 5/1 at 9", "remind me two hours before the meeting at 5", "remind me tomorrow around 5 to call",
    "remind me to take my pill at 9 daily", "remind me to call on Friday at 9 and 5", "remind me a week from Friday to call", "remind me tomorrow at 9 PST to join", "remind me 5 minutes before 6 pm", "remind me on Friday the 25th to send", "remind me on Friday on Monday to pay", "remind me at 5 or at 6 to pay", "remind me to pay at 5 and a half",
  ])("asks again rather than guess: %s", (t) => expect(parseReminder(t, now)).toBeNull());
  it.each([
    ["note down my bank pin is 4521", "my bank pin is 4521"], ["remember my wifi password is x", "my wifi password is x"], ["Hey Atlas, can you please make a note: mail a.b@x.com at 10:30, code 3.50", "mail a.b@x.com at 10:30, code 3.50"],
    ["Don't forget the PIN is 1", "the PIN is 1"], ["I want you to remember that Raj is away", "Raj is away"], ["remember", ""],
    ["new note my PIN is 1234", "my PIN is 1234"], ["make a quick note that my PIN is 1234", "my PIN is 1234"], ["save this my PIN is 1234", "my PIN is 1234"], ["I need to remember that my PIN is 1234", "my PIN is 1234"],
    ["hey Atlus remember that my PIN is 1234", "my PIN is 1234"], ["help me remember my PIN is 1234", "my PIN is 1234"],
  ])("keeps a note local, in the person's own words: %s", (heard, text) => {
    expect(talkCommand(heard)).toEqual({ do: "remember", text });
  });
  it.each([
    "In ten minutes remind me to call my doctor", "um remind me to call my doctor at 5", "create a reminder to call my doctor tomorrow at 9", "I need a reminder to call my doctor", "reminder: call my doctor at 5",
    "set another reminder to call my doctor", "make sure to remind me about my doctor", "wake me up at 5", "let me know in ten minutes to call my doctor", "schedule a reminder for 5 pm to call my doctor", "at last remind me to call my doctor",
  ])("keeps a reminder local: %s", (t) => expect(talkCommand(t)?.do).toBe("remind"));
  it("asks what is meant when a question starts like a note, and leaves other questions alone", () => {
    expect(talkCommand("Remember when we changed the travel policy?")).toEqual({ do: "remember-or-ask" });
    for (const q of ["what is the notice period", "who sends the reminder for late invoices", "tell me in which country I can work"]) expect(talkCommand(q)).toBeNull();
  });
  it("waits for the time and completes the reminder with it", async () => {
    const ask = vi.fn(async () => RESP);
    renderApp({ email: admin, api: withAi({ ask }) });
    await open();
    await hear("remind me to call my doctor");
    await finishSpeaking();
    await hear("in ten minutes");
    await waitFor(() => expect(words()).toMatch(/I will remind you at .*: call my doctor\. Keep Atlas open for that\.$/));
    await finishSpeaking();
    await hear("remind me tomorrow at 6 to catch the flight");
    await waitFor(() => expect(words()).toMatch(/If you mean the morning/));
    expect(ask).not.toHaveBeenCalled();
  });
  it("never sends a private sentence to the server, also when the time is not clear", async () => {
    const command = vi.fn(async () => ({ command: null, text: null }));
    const ask = vi.fn(async () => RESP);
    renderApp({ email: admin, api: withAi({ command, ask }) });
    await open();
    for (const t of ["note down my bank pin is 4521", "set a reminder for the doctor", "remind me sometime to call the clinic"]) {
      await hear(t);
      await finishSpeaking();
    }
    expect(words()).toMatch(/I did not understand the time/);
    expect(command).not.toHaveBeenCalled();
    expect(ask).not.toHaveBeenCalled();
  });
  it("loses nothing: many due reminders, a reload before reading, a full list, a hidden tab", async () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, what: `task ${i}`, at: Date.now() - 1000 }));
    localStorage.setItem("atlas-notebook:u-admin", JSON.stringify({ notes: [], reminders: many }));
    const stored = () => JSON.parse(localStorage.getItem("atlas-notebook:u-admin")!).reminders.length;
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const first = renderApp({ email: admin, route: "/documents", api: withAi({ security: async () => ALERT }) });
    await screen.findByText(ALERT.alerts[0].text); // the first look at the alerts is on load
    expect(screen.queryByText(/This is your reminder/)).toBeNull();
    delete (document as unknown as Record<string, unknown>).visibilityState;
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.getByText("This is your reminder: task 0.")).toBeInTheDocument();
    expect(screen.getByText(/^49 more/)).toBeInTheDocument();
    expect(stored()).toBe(50);
    first.unmount();
    renderApp({ email: admin, route: "/documents", api: withAi({ security: async () => ALERT }) });
    expect(await screen.findByText(ALERT.alerts[0].text)).toBeInTheDocument();
  });
  it("says when the list is full, and saves nothing then", async () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, what: `task ${i}`, at: Date.now() + 9e6 }));
    localStorage.setItem("atlas-notebook:u-admin", JSON.stringify({ notes: [], reminders: many }));
    renderApp({ email: admin, api: withAi({}) });
    await open();
    await hear("remind me in ten minutes to call Raj");
    await waitFor(() => expect(words()).toMatch(/list is full/));
    expect(JSON.parse(localStorage.getItem("atlas-notebook:u-admin")!).reminders).toHaveLength(50);
  });

  it("says when", () => {
    expect(formatWhen(new Date(2026, 11, 24, 9, 0).getTime(), now)).toMatch(/^tomorrow at /);
  });

  it("keeps a note and a reminder in this browser, and tells and deletes them", async () => {
    renderApp({ email: admin, api: withAi({}) });
    const box = await open();
    await hear("remember that the audit is on Friday");
    await waitFor(() => expect(words()).toBe("I noted that on this device."));
    await finishSpeaking();
    await hear("remind me in ten minutes to call Raj");
    await waitFor(() => expect(words()).toMatch(/I will remind you at .*: call Raj/));
    await finishSpeaking();
    said = [];
    await hear("what do you remember?");
    await waitFor(() => expect(words()).toMatch(/the audit is on Friday\. at .*, call Raj/));
    await userEvent.click(within(box).getByText("Notes and reminders (2)"));
    await userEvent.click(within(box).getByRole("button", { name: /Delete the note/ }));
    expect(within(box).getByText("Notes and reminders (1)")).toBeInTheDocument();
  });

  it("tells a reminder whose time came while Atlas was closed", async () => {
    localStorage.setItem("atlas-notebook:u-admin", JSON.stringify({ notes: [], reminders: [{ id: "r", what: "call Raj", at: Date.now() - 1000 }] }));
    renderApp({ email: admin, route: "/documents", api: withAi({}) });
    expect(await screen.findByText("This is your reminder: call Raj.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close this message" }));
    expect(screen.queryByText(/This is your reminder/)).toBeNull();
    expect(JSON.parse(localStorage.getItem("atlas-notebook:u-admin")!).reminders).toEqual([]);
  });
});

describe("Free speech", () => {
  const nav = [{ to: "/documents", label: "Documents" }];
  it("asks the AI only when it could be a command", () => {
    for (const t of ["take me to my files", "can you make it darker", "I want to see the numbers"]) expect(maybeCommand(t)).toBe(true);
    for (const t of ["how many leave days do I get", "what is the hotel limit", "who approves travel"]) expect(maybeCommand(t)).toBe(false);
  });
  it("takes only known commands and pages from the AI", () => {
    expect(fromAi({ command: "go", text: "documents" }, nav)).toEqual({ do: "go", to: "/documents", label: "Documents" });
    expect(fromAi({ command: "go", text: "https://evil.example" }, nav)).toBeNull();
    for (const c of ["block", "forget", "delete", "constructor", null]) expect(fromAi({ command: c, text: "" }, nav)).toBeNull();
  });
  it("opens the page, or asks the documents when the AI finds no command", async () => {
    const command = vi.fn(async (t: string) => (t.includes("files") ? { command: "go", text: "Documents" } : { command: null, text: null }));
    const ask = vi.fn(async () => RESP);
    renderApp({ email: admin, api: withAi({ command, ask }) });
    await open();
    await hear("take me to my files");
    expect(await screen.findByRole("heading", { level: 1, name: "Documents" })).toBeInTheDocument();
    await finishSpeaking();
    await hear("show me how many leave days I get");
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(command).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(said.length).toBeGreaterThan(1));
    await finishSpeaking();
    await hear("how many leave days");
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(command).toHaveBeenCalledTimes(2);
  });
  it("opens a listed program on this computer, and names the list for another", async () => {
    const openApp = vi.fn(async (n: string) => {
      if (n !== "notepad") throw new ApiError({ status: 404, code: "not_allowed", message: "x" });
    });
    renderApp({ email: admin, api: (b) => ({ ...withAi({})(b), local: { ...b.local!, openApp, apps: async () => ["notepad"] } }) });
    await open();
    await hear("open notepad on my computer");
    await waitFor(() => expect(words()).toBe("Opening notepad."));
    await finishSpeaking();
    said = [];
    await hear("launch the bank");
    await waitFor(() => expect(words()).toMatch(/not on your list\. I can open: notepad\./));
  });
});

describe("Security page", () => {
  it("shows alerts first, blocks after a question, and can unblock", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderApp({ email: admin, route: "/admin/security" });
    const list = await screen.findByRole("list", { name: "Alerts" });
    expect(within(list).getAllByRole("listitem")[0]).toHaveTextContent("Act now42 refused sign-ins");
    await userEvent.click(within(list).getByRole("button", { name: "Block this address" }));
    const blocks = await screen.findByRole("list", { name: "Blocked addresses" });
    expect(blocks).toHaveTextContent("203.0.113.9");
    await userEvent.click(within(blocks).getByRole("button", { name: "Unblock 203.0.113.9" }));
    await waitFor(() => expect(screen.queryByRole("list", { name: "Blocked addresses" })).toBeNull());
    await userEvent.click(within(list).getAllByRole("button", { name: /I have seen it/ })[0]);
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Alerts" })).getAllByRole("listitem")).toHaveLength(1));
    expect(screen.getByText(/Password guesses/)).toBeInTheDocument();
    vi.restoreAllMocks();
  });
  it("does not block when the admin says no", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderApp({ email: admin, route: "/admin/security" });
    await userEvent.click(await screen.findByRole("button", { name: "Block this address" }));
    expect(screen.queryByRole("list", { name: "Blocked addresses" })).toBeNull();
    vi.restoreAllMocks();
  });
  it("is for admins only, and other people's pages ask for no alerts", async () => {
    const security = vi.fn(async () => ALERT);
    renderApp({ email: "sam@example.com", route: "/admin/security", api: withAi({ security }) });
    expect(await screen.findByText(/Security is for admins/)).toBeInTheDocument();
    expect(security).not.toHaveBeenCalled();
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
    expect(await screen.findByRole("heading", { name: /^Good (morning|afternoon|evening), Hana\.$/ })).toBeInTheDocument();
    const box = await screen.findByRole("region", { name: /Needs you/ });
    expect(await within(box).findByRole("link", { name: /1 document is past the review day: Contractor handbook/ })).toHaveAttribute("href", "/documents?show=review");
    expect(within(box).getByRole("link", { name: /2 topics that no document covers/ })).toHaveAttribute("href", "/admin/gaps");
  });
  it("claims no calm when it could not look", async () => {
    renderApp({ email: admin, api: (b) => ({ ...b, ai: { ...b.ai, security: async () => CALM, briefing: async () => Promise.reject(new Error("404")) } }) });
    await screen.findByLabelText("Ask about your documents");
    expect(screen.queryByText(/All quiet/)).toBeNull();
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

describe("Butler", () => {
  const call = (c: string) => localStorage.setItem("atlas-voice", JSON.stringify({ callMe: c }));
  it("greets with what needs attention, and only that", () => {
    const none = { alerts: 0, reminders: 0, prs: null, overdue: 0 };
    expect(startLine("sir", none, 20)).toBe("Good evening, sir. What do you need?");
    expect(startLine("", { alerts: 1, reminders: 2, prs: 3, overdue: 1 }, 9)).toBe("Good morning. One security alert needs you. 2 reminders are set for today. 3 pull requests are open. One document is past the review day.");
    expect(startLine("sir", { ...none, prs: 0 }, 13)).toBe("Good afternoon, sir. What do you need?");
  });
  it("adds the title to short replies only, never to an answer or a name", () => {
    expect(courtesy("Opening Documents.", "sir")).toBe("Opening Documents, sir.");
    expect(courtesy("Yes?", "ma'am")).toBe("Yes, ma'am?");
    expect(courtesy("Opening Documents.", "name")).toBe("Opening Documents.");
    expect(courtesy("It is 10:30.", "sir")).toBe("It is 10:30.");
  });
  it("says sir by default, and changes it by voice", async () => {
    localStorage.clear();
    renderApp({ email: admin, api: withAi({}) });
    await open(false);
    await waitFor(() => expect(words()).toMatch(/^Good (morning|afternoon|evening), sir\. /));
    await finishSpeaking();
    said = [];
    await hear("open documents");
    await waitFor(() => expect(words()).toBe("Opening Documents, sir."));
    await finishSpeaking();
    said = [];
    await hear("Jarvis, call me by my name");
    await waitFor(() => expect(words()).toBe("Of course."));
    expect(JSON.parse(localStorage.getItem("atlas-voice")!).callMe).toBe("name");
  });
  it("leaves the words of an answer alone", async () => {
    call("sir");
    renderApp({ email: admin, api: withAi({}) });
    await open(false);
    await waitFor(() => expect(said.length).toBe(1));
    await finishSpeaking();
    said = [];
    await hear("how many leave days do I get");
    await waitFor(() => expect(words()).toBe("You get 25 days. That is from Leave policy."));
  });
  it("says one moment when the answer is slow, then the answer", async () => {
    let answer: (r: AskResponse) => void = () => {};
    renderApp({ email: admin, api: withAi({ ask: () => new Promise((r) => (answer = r)) }) });
    await open();
    await hear("how many leave days do I get");
    await waitFor(() => expect(words()).toBe("One moment."), { timeout: 4000 });
    await act(async () => answer(RESP));
    expect(words()).toBe("One moment.");
    await finishSpeaking();
    await waitFor(() => expect(words()).toMatch(/One moment\. You get 25 days/));
  });
  it("continues with the sentence that was cut", async () => {
    renderApp({ email: admin, api: withAi({ ask: async () => ({ ...RESP, answer: "Twenty five days. " + "Ask your manager two weeks before you go. ".repeat(8) }) }) });
    const box = await open();
    await hear("how many leave days do I get");
    await waitFor(() => expect(said.length).toBeGreaterThan(1), { timeout: 5000 }); // a busy computer
    await act(async () => said[0].onend?.());
    const rest = said.slice(1).map((x) => x.text).join(" ");
    await userEvent.click(within(box).getByRole("button", { name: "Interrupt" }));
    said = [];
    await hear("go on");
    await waitFor(() => expect(words()).toBe(rest));
  });
  it("fills the screen with live numbers, and Escape makes it small before it closes", async () => {
    renderApp({ email: admin, api: withAi({ security: async () => ALERT }) });
    const box = await open();
    await userEvent.click(within(box).getByRole("button", { name: "Full screen" }));
    expect(await within(box).findByText("Security alerts")).toBeInTheDocument();
    await waitFor(() => expect(within(box).getByText("Security alerts").nextSibling).toHaveTextContent("1"));
    expect(document.querySelector(".sidebar")).toHaveAttribute("inert");
    await userEvent.keyboard("{Escape}");
    expect(within(box).queryByText("Security alerts")).toBeNull();
    expect(document.querySelector(".sidebar")).not.toHaveAttribute("inert");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Talk with Atlas" })).toBeNull();
  });
  it("closes every microphone when it is paused or switched off, also while the permission is still asked", async () => {
    const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
    let allow: (() => void) | null = null;
    let ask = false;
    const stream = () => {
      const t = { stop: vi.fn() };
      tracks.push(t);
      return { getTracks: () => [t] };
    };
    const node = () => ({ connect: () => {}, disconnect: () => {}, type: "", frequency: { value: 0, setValueAtTime: () => {} }, Q: { value: 0 }, gain: { value: 0, setValueAtTime: () => {}, linearRampToValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, delayTime: { value: 0 }, fftSize: 0, getFloatTimeDomainData: () => {}, start: () => {}, stop: () => {} });
    vi.stubGlobal("AudioContext", class { state = "running"; currentTime = 0; destination = {}; createAnalyser = node; createBiquadFilter = node; createDelay = node; createGain = node; createOscillator = node; createMediaStreamSource = node; });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: () => (ask ? new Promise((r) => (allow = () => r(stream()))) : Promise.resolve(stream())) } });
    try {
      renderApp({ email: admin, api: withAi({}) });
      const box = await open();
      await waitFor(() => expect(tracks).toHaveLength(1));
      expect(tracks[0].stop).not.toHaveBeenCalled();
      await userEvent.click(within(box).getByRole("button", { name: "Pause" }));
      expect(tracks[0].stop).toHaveBeenCalled();
      ask = true;
      await userEvent.click(within(box).getByRole("button", { name: "Start listening" }));
      await waitFor(() => expect(allow).not.toBeNull());
      await userEvent.click(within(box).getByRole("button", { name: "Pause" }));
      await act(async () => allow!());
      expect(tracks[1].stop).toHaveBeenCalled();
      ask = false;
      await userEvent.click(within(box).getByRole("button", { name: "Start listening" }));
      await waitFor(() => expect(tracks).toHaveLength(3));
      await userEvent.click(within(box).getByText("Voice and commands"));
      await userEvent.click(within(box).getByRole("checkbox", { name: "Stop when I talk over it" }));
      expect(tracks[2].stop).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      delete (navigator as unknown as Record<string, unknown>).mediaDevices;
    }
  });
  it("never says all quiet when the check failed", async () => {
    call("sir");
    renderApp({ email: admin, api: withAi({ security: async () => Promise.reject(new Error("down")) }) });
    await open(false);
    await waitFor(() => expect(said.length).toBe(1));
    await finishSpeaking();
    said = [];
    await hear("are we safe");
    await waitFor(() => expect(words()).toMatch(/^I could not check the security alerts/));
  });
  it("goes on with the part of a long answer that was only on the screen", async () => {
    const long = Array.from({ length: 20 }, (_, i) => `Rule ${i} is about a different kind of leave.`).join(" ");
    renderApp({ email: admin, api: withAi({ ask: async () => ({ ...RESP, answer: long }) }) });
    await open();
    await hear("tell me all the leave rules");
    await waitFor(() => expect(words()).toMatch(/The rest is on the screen/));
    await finishSpeaking();
    said = [];
    await hear("go on");
    await waitFor(() => expect(words()).toMatch(/Rule 19 is about a different kind of leave\.$/));
    expect(words()).not.toMatch(/Rule 0 /);
  });
  it("uses the name without its title", () => {
    expect(addressOf("name", "Dr. Asha Rao")).toBe("Asha");
  });
  it("leaves the full screen when it opens a page or the command box", async () => {
    renderApp({ email: admin, api: withAi({}) });
    const box = await open();
    await userEvent.click(within(box).getByRole("button", { name: "Full screen" }));
    await userEvent.keyboard("{Control>}k{/Control}");
    expect(within(box).getByRole("button", { name: "Full screen" })).toBeInTheDocument();
    expect(document.querySelector("[inert]")).toBeNull();
  });
});
