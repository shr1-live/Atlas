import { verdict } from "../lib/buildTalk";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type LocalAgentApi, type LocalJobInfo, type LocalProject, type SecurityReport } from "../api";
import { addNews } from "../lib/news";
import { computerWish, pick } from "../lib/computer";
import { answer, buildWish, newDraft, projectWish, QUESTIONS } from "../lib/buildTalk";
import { checkedLine } from "../lib/builds";
import { talkCommand } from "../lib/talk";
import { closeTalk } from "../lib/talkState";
import { renderApp } from "./utils";

const SALES: LocalProject = { name: "sales-dashboard", title: "Sales dashboard", at: "2026-12-24T09:00:00Z", checks: { tests: 7, browser: true }, problems: [], summary: "Shows sales." };
const CALM: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, alerts: [], events: [], blocks: [] };
const admin = "admin@example.com";

describe("understanding", () => {
  it.each([
    ["build me a sales dashboard", "Sales dashboard", ""], ["Hey Jarvis, can you please build me a sales analyzer dashboard?", "Sales analyzer dashboard", ""], ["create a leave tracker for my team", "Leave tracker", "my team"],
    ["build me software", "", ""], ["make me an app", "", ""], ["build me a software for tracking stock", "Stock", "tracking stock"], ["make a new todo list that shows what is late", "Todo list", "shows what is late"],
    ["build me a dash board", "Dashboard", ""], ["I want you to develop a small invoice generator", "Invoice generator", ""], ["design a website for my shop", "My shop", "my shop"],
    ["I need an app for stock", "Stock", "stock"], ["I need a dashboard for my shop", "Dashboard", "my shop"], ["build a dashboard showing sales by region", "Dashboard", "showing sales by region"], ["build me a dashboard of monthly sales", "Dashboard", "of monthly sales"],
    ["create a dashboard from my Excel file", "Dashboard", "from my Excel file"], ["build me a quiz about GST", "Quiz", "about GST"], ["please prepare a sales dashboard", "Sales dashboard", ""], ["do one thing, make a sales dashboard", "Sales dashboard", ""],
    ["build me a CRM", "CRM", ""], ["create an expense manager", "Expense manager", ""], ["can you make one sales dashboard for me", "Sales dashboard", ""], ["create a reminder app", "Reminder app", ""], ["make a note taking app", "Note taking app", ""],
  ])("an order to build: %s", (said, title, what) => expect(talkCommand(said)).toEqual({ do: "build", title, what }));
  it.each([
    "how do I build a dashboard", "make a request for leave", "create a reminder to call the doctor", "what does the dashboard say", "make it dark", "build trust with customers", "write a summary of the leave policy", "make a note: build a dashboard", "make the sales dashboard blue",
    "who builds the tool for sales", "I need a manager", "I want a form for leave", "I need access to the portal", "make a list of employees", "create a reminder to open the app", "I need help with the app",
  ])("no order to build: %s", (said) => expect(talkCommand(said)?.do).not.toBe("build"));
  it("finds an app that exists, and never deletes one by voice", () => {
    const two = [{ ...SALES, name: "x", title: "Sales" }, SALES];
    expect(projectWish("open the sales dashboard", two)).toEqual({ do: "open", project: SALES });
    expect(projectWish("add a filter by region to the sales dashboard", two)).toEqual({ do: "change", project: SALES, change: "add a filter by region to the sales dashboard" });
    expect(projectWish("make the sales dashboard blue", two)?.do).toBe("change");
    for (const t of ["delete the sales dashboard", "remove my sales dashboard", "what is the sales dashboard", "show me the sales dashboard numbers for March", "in the sales dashboard document who is the owner", "how were sales last year"]) expect(projectWish(t, [SALES])).toBeNull();
  });
  it("undoes, and changes with the place named first", () => {
    expect(projectWish("undo the last change in the sales dashboard", [SALES])?.do).toBe("undo");
    expect(projectWish("in the sales dashboard add a chart", [SALES])?.do).toBe("change");
    expect(projectWish("show the profit in the sales dashboard", [SALES])?.do).toBe("change");
  });
  it("asks only what was not said, and takes free answers", () => {
    let d = newDraft(buildWish("build me an app")!);
    expect(d.next).toBe("title");
    d = answer(d, "a stock tracker");
    expect([d.title, d.next]).toEqual(["Stock tracker", "what"]);
    d = answer(d, "You decide.");
    expect(d.what).toMatch(/Choose it yourself/);
    d = answer(d, "my own Excel file");
    d = answer(d, "that's all");
    expect(d).toMatchObject({ data: "my own Excel file", extra: "", next: "yes" });
    expect(newDraft(buildWish("create a leave tracker for my team")!).next).toBe("data");
  });
  it("claims only what was tested", () => {
    expect(checkedLine({ tests: 7, browser: true }, [])).toBe("7 tests passed, and it opened in a browser without errors.");
    expect(checkedLine({ tests: null, browser: null }, [])).toMatch(/was not tested/);
    expect(checkedLine({ tests: 7, browser: true }, ["x"])).toMatch(/did not pass/);
  });
});

