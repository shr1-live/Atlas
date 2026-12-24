import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type LocalAgentApi, type LocalJobInfo, type LocalProject, type SecurityReport } from "../api";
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
