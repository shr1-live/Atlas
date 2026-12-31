/** P9-22 to P9-25, from the owner's live use. The sentences are his. The AI is played here: how well a real one chooses is not tested. */
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { Api, LocalAgentApi, LocalJobEvent, LocalJobInfo, LocalProject, SecurityReport, Work } from "../api";
import { closeTalk } from "../lib/talkState";
import { forgetUnderstood } from "../lib/understand";
import { renderApp } from "./utils";

const CHECKS = { tests: 7, browser: true };
const OLD: LocalProject = { name: "visitor-log", title: "Visitor log", at: "2026-12-24T09:00:00Z", checks: CHECKS, problems: [], summary: "" };
const CALM: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, alerts: [], events: [], blocks: [] };
const admin = "admin@example.com";

type Rec = { onresult: ((e: unknown) => void) | null; onend: (() => void) | null };
let serverChats: Api["core"]["chats"] | undefined;
let recs: Rec[] = [];
let said: { text: string; onend: (() => void) | null }[] = [];
const w = window as unknown as Record<string, unknown>;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("atlas-voice", JSON.stringify({ callMe: "none" }));
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
  recs = [];
  said = [];
  forgetUnderstood();
  w.SpeechRecognition = class {
    onresult = null;
    onend = null;
    start = vi.fn();
    stop = vi.fn();
    abort = vi.fn();
    constructor() {
      recs.push(this as unknown as Rec);
    }
  };
  w.SpeechSynthesisUtterance = class {
    onend = null;
    constructor(public text: string) {}
  };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, writable: true, value: { speak: (u: (typeof said)[number]) => said.push(u), cancel: () => said.forEach((u) => u.onend?.()), getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} } });
});
afterEach(() => {
  act(() => closeTalk());
  delete w.SpeechRecognition;
  delete w.SpeechSynthesisUtterance;
  delete w.speechSynthesis;
});
const finish = () => act(async () => said[said.length - 1].onend?.());
const last = () => said[said.length - 1]?.text ?? "";
async function hear(text: string, reply: RegExp) {
  await act(async () => {
    const r = recs[recs.length - 1];
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    r.onend?.();
  });
  await waitFor(() => expect(last()).toMatch(reply), { timeout: 4000 });
  await finish();
}

const EVENTS: LocalJobEvent[] = [
  { type: "step", name: "plan", status: "done" },
  { type: "step", name: "edit", status: "running" },
  { type: "team", agents: [{ id: "d", name: "Frontend developer", state: "working", note: "", seconds: 5 }] },
  { type: "file", path: "index.html", action: "write" },
  { type: "file", path: "app.js", action: "write" },
];
const DONE = { type: "done", project: "sales-dashboard", title: "Sales dashboard", checks: CHECKS, problems: [], branch: "", pr_url: null, task_updated: false, summary: "" } as unknown as LocalJobEvent;