/* ---- by voice ---- */
type Rec = { onresult: ((e: unknown) => void) | null; onend: (() => void) | null };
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
  vi.useRealTimers();
});
const finish = () => act(async () => said[said.length - 1].onend?.());
const last = () => said[said.length - 1]?.text ?? "";
async function hear(text: string, reply: RegExp) {
  await act(async () => {
    const r = recs[recs.length - 1];
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    r.onend?.();
  });
  await waitFor(() => expect(last()).toMatch(reply));
  await finish();
}
function setup(over: Partial<LocalAgentApi> = {}, projects: LocalProject[] = []) {
  const job: { now: LocalJobInfo } = { now: { status: "running", step: "edit", title: "Sales dashboard", seconds: 60 } };
  const spy = {
    startBuild: vi.fn(async () => ({ id: "b1" })),
    openProject: vi.fn(async () => {}),
    cancel: vi.fn(async () => {}),
    ask: vi.fn(),
    command: vi.fn(async () => ({ command: null, text: null })),
  };
  const api = (b: Api): Api => ({
    ...b,
    ai: { ...b.ai, security: async () => CALM, ask: spy.ask as unknown as Api["ai"]["ask"], command: spy.command },
    local: {
      ...b.local!,
      health: async () => ({ ok: true, version: "1", offline: false, engines: [{ id: "claude", available: true }] }) as never,
      projects: async () => ({ folder: "D:\\Atlas Projects", running: null, projects }),
      projectPicture: async () => null,
      startBuild: spy.startBuild, openProject: spy.openProject, cancel: spy.cancel,
      getJob: async () => job.now,
      ...over,
    },
  });
  renderApp({ email: admin, api });
  return { ...spy, job };
}
async function open() {
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
  await waitFor(() => expect(last()).toMatch(/^Good /));
  await finish();
}

