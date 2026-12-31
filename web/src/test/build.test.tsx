import { verdict } from "../lib/buildTalk";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type LocalAgentApi, type LocalJobInfo, type LocalProject, type Meaning, type SecurityReport } from "../api";
import { addNews } from "../lib/news";
import { computerWish, pick } from "../lib/computer";
import { answer, buildWish, newDraft, projectWish, QUESTIONS } from "../lib/buildTalk";
import { checkedLine } from "../lib/builds";
import { talkCommand } from "../lib/talk";
import { closeTalk } from "../lib/talkState";
import { forgetUnderstood } from "../lib/understand";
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
  it("keeps the order while Atlas Fixer is off, and goes on with it when it runs", async () => {
    let off = true;
    const s = setup({ projects: async () => {
      if (off) throw new ApiError({ status: 0, code: "local_unreachable", message: "x" });
      return { folder: "", running: null, projects: [] };
    } });
    await open();
    await hear("build me a sales dashboard", /does not answer\. Start it: .*python -m atlas_fixer\. I kept your order/);
    expect(s.ask).not.toHaveBeenCalled(); // never a question for the documents
    off = false;
    await hear("go on", /What should it show or do/);
  });
  const LEAVE = { id: "d1", title: "E2E Leave Policy", status: "ready", chunk_count: 2 };
  const docs = (list: unknown[], startBuild: LocalAgentApi["startBuild"]) => {
    const spy = { ask: vi.fn(), askContext: vi.fn(async () => ({ refused: false, passages: [{ n: 1, text: "Annual leave: 18 days." }, { n: 2, text: "Sick leave: 7 days." }] })), cancel: vi.fn(async () => {}) };
    renderApp({ email: admin, api: (b: Api): Api => ({
      ...b,
      ai: { ...b.ai, security: async () => CALM, listDocuments: async () => list as never, askContext: spy.askContext as never, ask: spy.ask as never, command: async () => ({ command: null, text: null }) },
      local: { ...b.local!, health: async () => ({ ok: true, version: "1", offline: false, engines: [{ id: "claude", available: true }] }) as never, projects: async () => ({ folder: "", running: null, projects: [] }), projectPicture: async () => null, startBuild, buildPlace: undefined, cancel: spy.cancel, getJob: async () => ({ status: "running" }) as never },
    }) });
    return spy;
  };
  const PLACE = { ready: true, repo: "me/atlas-apps", why: "" };
  const plan = () => screen.getByRole("group", { name: "Confirm" }); // a long plan is spoken in parts, so the whole of it is read here
  it("builds a real Angular app after it said where the code goes", async () => {
    const s = setup({ buildPlace: async () => PLACE });
    await open();
    await hear("build me a sales dashboard in Angular", /What should it show or do/);
    await hear("total sales", /Which data/);
    await hear("example data", /Anything else/);
    await hear("that's all", /Shall I build it\?/);
    expect(plan()).toHaveTextContent(/real Angular app\. Its code goes to the private GitHub repository me\/atlas-apps/);
    expect(s.startBuild).not.toHaveBeenCalled();
    await hear("yes", /I have started/);
    expect(s.startBuild).toHaveBeenCalledWith(expect.objectContaining({ title: "Sales dashboard", stack: "angular", upload: "me/atlas-apps" }));
  });
  it("sends nothing to GitHub when the person wants a simple page, or GitHub is not possible, or it is Vue", async () => {
    let place = PLACE;
    const s = setup({ buildPlace: async () => place });
    await open();
    const planned = async (order: string, how: RegExp) => {
      await hear(order, /What should it show or do/);
      await hear("total sales", /Which data/);
      await hear("example data", /Anything else/);
      await hear("that's all", /Shall I build it\?/);
      expect(plan()).toHaveTextContent(how);
    };
    await planned("build me a sales dashboard in React", /real React app/);
    await hear("no GitHub", /^Here is the plan for Sales dashboard: total sales\. Shall I build it\?/);
    expect(plan()).not.toHaveTextContent(/GitHub/);
    await hear("make it in Angular", /Shall I build it\?/);
    expect(plan()).toHaveTextContent(/real Angular app/);
    await hear("no", /did nothing/);
    place = { ready: false, repo: "me/atlas-apps", why: "The repository me/atlas-apps on GitHub is not private, so I send nothing there." };
    await planned("build me a sales dashboard in Angular", /It will not be in Angular: The repository me\/atlas-apps on GitHub is not private.*simple page/);
    await hear("no", /did nothing/);
    await planned("build me a sales dashboard in Vue", /It will not be in Vue: I can build Angular, React, or a simple page/);
    await hear("yes", /I have started/);
    expect(s.startBuild).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(s.startBuild.mock.calls)).not.toMatch(/stack|upload/);
  });
  it("a change to an Angular app names the repository again", async () => {
    const app = { name: "sales-dashboard", title: "Sales dashboard", at: "2026-12-30T10:00:00Z", checks: { tests: 6, browser: true }, problems: [], summary: "", stack: "angular" };
    const s = setup({ buildPlace: async () => PLACE }, [app]);
    await open();
    await hear("add a filter by region to the sales dashboard", /goes to the private GitHub repository me\/atlas-apps again\. Shall I\?/);
    await hear("yes", /I have started/);
    expect(s.startBuild).toHaveBeenCalledWith(expect.objectContaining({ project: "sales-dashboard", upload: "me/atlas-apps" }));
  });
  it("builds from a document after one Yes, and says why it is not React with an old Atlas Fixer", async () => {
    const start = vi.fn(async () => ({ id: "b1", document: true }));
    const s = docs([LEAVE], start as never);
    await open();
    await hear("Atlas Designer dashboard in React which show me my leaves based on my document.", /Shall I build it\?/);
    expect(plan()).toHaveTextContent(/It will not be in React: This Atlas Fixer is too old for that.*Made from your document “E2E Leave Policy”/);
    expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent(/That text goes to the AI that Atlas Fixer uses/);
    expect(start).not.toHaveBeenCalled();
    await hear("yes", /I have started/);
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ title: "Leaves dashboard", document: "Annual leave: 18 days.\n\nSick leave: 7 days.", document_title: "E2E Leave Policy" }));
    expect(s.ask).not.toHaveBeenCalled();
  });
  it("P9-18: an order after another sentence is built from that document, and says that there is no .NET server", async () => {
    const start = vi.fn(async () => ({ id: "b1", document: true }));
    const s = docs([{ ...LEAVE, title: "casual leave" }, { ...LEAVE, id: "d2", title: "Travel Policy" }], start as never);
    await open();
    await hear("Attach the casual leave document. Can you prepare the leave dashboard for this in Angler and Net?", /Do you want me to build “Casual leave dashboard” from the casual leave document\?/);
    await hear("yes", /Shall I build it\?/);
    expect(plan()).toHaveTextContent(/I cannot build the server part.*Made from your document “casual leave”/);
    expect(start).not.toHaveBeenCalled();
    await hear("yes", /I have started/);
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ title: "Casual leave dashboard", document_title: "casual leave" }));
    expect(s.ask).not.toHaveBeenCalled(); // never a question for the documents
  });
  describe("P9-19: the AI of the server decides", () => {
    const smart = (...meanings: Meaning[]) => {
      forgetUnderstood();
      const spy = { command: vi.fn(async () => ({ command: null, text: null })), understand: vi.fn(async (_said: string) => (meanings.length > 1 ? meanings.shift()! : meanings[0])), startBuild: vi.fn(async () => ({ id: "b1", document: true })), ask: vi.fn(async () => ({ request_id: "r", answer: "Two days.", refused: false, reason: null, cited: [], generator: "llm", sources: [] })) };
      renderApp({ email: admin, api: (b: Api): Api => ({
        ...b,
        ai: { ...b.ai, security: async () => CALM, listDocuments: async () => [{ ...LEAVE, title: "casual leave" }] as never, askContext: (async () => ({ refused: false, passages: [{ n: 1, text: "Casual leave: 5.74 days." }] })) as never, ask: spy.ask as never, understand: spy.understand, command: spy.command },
        local: { ...b.local!, health: async () => ({ ok: true, version: "1", offline: false, engines: [{ id: "claude", available: true }] }) as never, projects: async () => ({ folder: "", running: null, projects: [] }), projectPicture: async () => null, startBuild: spy.startBuild as never, buildPlace: async () => PLACE, getJob: async () => ({ status: "running" }) as never },
      }) });
      return spy;
    };
    it("a sentence that no rule knows becomes a plan, and is built after Yes", async () => {
      const s = smart({ do: "build", title: "Casual leave dashboard", what: "", from: "casual leave document", tech: "Angular", server: true });
      await open();
      await hear("yaar casual leave wale pdf se ek dashboard chahiye angler aur net me", /Shall I build it\?/);
      expect(plan()).toHaveTextContent(/I cannot build the server part.*real Angular app.*Made from the first part of your document “casual leave”/);
      expect(s.startBuild).not.toHaveBeenCalled();
      await hear("yes", /I have started/);
      expect(s.startBuild).toHaveBeenCalledWith(expect.objectContaining({ title: "Casual leave dashboard", stack: "angular", document_title: "casual leave" }));
      expect(s.ask).not.toHaveBeenCalled();
    });
    it("a sentence that only looks like an order is answered from the documents", async () => {
      const s = smart({ do: "ask" });
      await open();
      await hear("make the dashboard clear to me, who may see it", /Two days/);
      expect(s.understand).toHaveBeenCalledTimes(1);
      expect(s.startBuild).not.toHaveBeenCalled();
    });
    it("also when the word rules are sure that it is an order", async () => {
      const s = smart({ do: "ask" });
      await open();
      await hear("write a program for the annual day", /Two days/);
      expect(s.startBuild).not.toHaveBeenCalled();
    });
    it("a clear order goes on when the AI does not answer", async () => {
      smart({ do: null, reason: "model_error" });
      await open();
      await hear("build me a sales dashboard", /What should it show or do/);
    });
    it("after a question back that leads nowhere, the next sentence is a new one", async () => {
      sessionStorage.removeItem("atlas.local.token"); // Atlas Fixer is not connected
      sessionStorage.removeItem("atlas.local.url");
      localStorage.removeItem("atlas.local.url");
      const s = smart({ do: "question", question: "In which project?" }, { do: "code", what: "Add dark mode." }, { do: "ask" });
      await open();
      await hear("add dark mode", /In which project\?/);
      await hear("the shop", /not connected/);
      await hear("leave policy for managers", /Two days/);
      expect(s.understand.mock.calls[2][0]).toBe("leave policy for managers");
    });
    it("my Excel file is no document, and the framework that was said is kept", async () => {
      const s = smart({ do: "build", title: "Stock board", what: "", from: "my Excel file", tech: "", server: false });
      await open();
      await hear("stock board chahiye from my Excel file in React", /What should it show or do/);
      expect(s.ask).not.toHaveBeenCalled();
    });
    it("with a model on this computer, no sentence goes to the AI of the server", async () => {
      sessionStorage.setItem("atlas.provider", "laptop");
      const s = smart({ do: "ask" });
      await open();
      await hear("show me the salary review notes", /did not work/); // the stand-in has no laptop model to answer with
      expect(s.understand).not.toHaveBeenCalled();
      expect(s.command).not.toHaveBeenCalled();
    });
    it("an order for this computer is not given to an AI", async () => {
      const s = smart({ do: "ask" });
      await open();
      await hear("mute my laptop", /cannot|control of this computer|Atlas Fixer/i);
      expect(s.understand).not.toHaveBeenCalled();
      expect(s.ask).not.toHaveBeenCalled();
    });
  });
  it("P9-18: .NET that is said to a question or to the plan is answered too", async () => {
    setup({ buildPlace: async () => PLACE });
    await open();
    await hear("build me a sales dashboard", /What should it show or do/);
    await hear("total sales", /Which data/);
    await hear("example data", /Anything else/);
    await hear("that's all", /Shall I build it\?/);
    expect(plan()).not.toHaveTextContent(/\.NET/);
    await hear("make it in Angular and .NET", /Shall I build it\?/);
    expect(plan()).toHaveTextContent(/I cannot build the server part.*real Angular app/);
  });
  it("asks which document, and stops an Atlas Fixer that is too old for documents", async () => {
    const start = vi.fn(async () => ({ id: "b1" }));
    const s = docs([LEAVE, { ...LEAVE, id: "d2", title: "Travel Policy" }], start as never);
    await open();
    await hear("build me a dashboard based on the policy", /Which document should I use\? E2E Leave Policy\. Travel Policy\./);
    await hear("the second one", /made from your document Travel Policy/);
    expect(s.askContext).toHaveBeenCalledWith("Summarise this document", { documentId: "d2" });
    await hear("yes", /too old to use a document, so I stopped the build/);
    expect(s.cancel).toHaveBeenCalledWith("b1");
  });
  it("asks first when it is not sure that it is an order", async () => {
    const s = setup();
    await open();
    await hear("E React Dashboard.", /Do you want me to build “Dashboard”\?/);
    await hear("no", /did nothing/);
    await hear("E React Dashboard.", /Do you want me to build/);
    await hear("Yes, I do.", /What should it show or do/);
    expect(s.ask).not.toHaveBeenCalled();
  });
  it("takes \"yes\" with more words as yes, and keeps the words", async () => {
    const s = docs([LEAVE], vi.fn() as never);
    await open();
    await hear("E React Dashboard.", /Do you want me to build/);
    await hear("Yes, from my leave document", /Shall I build it\?/);
    expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent(/your document “E2E Leave Policy”/);
    expect(s.ask).not.toHaveBeenCalled();
  });
  describe("free words", () => {
    const CODE = { do: "code" as const, repo: "https://github.com/acme/shop", name: "shop", branch: "develop01", what: "Fix the cart total." };
    it("starts a coding task after the plan and one Yes, and asks no document", async () => {
      const startJob = vi.fn(async () => ({ id: "j1" }));
      const s = setup({ understand: async () => CODE, startJob, streamEvents: async () => new Promise<void>(() => {}) });
      await open();
      await hear("the cart in the shop adds up wrong, sort that out", /In acme\/shop I will do this: Fix the cart total\. Its tests run on this computer, so say yes only if you trust it\. Shall I start\?/);
      expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent(/acme\/shop, branch develop01.*only when you trust it.*nothing is pushed before you approve it/);
      await hear("also add a test", /Fix the cart total\. add a test\. Its tests run/);
      await hear("right", /I need a clear yes/); // said to somebody else in the room
      expect(startJob).not.toHaveBeenCalled();
      await hear("yes", /I have started\. You see every step in the chat/);
      expect(startJob).toHaveBeenCalledTimes(1);
      expect((startJob.mock.calls as unknown[][])[0][0]).toMatchObject({ repo: CODE.repo, base_branch: "develop01", trust_repo: true, task: expect.stringContaining("add a test") });
      expect(s.ask).not.toHaveBeenCalled();
    });
    it("asks back, and puts the answer to the first sentence", async () => {
      const understand = vi.fn(async (said: string) => (said.includes("My answer") ? CODE : { do: "question" as const, question: "In which project? talentpool, shop." }));
      const startJob = vi.fn();
      setup({ understand, startJob });
      await open();
      await hear("add dark mode", /In which project\?/);
      await hear("the shop", /In acme\/shop I will do this/);
      expect(understand.mock.calls[1][0]).toBe("add dark mode\nYou asked me: In which project? talentpool, shop.\nMy answer: the shop");
      await hear("no", /did nothing/);
      expect(startJob).not.toHaveBeenCalled();
    });
    it("builds or changes an app that was described in free words", async () => {
      const works = [{ do: "change" as const, project: "sales-dashboard", what: "bigger numbers" }, { do: "build" as const, title: "Photo sorter", what: "sorts photos by year", from: "" }];
      const s = setup({ understand: async () => works.shift()! }, [SALES]);
      await open();
      await hear("the numbers on my sales thing are tiny, enlarge them", /I will change Sales dashboard: bigger numbers\. Shall I\?/);
      await hear("no", /did nothing/);
      await hear("something that puts my photos in order by year", /Which data should it use/);
      expect(s.startBuild).not.toHaveBeenCalled();
    });
    it("says why it cannot, instead of a line from a document", async () => {
      const s = setup({ understand: async () => { throw new ApiError({ status: 503, code: "no_ai", message: "Your Claude usage limit is reached." }); } });
      await open();
      await hear("the cart in the shop adds up wrong, sort that out", /usage limit is reached/);
      expect(s.ask).not.toHaveBeenCalled();
    });
    it("keeps the order when the answer could not be understood", async () => {
      let calls = 0;
      const understand = vi.fn(async (said: string) => {
        calls += 1;
        if (calls === 2) throw new ApiError({ status: 504, code: "too_long", message: "I thought about that for too long." });
        return said.includes("My answer") ? CODE : { do: "question" as const, question: "In which project?" };
      });
      const s = setup({ understand });
      await open();
      await hear("the numbers look odd to me", /In which project\?/);
      await hear("the shop", /thought about that for too long/);
      await hear("I mean the shop", /In acme\/shop I will do this/);
      expect(understand.mock.calls[2][0]).toContain("the numbers look odd to me");
      expect(s.ask).not.toHaveBeenCalled();
    });
    it("takes an answer that sounds like another order as the answer", async () => {
      const understand = vi.fn(async (said: string) => (said.includes("My answer: Yes, build a new app") ? { do: "build" as const, title: "Photo sorter", what: "sorts photos", from: "" } : { do: "question" as const, question: "Should I build a new one?" }));
      setup({ understand });
      await open();
      await hear("my photos need some order", /Should I build a new one\?/);
      await hear("Yes, build a new app", /Which data should it use/);
    });
    it("a clear order that names a project goes to the AI first", async () => {
      const understand = vi.fn(async () => CODE);
      const s = setup({ understand });
      await open();
      await hear("build a tracker in the shop project", /In acme\/shop I will do this/);
      expect(s.startBuild).not.toHaveBeenCalled();
    });
    it("says so when Atlas Fixer does not take the job", async () => {
      setup({ understand: async () => CODE, startJob: async () => Promise.reject(new ApiError({ status: 409, code: "full", message: "Two jobs are running already." })) });
      await open();
      await hear("fix the cart in the shop", /In acme\/shop I will do this/);
      await hear("yes", /I started nothing\./);
    });
    it("an old plan does not take the place of what was said after it", async () => {
      let go = () => {};
      const wait = new Promise<void>((r) => (go = r));
      setup({
        understand: async () => ({ do: "change" as const, project: "sales-dashboard", what: "bigger numbers" }),
        health: async () => (await wait, { ok: true, version: "1", offline: false, engines: [{ id: "claude", available: true }] }) as never,
      }, [SALES]);
      await open();
      await act(async () => {
        const r = recs[recs.length - 1];
        r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "the numbers on my sales thing are tiny, enlarge them" }], { isFinal: true })] });
        r.onend?.();
      });
      await userEvent.click(await screen.findByRole("button", { name: /^stop/i }));
      await act(async () => go());
      await act(async () => new Promise((r) => setTimeout(r, 50)));
      expect(screen.queryByRole("group", { name: "Confirm" })).toBeNull();
    });
    it("typed on the page: the words stay in the box until it is clear, then the plan comes", async () => {
      let answer: (w: typeof CODE) => void = () => {};
      const understand = vi.fn(() => new Promise<typeof CODE>((r) => (answer = r)));
      const s = setup({ understand });
      const box = await screen.findByRole("textbox", { name: /^Ask/ });
      await userEvent.type(box, "the cart in the shop adds up wrong, sort that out{Enter}");
      expect(await screen.findByText(/Working out what you want….*Claude over the internet/)).toBeInTheDocument();
      expect(box).toHaveValue("the cart in the shop adds up wrong, sort that out");
      await userEvent.type(box, "{Enter}");
      expect(understand).toHaveBeenCalledTimes(1);
      await act(async () => answer(CODE));
      expect(await screen.findByRole("group", { name: "Confirm" })).toHaveTextContent(/Do this in acme\/shop/);
      expect(box).toHaveValue("");
      expect(s.ask).not.toHaveBeenCalled();
    });
    it("explains how to name the first project", async () => {
      setup({ understand: async () => ({ ...CODE, repo: null, name: "", branch: null }) });
      await open();
      await hear("fix the login bug", /I know none of your projects yet/);
    });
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
    const list = await screen.findByRole("list", { name: "The team" }, { timeout: 8000 });
    expect(list).toHaveTextContent("UI/UX designerWorking, 5 s");
    expect(list).toHaveTextContent("TesterWorking, 1 min");
    await hear("who is working", /2 agents are working at the same time: UI\/UX designer and Tester\./);
  });
});

describe("questions", () => {
  it("keeps the questions short", () => expect(Object.values(QUESTIONS).every((q) => q.length < 110)).toBe(true));
});