/** The server's key is refused, as on the owner's installation: Atlas Fixer's AI decides. */
function setup(meaning: (said: string) => Work, projects: LocalProject[] = [], events: LocalJobEvent[] = EVENTS, pc: (l: LocalAgentApi) => LocalAgentApi = (l) => l) {
  const job: { now: LocalJobInfo } = { now: { status: "running", step: "edit", title: "Sales dashboard", seconds: 130 } };
  let send: (e: LocalJobEvent) => void = () => {};
  let end: () => void = () => {};
  const spy = {
    understand: vi.fn(async (words: string) => meaning(words)),
    startBuild: vi.fn(async () => ({ id: "b1" })),
    openProject: vi.fn(async () => {}),
    ask: vi.fn(async () => ({ request_id: "r", answer: "Two days.", refused: false, reason: null, cited: [], generator: "llm", sources: [] })),
  };
  const api = (b: Api): Api => ({
    ...b,
    core: serverChats ? { ...b.core, chats: serverChats } : b.core,
    ai: { ...b.ai, security: async () => CALM, ask: spy.ask as unknown as Api["ai"]["ask"], command: async () => ({ command: null, text: null }), understand: async () => ({ do: null, reason: "key_rejected" }) },
    local: pc({
      ...b.local!,
      health: async () => ({ ok: true, version: "1", offline: false, engines: [{ id: "claude", available: true }] }) as never,
      projects: async () => ({ folder: "D", running: null, projects }),
      projectPicture: async () => null,
      startBuild: spy.startBuild,
      openProject: spy.openProject,
      understand: spy.understand as unknown as LocalAgentApi["understand"],
      getJob: async () => job.now,
      streamEvents: async (_id, onEvent) => {
        for (const e of events) onEvent(e);
        if (events.some((e) => e.type === "done")) return;
        send = onEvent;
        await new Promise<void>((r) => (end = r));
      },
    }),
  });
  renderApp({ email: admin, api });
  const emit = (e: LocalJobEvent) => act(async () => (send(e), e.type === "done" && end()));
  return { ...spy, job, emit, api };
}
async function open() {
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
  await waitFor(() => expect(last()).toMatch(/^Good /));
  await finish();
}
const BUILD: Work = { do: "build", title: "Sales dashboard", what: "totals by month", from: "" };
const MINE: Work = { do: "command", command: "my-app", text: null };
async function startOne() {
  await hear("build me a sales dashboard", /Which data|Anything else|show or do|Shall I/);
  for (const t of ["example data", "no"]) if (!/Shall I/.test(last())) await hear(t, /Anything else|Shall I/);
  await userEvent.click(screen.getByRole("button", { name: "Yes" }));
  await waitFor(() => expect(last()).toMatch(/I have started/));
}
const chat = () => screen.getByRole("log", { name: "Conversation" });

describe("P9-24: a new chat by voice", () => {
  it.each(["open a new chat", "atlas should open a new chat", "I want to start fresh"])("%s: the AI decides, and a new chat opens", async (words) => {
    const s = setup((t) => (t === words ? { do: "command", command: "new-chat", text: null } : { do: "ask" }));
    await open();
    await hear("how many casual leaves do I get", /Two days/);
    expect(chat()).toHaveTextContent("Two days");
    await hear(words, /New chat|clean page/i);
    expect(s.understand.mock.calls.map((c) => c[0])).toContain(words);
    expect(screen.queryByRole("log", { name: "Conversation" })).not.toBeInTheDocument();
    expect(s.ask).toHaveBeenCalledTimes(1);
  });
});

describe("a program the computer does not list", () => {
  it("is still opened when the AI has nothing else for it", async () => {
    const computerDo = vi.fn(async () => ({ say: "Opening spotify." }));
    const s = setup(() => ({ do: "ask" }), [], EVENTS, (l) => ({
      ...l,
      computer: async () => ({ on: true, works: true, programs: ["notepad"] }),
      computerDo: computerDo as unknown as LocalAgentApi["computerDo"],
    }));
    await open();
    await hear("start spotify", /spotify/i);
    expect(s.understand).toHaveBeenCalled();
    expect(computerDo).toHaveBeenCalled();
    expect(s.ask).not.toHaveBeenCalled();
  });
});

describe("P9-22: no fixed time", () => {
  it("says no time it cannot know, and tells the real step and minutes", async () => {
    setup(() => BUILD);
    await open();
    await startOne();
    expect(last()).not.toMatch(/half an hour|\bminutes?\b|\bhour/i);
    await finish();
    await waitFor(() => expect(chat()).toHaveTextContent(/Writing the app, 2 min/), { timeout: 8000 });
  });
});