describe("by voice", () => {
  it("asks three questions, shows the plan, and builds only after Yes; nothing goes to the server", async () => {
    const s = setup();
    await open();
    await hear("build me a sales dashboard", /What should it show or do/);
    await hear("total sales and best customers", /Which data/);
    await hear("remember my own excel file", /Anything else/); // sounds like a note, but it is an answer
    await hear("that's all", /Here is the plan for Sales dashboard: total sales and best customers\. Shall I build it\?/);
    const ask = screen.getByRole("group", { name: "Confirm" });
    expect(ask).toHaveTextContent("Build “Sales dashboard” on this computer? total sales and best customers. Data: remember my own excel file.");
    await hear("no, also add the profit of Mehta Traders", /Also: add the profit of Mehta Traders\. Shall I build it/);
    expect(s.startBuild).not.toHaveBeenCalled();
    await hear("Yes, build it.", /I have started/);
    expect(s.startBuild).toHaveBeenCalledWith({ title: "Sales dashboard", what: "total sales and best customers", data: "remember my own excel file", extra: "add the profit of Mehta Traders" });
    expect(JSON.stringify(s.command.mock.calls) + JSON.stringify(s.ask.mock.calls)).not.toMatch(/sales|excel|Mehta/);
  });

  it("does nothing after no, and a spoken yes never blocks an address or deletes notes", async () => {
    const s = setup();
    await open();
    for (const [t, r] of [["build me a sales dashboard", /show or do/], ["totals", /Which data/], ["example data", /Anything else/], ["no", /Shall I build it/], ["no", /did nothing/]] as [string, RegExp][]) await hear(t, r);
    expect(s.startBuild).not.toHaveBeenCalled();
    localStorage.setItem("atlas-notebook:u-admin", JSON.stringify({ notes: [{ id: "a", text: "keep me" }], reminders: [] }));
    await hear("forget everything", /Press Yes on the screen/);
    await hear("yes", /./);
    expect(localStorage.getItem("atlas-notebook:u-admin")).toContain("keep me");
  });

  it("asks the question again after a break", async () => {
    setup();
    await open();
    await hear("build me a sales dashboard", /show or do/);
    await act(async () => {
      const r = recs[recs.length - 1];
      r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "pause" }], { isFinal: true })] });
      r.onend?.();
    });
    const n = said.length;
    await userEvent.click(screen.getByRole("button", { name: "Start listening" }));
    await waitFor(() => expect(said.length).toBeGreaterThan(n));
    expect(last()).toMatch(/show or do/);
  });

  it("tells the end also after a reload", async () => {
    localStorage.setItem("atlas-build", JSON.stringify({ id: "b1", title: "Sales dashboard" }));
    setup({ getJob: async () => ({ status: "done", title: "Sales dashboard", result: { project: "sales-dashboard", title: "Sales dashboard", checks: SALES.checks, problems: [] } }) });
    expect(await screen.findByText(/The app Sales dashboard is ready/, {}, { timeout: 8000 })).toBeInTheDocument();
    expect(localStorage.getItem("atlas-build")).toBeNull();
  });

  it("tells when it is ready, and open it opens that app", async () => {
    const s = setup();
    await open();
    await hear("build me a sales dashboard", /show or do/);
    for (const [t, r] of [["totals", /Which data/], ["example data", /Anything else/], ["no", /Shall I/]] as [string, RegExp][]) await hear(t, r);
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(last()).toMatch(/I have started/));
    await finish();
    s.job.now = { status: "done", title: "Sales dashboard", result: { project: "sales-dashboard", title: "Sales dashboard", checks: SALES.checks, problems: [] } };
    await waitFor(() => expect(last()).toMatch(/The app Sales dashboard is ready\. 7 tests passed, .* Say open it\./), { timeout: 8000 });
    await finish();
    await hear("open it", /Opening/);
    expect(s.openProject).toHaveBeenCalledWith("sales-dashboard");
  });

  it("changes an app after Yes, and says why it failed", async () => {
    const s = setup({}, [SALES]);
    await open();
    await hear("Hey Jarvis, add a filter by region to the sales dashboard", /Shall I\?/);
    await userEvent.click(screen.getByRole("button", { name: "Yes" }));
    await waitFor(() => expect(s.startBuild).toHaveBeenCalledWith({ project: "sales-dashboard", change: "add a filter by region to the sales dashboard" }));
    await waitFor(() => expect(last()).toMatch(/started/));
    await finish();
    s.job.now = { status: "error", title: "Sales dashboard", error: { code: "x", message: "your Claude usage limit is reached" } };
    await waitFor(() => expect(last()).toMatch(/Sales dashboard was not built\. Your Claude usage limit is reached\./), { timeout: 8000 });
  });

  it("can be cancelled while it asks", async () => {
    const s = setup();
    await open();
    await hear("build me a sales dashboard", /show or do/);
    await hear("never mind", /I build nothing/);
    expect(s.startBuild).not.toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "Confirm" })).toBeNull();
  });

  it.each([
    ["local_unreachable", 0, /does not answer/], ["local_not_configured", 0, /not connected/], ["not_found", 404, /too old/],
  ])("says at once why it cannot build: %s", async (code, status, why) => {
    setup({ projects: async () => { throw new ApiError({ status: status as number, code: code as string, message: "x" }); } });
    await open();
    await hear("build me a sales dashboard", why as RegExp);
  });
  it("says so when there is no AI that can build", async () => {
    setup({ health: async () => ({ ok: true, version: "1", offline: false, engines: [{ id: "claude", available: false }] }) as never });
    await open();
    await hear("build me a sales dashboard", /no AI on this computer/);
  });
});

const PC = { on: true, works: true, programs: ["google chrome", "notepad", "word", "excel", "visual studio code"] };
describe("the computer by voice", () => {
  it.each([
    ["open Chrome", "open-program", "chrome"], ["start notepad please", "open-program", "notepad"], ["open YouTube", "open-site", "youtube"], ["open example dot com", "open-site", "example.com"], ["go to github.com", "open-site", "github.com"],
    ["search the web for cheap phones", "search-web", "cheap phones"], ["turn the volume up", "volume-up", ""], ["Mute the sound", "mute", ""], ["take a screenshot", "screenshot", ""], ["how much battery is left", "health", ""], ["how is my computer?", "health", ""],
    ["lock my computer", "lock", ""], ["open my downloads folder", "open-folder", "downloads"], ["find the file budget 2026", "find-file", "budget 2026"], ["open my budget file", "find-file", "budget"], ["find my excel budget", "find-file", "excel budget"], ["next song", "next-track", ""],
    ["close word", "close-program", "word"], ["shut down my computer", "shutdown", ""], ["restart the laptop", "restart", ""], ["cancel the shutdown", "cancel-shutdown", ""], ["open photoshop on my computer", "open-program", "photoshop"],
    ["open the chrome browser", "open-program", "chrome"], ["open chrome yaar", "open-program", "chrome"], ["open chrome and go to youtube", "open-site", "youtube"], ["turn the volume up a bit", "volume-up", ""], ["take one screenshot", "screenshot", ""], ["open downloads", "open-folder", "downloads"],
    ["find my resume", "find-file", "resume"], ["find my budget file in downloads", "find-file", "budget"], ["abort the shutdown", "cancel-shutdown", ""], ["don't shut down the computer", "cancel-shutdown", ""], ["launch calculator", "open-program", "calculator"],
  ])("%s", (said, action, name) => {
    const w = computerWish(said, PC);
    expect([w?.action, w?.name]).toEqual([action, name]);
    expect(!!w?.ask).toBe(["close-program", "shutdown", "restart"].includes(action));
  });
  it.each(["open the leave policy", "how do I lock my account", "what is the shutdown policy", "close the ticket", "find the notice period", "who may restart the server", "open documents", "play time rules", "open the leave policy file", "find my leave balance", "find my manager", "look for my last request", "open my leave policy document", "start the leave request", "run the report", "show me the travel policy file", "find the document about maternity leave", "search for document retention rules", "show me the balance sheet", "delete the document retention policy", "open travel policy.pdf", "open report.docx", "how much leave is left"])("no order for the computer: %s", (t) =>
    expect(computerWish(t, PC)).toBeNull());
  it("understands the second one", () => expect([pick("the second one", 3), pick("open number three", 3), pick("delete the last one", 3), pick("fourth", 3), pick("yes", 3)]).toEqual([{ at: 1, then: undefined }, { at: 2, then: "open" }, { at: 2, then: "recycle" }, null, null]));

  const on = (computerDo: LocalAgentApi["computerDo"], computer = async () => PC) => setup({ computer, computerDo });
  it("does light things at once, asks before serious ones, and takes a spoken yes", async () => {
    const run = vi.fn(async (a: string, n: string) => ({ say: `Did ${a} ${n}.` }));
    const s = on(run as never);
    await open();
    await hear("open chrome", /Did open-program chrome/);
    expect(run).toHaveBeenLastCalledWith("open-program", "chrome", false);
    await hear("close word", /Close word\? Save your work first/);
    expect(run).toHaveBeenCalledTimes(1);
    await hear("no", /did nothing/);
    await hear("shut down the computer", /Shut down the computer\? Save your work first/);
    await hear("what is my notice period", /./); // other words: the shutdown is off the table
    await hear("yes", /./);
    expect(run).toHaveBeenCalledTimes(1);
    await hear("lock my computer", /Did lock/);
    await hear("close word", /Save your work/);
    await hear("yes", /Did close-program word/);
    expect(run).toHaveBeenLastCalledWith("close-program", "word", true);
    expect(JSON.stringify(s.command.mock.calls)).not.toMatch(/chrome|word/);
  });
  it("takes only a clear yes, right after the question", async () => {
    const run = vi.fn(async (a: string) => ({ say: `Did ${a}.` }));
    on(run as never);
    await open();
    for (const t of ["okay thanks", "right", "correct", "what time is it", "sure thing raj"]) {
      await hear("shut down the computer", /Save your work first/);
      await hear(t, /./);
      await hear("yes", /./);
    }
    await hear("shut down the computer", /Save your work first/);
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(screen.queryByRole("group", { name: "Confirm" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Start listening" }));
    await hear("yes", /./);
    expect(run).not.toHaveBeenCalled();
    await hear("shut down the computer", /Save your work first/);
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    await hear("yes", /took too long/);
    now.mockRestore();
    expect(run).not.toHaveBeenCalled();
    await hear("shut down the computer", /Save your work first/);
    await hear("Yes, shut down.", /Did shutdown/);
    await hear("cancel", /Did cancel-shutdown/); // and Talk stays open
  });
  it("asks nothing and opens nothing after Stop", async () => {
    let done: (v: unknown) => void = () => undefined;
    const run = vi.fn((a: string) => (a === "find-file" ? new Promise((r) => (done = r)) : Promise.resolve({ say: `Did ${a}.` })));
    on(run as never);
    await open();
    await hear("delete my file budget", /./);
    await waitFor(() => expect(run).toHaveBeenCalled());
    await userEvent.click(screen.getByRole("button", { name: "Stop and ask something else" }));
    await act(async () => done({ say: "", files: [{ id: "i1", name: "b.xlsx", folder: "Desktop" }] }));
    expect(screen.queryByRole("group", { name: "Confirm" })).toBeNull();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("a second cancel works when the first one failed", async () => {
    let bad = true;
    const run = vi.fn(async (a: string) => {
      if (a === "cancel-shutdown" && bad) {
        bad = false;
        throw new ApiError({ status: 429, code: "rate_limited", message: "One at a time." });
      }
      return { say: `Did ${a}.` };
    });
    on(run as never);
    await open();
    await hear("shut down the computer", /Save your work first/);
    await hear("yes", /Did shutdown/);
    await hear("cancel", /One at a time/);
    await hear("stop", /Did cancel-shutdown/);
  });
  it("says that it needs a clear yes, and keeps the words here", async () => {
    const run = vi.fn();
    const s = on(run as never);
    await open();
    for (const t of ["sure", "okay yes", "right"]) {
      await hear("shut down the computer", /Save your work first/);
      await hear(t, /clear yes/);
    }
    expect(run).not.toHaveBeenCalled();
    expect(s.command).not.toHaveBeenCalled();
  });
  it("keeps news back while a question is open", async () => {
    on(vi.fn() as never);
    await open();
    await hear("shut down the computer", /Save your work first/);
    act(() => addNews({ id: "n1", text: "this is your reminder: call Raj.", alert: false }));
    expect(last()).toMatch(/Save your work first/);
    await hear("no", /did nothing|call Raj/);
    await waitFor(() => expect(last()).toMatch(/call Raj/));
  });
  it("sees that it was switched on after Talk was opened, and keeps the words here", async () => {
    let info = { ...PC, on: false, programs: [] as string[] };
    const run = vi.fn(async (a: string, n: string) => ({ say: `Did ${a} ${n}.` }));
    const s = on(run as never, async () => info);
    await open();
    info = PC;
    await hear("open chrome", /Did open-program chrome/);
    expect(JSON.stringify(s.command.mock.calls)).not.toMatch(/chrome/);
  });
  it("reads the files it found and opens the one that is named; the bin needs a yes", async () => {
    const run = vi.fn(async (a: string, n: string) => (a === "find-file" ? { say: "", files: [{ id: "i1", name: "a.xlsx", folder: "Documents" }, { id: "i2", name: "b.xlsx", folder: "Desktop" }] } : { say: `Did ${a} ${n}.` }));
    on(run as never);
    await open();
    await hear("find my budget file", /I found 2 files: a\.xlsx, in Documents\. b\.xlsx, in Desktop/);
    await hear("open the second one", /Did open-file i2/);
    await hear("delete the file budget", /I found 2 files/);
    await hear("the first one", /Move a\.xlsx from Documents to the Recycle Bin\?/);
    await hear("yes", /Did recycle-file i1/);
    await hear("find my budget file", /I found 2 files/);
    await hear("delete the second one", /Move b\.xlsx from Desktop to the Recycle Bin\?/);
  });
  it("says how to switch it on when it is off, and keeps the reason of an error", async () => {
    on((async () => { throw new ApiError({ status: 404, code: "not_open", message: "I see no open window of word." }); }) as never, async () => ({ on: false, works: true, programs: [] }));
    await open();
    await hear("volume up", /Control of this computer is off/);
  });
  it("goes on listening behind another window only when that is switched on", async () => {
    for (const behind of [false, true]) {
      localStorage.setItem("atlas-voice", JSON.stringify({ callMe: "none", behind }));
      const { unmount } = renderApp({ email: admin });
      await open();
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
      delete (document as unknown as Record<string, unknown>).hidden;
      expect(!!screen.queryByText(/Paused\. The microphone is off/)).toBe(!behind);
      act(() => closeTalk());
      unmount();
    }
  });
});

const TEAM = [{ id: "planner", name: "Planner", state: "done", note: "", seconds: 20 }, { id: "designer", name: "UI/UX designer", state: "working", note: "", seconds: 5 }, { id: "tester", name: "Tester", state: "working", note: "", seconds: 65 }] as const;
describe("a yes for a build", () => {
  it("takes the usual words", () => {
    for (const t of ["okay yes", "okay sure", "correct", "right", "that's right", "yes please"]) expect(verdict(t), t).toBe("yes");
    expect(verdict("okay but in blue")).toEqual({ more: "in blue" });
  });
});
describe("the team", () => {
  it("shows who is working, and says it", async () => {
    const s = setup();
    s.job.now = { status: "running", step: "edit", title: "Sales dashboard", seconds: 120, agents: [...TEAM] };
    await open();
    await hear("build me a sales dashboard", /show or do/);
    for (const [t, r] of [["totals", /Which data/], ["example data", /Anything else/], ["no", /Shall I/], ["yes", /I have started/]] as [string, RegExp][]) await hear(t, r);
    await userEvent.click(screen.getByRole("link", { name: "Software" }));
    const list = await screen.findByRole("list", { name: "The team" }, { timeout: 8000 });
    expect(list).toHaveTextContent("UI/UX designerWorking, 5 s");
    expect(list).toHaveTextContent("TesterWorking, 1 min");
    await hear("who is working", /2 agents are working at the same time: UI\/UX designer and Tester\./);
  });
});

describe("the Software page", () => {
  it("starts a build from the form, lists the apps and opens one", async () => {
    const s = setup({}, [SALES]);
    await userEvent.click(await screen.findByRole("link", { name: "Software" }));
    await userEvent.type(await screen.findByLabelText("Name"), "Stock list");
    await userEvent.type(screen.getByLabelText("What should it show or do?"), "what is low");
    await userEvent.click(screen.getByRole("button", { name: "Open Sales dashboard" }));
    expect(s.openProject).toHaveBeenCalledWith("sales-dashboard");
    await userEvent.click(screen.getByRole("button", { name: "Build it" }));
    expect(await screen.findByRole("region", { name: "Being built" })).toHaveTextContent("Stock list");
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(s.cancel).toHaveBeenCalledWith("b1");
  });
  it("is for admins only", async () => {
    renderApp({ email: "sam@example.com", route: "/admin/software" });
    expect(await screen.findByText(/Building software is for admins/)).toBeInTheDocument();
  });
  it("keeps the questions short", () => expect(Object.values(QUESTIONS).every((q) => q.length < 110)).toBe(true));
});