describe("P9-23: asking about an app is no new build", () => {
  const WORDS = "That said, give me the live dashboard when it is ready.";
  it("while it is built: the progress", async () => {
    const s = setup((t) => (t.startsWith("build") ? BUILD : MINE));
    await open();
    await startOne();
    await finish();
    await waitFor(() => expect(chat()).toHaveTextContent(/Writing the app, 2 min/), { timeout: 8000 });
    await hear(WORDS, /Writing the app: Sales dashboard, 2 minutes.*I will tell you when it is ready/);
    expect(s.startBuild).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Yes" })).not.toBeInTheDocument();
  });
  it("when it exists: offers to open it, and opens after Yes", async () => {
    const s = setup(() => MINE, [{ ...OLD, name: "dashboard", title: "Dashboard" }]);
    await open();
    await hear(WORDS, /Dashboard is ready\. Shall I open it\?/);
    expect(s.openProject).not.toHaveBeenCalled();
    await hear("yes", /Opening Dashboard/);
    expect(s.openProject).toHaveBeenCalledWith("dashboard");
    expect(s.startBuild).not.toHaveBeenCalled();
  });
  it("a sentence the word rules are sure about is the AI's to decide too", async () => {
    const s = setup(() => MINE, [OLD]);
    await open();
    await hear("build me a visitor log", /Visitor log is ready\. Shall I open it\?/);
    expect(s.startBuild).not.toHaveBeenCalled();
  });
});

describe("P9-25: a build has its own chat", () => {
  it("shows steps, agents and files as they come, then the result with Open it, also after a reload", async () => {
    const s = setup((t) => (t.startsWith("build") ? BUILD : { do: "ask" }));
    await open();
    await hear("how many casual leaves do I get", /Two days/);
    await startOne();
    await finish();
    await waitFor(() => expect(chat()).toHaveTextContent("app.js"));
    expect(chat()).not.toHaveTextContent("Two days"); // a chat of its own
    expect(chat()).toHaveTextContent("Sales dashboard");
    expect(chat()).toHaveTextContent("index.html");
    expect(chat()).toHaveTextContent(/Frontend developer/);
    expect(chat()).toHaveTextContent(/Writing the app/);
    await s.emit({ type: "file", path: "style.css", action: "write" });
    expect(chat()).toHaveTextContent("style.css");
    await s.emit(DONE);
    await userEvent.click(await within(chat()).findByRole("button", { name: "Open it" }));
    expect(s.openProject).toHaveBeenCalledWith("sales-dashboard");

    // reload: the page is made again from what the browser kept; Atlas Fixer was restarted and knows the job no more
    act(() => closeTalk());
    cleanup();
    const again = setup(() => ({ do: "ask" }), [], []);
    await userEvent.click(await screen.findByRole("button", { name: "Sales dashboard" }));
    await userEvent.click(await within(chat()).findByRole("button", { name: "Open it" }));
    expect(again.openProject).toHaveBeenCalledWith("sales-dashboard");
  });
  it("keeps the build in a chat the account also saved, without the build", async () => {
    setup(() => BUILD);
    await open();
    await startOne();
    await finish();
    await waitFor(() => expect(chat()).toHaveTextContent("app.js"));
    const key = Object.keys(sessionStorage).find((k) => k.startsWith("atlas-chats:"))!;
    const [kept] = JSON.parse(sessionStorage.getItem(key)!) as { id: string; title: string }[];
    act(() => closeTalk());
    cleanup();
    // the server's copy of that chat: a question, and no build
    const row = { id: kept.id, title: kept.title, updated_at: "2026-12-31T10:00:00Z" };
    serverChats = { list: async () => [row], get: async () => ({ ...row, doc: null, items: [{ kind: "user", id: "u1", text: "and the leave policy?" }] }), save: async () => {}, remove: async () => {} } as unknown as Api["core"]["chats"];
    setup(() => ({ do: "ask" }), [], []);
    await userEvent.click(await screen.findByRole("button", { name: "Sales dashboard" }));
    await waitFor(() => expect(chat()).toHaveTextContent("and the leave policy?"));
    expect(within(chat()).getByRole("article", { name: "App being built" })).toBeInTheDocument();
    serverChats = undefined;
  });
  it("says in the chat why an app was not built", async () => {
    const s = setup((t) => (t.startsWith("build") ? BUILD : { do: "ask" }));
    await open();
    await startOne();
    await finish();
    await waitFor(() => expect(chat()).toHaveTextContent("app.js"));
    await s.emit({ type: "error", code: "not_built", message: "it did not build" });
    await waitFor(() => expect(chat()).toHaveTextContent(/was not built.*it did not build/i));
    expect(within(chat()).queryByRole("button", { name: "Open it" })).not.toBeInTheDocument();
  });
});
