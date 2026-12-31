import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type LocalAgentApi, type LocalJobInfo, type LocalProject, type LocalSite, type SecurityReport } from "../api";
import { computerWish } from "../lib/computer";
import { siteWish, spokenSites } from "../lib/sites";
import { routineWish, splitSteps } from "../lib/steps";
import { talkCommand } from "../lib/talk";
import { closeTalk } from "../lib/talkState";
import { renderApp } from "./utils";

const PC = { on: true, works: true, programs: ["google chrome", "microsoft excel", "outlook"] };
const isStep = (t: string) => !!(talkCommand(t, [{ to: "/documents", label: "Documents" }]) || computerWish(t, PC) || siteWish(t, []));
const cut = (t: string) => splitSteps(t, isStep);

describe("several orders in one sentence", () => {
  it.each([
    ["open chrome and then turn the volume up and tell me what's new", ["open chrome", "turn the volume up and tell me what's new"]],
    ["open chrome, volume up, and what's new", ["open chrome", "volume up", "what's new"]],
    ["open chrome volume up", ["open chrome volume up"]],
    ["open chrome and excel", ["open chrome", "open excel"]],
    ["close chrome, excel and outlook", ["close chrome", "close excel", "close outlook"]],
    ["find the sales file, make a dashboard, and open it", ["find the sales file", "make a dashboard", "open it"]],
    ["find my budget file and then build me a dashboard from it and then open it", ["find my budget file", "build me a dashboard from it", "open it"]],
    ["open documents and then how many days of leave do I have", ["open documents", "how many days of leave do I have"]],
    ["lock my computer. Then dark mode.", ["lock my computer", "dark mode"]],
    ["remind me in ten minutes to call Raj and then open chrome", ["remind me in ten minutes to call Raj", "open chrome"]],
  ])("%s", (said, want) => expect(cut(said)).toEqual(want));
  it.each([
    "what is the travel and expense policy", "open the travel and expense policy", "remind me tomorrow at 9 to call Raj and open chrome", "remember that the audit is on friday and mute the sound", "build me a dashboard with sales and open chrome",
    "search the web for salt and dark mode", "how do I open chrome and then what", "compare the leave policy and the travel policy", "when I am sick, what do I do, and then who approves it", "find my salt and pepper file", "add a filter by region and mute the sound", "remind me tomorrow at 5 to take my medicine and then call doctor Sharma about the biopsy", "remember that Raj is on notice and then we must hire", "note that I got a warning and after that my manager called",
  ])("stays one: %s", (said) => expect(cut(said)).toEqual([said]));
  it("understands a routine, also without commas", () => {
    expect(routineWish("when I say good night, lock my computer and pause the music", isStep)).toEqual({ phrase: "good night", steps: ["lock my computer", "pause the music"] });
    expect(routineWish("when I say start work open chrome and excel and what's new", isStep)).toEqual({ phrase: "start work", steps: ["open chrome", "open excel", "what's new"] });
    expect(routineWish("whenever I say hello you should dance", isStep)).toEqual({ phrase: "", steps: [] });
    for (const t of ["what happens when I say no", "if I say no to overtime what happens", "when I say sick leave does it need a certificate"]) expect(routineWish(t, isStep), t).toBeNull();
  });
  it("knows a preference from a note and a question", () => {
    expect(talkCommand("I prefer charts in rupees")).toEqual({ do: "prefer", text: "I prefer charts in rupees" });
    expect(talkCommand("Jarvis, always use dark colours")).toEqual({ do: "prefer", text: "always use dark colours" });
    expect(talkCommand("remember that I like filter coffee")?.do).toBe("remember");
    for (const t of ["do I always need approval", "I want to know the leave policy", "what do I like about it", "I like to know how many sick leaves are there", "I prefer to work from home on Fridays is that allowed", "I don't like my manager who can I talk to"]) expect(talkCommand(t)?.do).not.toBe("prefer");
  });
});

const site = (over: Partial<LocalSite>): LocalSite => ({ name: "Talent Pool", url: "https://t.example.com/", up: true, why: "", status: 200, ms: 300, at: 1, since: 1, was_down_s: null, ...over });
describe("sites", () => {
  it.each([["is talent pool up", "Talent Pool"], ["Is TalentPool running right now?", "Talent Pool"], ["check talent pool", "Talent Pool"], ["is the talent pool site down", "Talent Pool"]])("%s", (t, name) => expect(siteWish(t, [site({})])).toMatchObject({ name }));
  it("all, unknown, and something else", () => {
    for (const t of ["are my sites up", "check my sites", "is any site down", "is anything down", "are all my websites online"]) expect(siteWish(t, []), t).toBe("all");
    expect(siteWish("is the shop site online", [])).toEqual({ unknown: "shop" });
    expect(siteWish("is talent pool up", [])).toEqual({ unknown: "talent pool" });
    for (const t of ["is the policy still running", "check the leave policy", "is Raj working", "what is up", "is the new leave policy live", "is the travel policy available online", "is my manager online", "check if leave can be applied online"]) expect(siteWish(t, [site({})]), t).toBeNull();
  });
  it("says what it knows and nothing more", () => {
    expect(spokenSites([site({}), site({ name: "Atlas", up: false, why: "it does not answer" })])).toBe("Atlas is down: it does not answer. The others are up.");
    expect(spokenSites([site({}), site({ name: "B" })])).toBe("All 2 sites are up.");
    expect(spokenSites([site({ up: null })])).toMatch(/could not check Talent Pool/);
    expect(spokenSites([site({ ms: 41_000 })])).toMatch(/up\. Talent Pool needed 41 seconds/);
    expect(spokenSites([])).toMatch(/do not watch any/);
  });
});

/* ---- by voice ---- */
type Rec = { onresult: ((e: unknown) => void) | null; onend: (() => void) | null };
let recs: Rec[] = [];
let said: { text: string; onend: (() => void) | null }[] = [];
let auto = false;
const w = window as unknown as Record<string, unknown>;
const CALM: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, alerts: [], events: [], blocks: [] };
const SALES: LocalProject = { name: "dashboard", title: "Dashboard", at: "2026-12-24T09:00:00Z", checks: { tests: 7, browser: true }, problems: [], summary: "" };
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("atlas-voice", JSON.stringify({ callMe: "none" }));
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
  recs = [];
  said = [];
  auto = false;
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
  Object.defineProperty(window, "speechSynthesis", { configurable: true, writable: true, value: { speak: (u: (typeof said)[number]) => (said.push(u), auto && setTimeout(() => act(() => u.onend?.()), 0)), cancel: () => said.forEach((u) => u.onend?.()), getVoices: () => [], addEventListener: () => {}, removeEventListener: () => {} } });
});
afterEach(() => {
  act(() => closeTalk());
  delete w.SpeechRecognition;
  delete w.SpeechSynthesisUtterance;
  delete w.speechSynthesis;
});
const all = () => said.map((s) => s.text).join(" | ");
async function speak(text: string) {
  await act(async () => {
    const r = recs[recs.length - 1];
    r.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
    r.onend?.();
  });
}
const listening = () => waitFor(() => expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument(), { timeout: 4000 });
async function hear(text: string, reply: RegExp) {
  const n = said.length;
  await speak(text);
  await waitFor(() => expect(said.slice(n).map((s) => s.text).join(" | ")).toMatch(reply), { timeout: 4000 });
  await listening();
}
async function talk(over: Partial<LocalAgentApi> = {}) {
  const job: { now: LocalJobInfo } = { now: { status: "running", step: "edit", title: "Dashboard", seconds: 60 } };
  const spy = {
    run: vi.fn(async (a: string, n: string): Promise<{ say: string; files?: { id: string; name: string; folder: string }[] }> => ({ say: `Did ${a} ${n}.`.replace(" .", ".") })),
    startBuild: vi.fn(async () => ({ id: "b1" })), openProject: vi.fn(async () => {}), ask: vi.fn(), command: vi.fn(async () => ({ command: null, text: null })),
  };
  const api = (b: Api): Api => ({
    ...b,
    ai: { ...b.ai, security: async () => CALM, ask: spy.ask as unknown as Api["ai"]["ask"], command: spy.command },
    local: {
      ...b.local!, health: async () => ({ ok: true, version: "1", offline: false, engines: [{ id: "claude", available: true }] }) as never, projects: async () => ({ folder: "D", running: null, projects: [] }), projectPicture: async () => null,
      computer: async () => PC, computerDo: spy.run as never, startBuild: spy.startBuild as never, openProject: spy.openProject, getJob: async () => job.now, sites: async () => [], checkSites: async () => [], fileColumns: async () => ["Date", "Amount"], ...over,
    },
  });
  renderApp({ email: "admin@example.com", api });
  auto = true;
  await userEvent.click((await screen.findAllByRole("button", { name: "Talk with Atlas" }))[0]);
  await waitFor(() => expect(all()).toMatch(/Good /));
  await listening();
  return { ...spy, job };
}

describe("orders by voice", () => {
  it("does them one after the other, here and not on the server", async () => {
    const s = await talk();
    await hear("open chrome and excel, volume up, and then lock my computer", /Did lock/);
    expect(s.run.mock.calls.map((c) => c.slice(0, 2))).toEqual([["open-program", "chrome"], ["open-program", "excel"], ["volume-up", ""], ["lock", ""]]);
    expect(s.command).not.toHaveBeenCalled();
    expect(screen.queryByRole("list", { name: "What Atlas does now" })).toBeNull();
  });
  it("waits for a yes in the middle, and stops after a no", async () => {
    const s = await talk();
    await hear("close excel and then open chrome", /Close excel\?/);
    expect(s.run).not.toHaveBeenCalled();
    await hear("yes", /Did open-program chrome/);
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["close-program", "open-program"]);
    s.run.mockClear();
    await hear("close excel and then open chrome", /Close excel\?/);
    await hear("no", /did nothing/);
    await hear("close excel and then open chrome", /Close excel\?/);
    await hear("what time is it", /It is/);
    expect(s.run).not.toHaveBeenCalled();
  });
  it("stops after a mistake, says what is left, and goes on when asked", async () => {
    const s = await talk();
    s.run.mockRejectedValueOnce(new ApiError({ status: 404, code: "no_program", message: "I found no program called chrome." }));
    await hear("open chrome, and then volume up, and then take a screenshot", /no program called chrome\. So I did not go on with: volume up, take a screenshot\./);
    expect(s.run).toHaveBeenCalledTimes(1);
    await hear("go on", /Did screenshot/);
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["open-program", "volume-up", "screenshot"]);
    await hear("go on", /nothing left/);
  });
  it("does nothing more after never mind, a new question, or a question nobody answered", async () => {
    const s = await talk();
    await hear("remind me to call Raj and then lock my computer", /did not understand the time/);
    await hear("never mind", /Okay/);
    await hear("go on", /nothing left/);
    s.run.mockRejectedValueOnce(new ApiError({ status: 404, code: "no_program", message: "Not found." }));
    await hear("open chrome and then lock my computer", /did not go on with/);
    await hear("volume up", /Did volume-up/);
    await hear("go on", /nothing left/);
    await hear("close excel and then lock my computer", /Close excel\?/);
    await hear("no", /did nothing/);
    await hear("go on", /nothing left/);
    await hear("close excel and then lock my computer", /Close excel\?/);
    await speak("jarvis");
    await listening();
    await userEvent.click(screen.getByRole("button", { name: "Pause" }));
    await userEvent.click(screen.getByRole("button", { name: "Start listening" }));
    await hear("go on", /nothing left/);
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["open-program", "volume-up"]);
  });
  it("a build that was stopped starts nothing later", async () => {
    let stop = () => {};
    const s = await talk({ cancel: async () => stop() });
    stop = () => void (s.job.now = { status: "cancelled", title: "x" }); // Atlas says "stopped" only when the job confirms it
    await hear("build me a sales dashboard and then lock my computer", /show or do/);
    for (const [t, r] of [["totals", /Which data/], ["example data", /Anything else/], ["no", /Shall I build/], ["yes", /Then I go on with: lock my computer/], ["stop the build", /I stopped/]] as [string, RegExp][]) await hear(t, r);
    await act(() => new Promise((r) => setTimeout(r, 1500)));
    expect(all()).not.toMatch(/So I did not go on/);
    expect(s.run).not.toHaveBeenCalled();
  }, 20_000);
  it("keeps a question whole, and an old file out of a new app", async () => {
    const s = await talk();
    await hear("open documents and then find the maternity leave policy", /Opening Documents/);
    await waitFor(() => expect(s.ask).toHaveBeenCalled());
    await userEvent.click(screen.queryByRole("button", { name: "Interrupt" }) ?? screen.getByRole("button", { name: /Pause|Start listening|Stop and ask/ }));
    s.run.mockResolvedValueOnce({ say: "", files: [{ id: "f9", name: "Salaries.xlsx", folder: "Documents" }] });
    if (screen.queryByRole("button", { name: "Start listening" })) await userEvent.click(screen.getByRole("button", { name: "Start listening" }));
    await hear("open my salaries file", /Did open-file/);
    await hear("open chrome and then build me a quiz app for kids", /Which data|show or do/);
  });
  it("interrupting stops the rest", async () => {
    const s = await talk();
    auto = false;
    await speak("open chrome and volume up");
    await waitFor(() => expect(all()).toMatch(/Did open-program/));
    await userEvent.click(screen.getByRole("button", { name: "Interrupt" }));
    expect(s.run).toHaveBeenCalledTimes(1);
    auto = true;
    await hear("what time is it", /It is/);
    expect(s.run).toHaveBeenCalledTimes(1);
  });
  it("finds a file, builds from it, and opens it when it is ready", async () => {
    const s = await talk();
    s.run.mockResolvedValueOnce({ say: "", files: [{ id: "f1", name: "Sales.xlsx", folder: "Documents" }] });
    await hear("find the sales file, make a dashboard, and open it", /I found Sales\.xlsx, in Documents\. .*\| What should it show/);
    await hear("totals by month", /Anything else/); // it does not ask for the data
    await hear("no", /Shall I build it/);
    expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent("For your file Sales.xlsx. From it the AI gets the name and only these words: Date; Amount");
    await hear("yes", /I have started.* Then I go on with: open it/);
    expect(s.startBuild).toHaveBeenCalledWith(expect.objectContaining({ title: "Dashboard", file: "f1" }));
    expect(s.openProject).not.toHaveBeenCalled();
    s.job.now = { status: "done", title: "Dashboard", result: { project: "dashboard", title: "Dashboard", checks: SALES.checks, problems: [] } };
    await waitFor(() => expect(s.openProject).toHaveBeenCalledWith("dashboard"), { timeout: 9000 });
  }, 20_000);
  it("asks which file, then goes on", async () => {
    const s = await talk();
    s.run.mockResolvedValueOnce({ say: "", files: [{ id: "f1", name: "a.xlsx", folder: "Documents" }, { id: "f2", name: "b.xlsx", folder: "Desktop" }] });
    await hear("find the sales file and make a dashboard", /I found 2 files/);
    await hear("the second one", /Okay, b\.xlsx\. .*\| What should it show/);
  });
  it("a file that is not found stops it", async () => {
    const s = await talk();
    s.run.mockResolvedValueOnce({ say: "I found no file with sales in its name." });
    await hear("find the sales file, make a dashboard, and open it", /no file with sales.*did not go on with: make a dashboard, open it/);
  });
});

describe("routines and preferences by voice", () => {
  it("keeps a routine after yes, runs it, and deletes it", async () => {
    const s = await talk();
    await hear("when I say good night lock my computer and pause the music", /When you say good night, I will do this: lock my computer, pause the music\. Shall I keep that\?/);
    expect(localStorage.getItem("atlas-about:u-admin")).toBeNull();
    await hear("yes", /Say good night, and I do it/);
    await hear("Good night, Jarvis.", /Did play-pause/);
    expect(s.run.mock.calls.map((c) => c[0])).toEqual(["lock", "play-pause"]);
    await hear("my routines", /one routine\. When you say good night: lock my computer, pause the music/);
    await hear("delete the good night routine", /Shall I delete/);
    await hear("yes", /Deleted/);
    await hear("my routines", /no routines yet/);
    expect(s.command).not.toHaveBeenCalled();
    expect(s.ask).not.toHaveBeenCalled();
  });
  it("a routine cannot take the word yes, and still asks before a shutdown", async () => {
    const s = await talk();
    await hear("when I say yes, lock my computer", /already has a meaning|3 to 60/);
    await hear("when I say go home, shut down the computer", /Shall I keep that/);
    await hear("yes", /and I do it/);
    await hear("go home", /Shut down the computer\?/);
    expect(s.run).not.toHaveBeenCalled();
  });
  it("a routine step that cannot be done now does not go to the server", async () => {
    localStorage.setItem("atlas-about:u-admin", JSON.stringify({ routines: [{ id: "a", phrase: "start work", steps: ["open chrome", "what's new"] }], likes: [] }));
    const s = await talk({ computer: async () => ({ on: false, works: true, programs: [] }) });
    await hear("start work", /cannot do “open chrome” right now.*did not go on with: what's new/);
    expect(s.command).not.toHaveBeenCalled();
    expect(s.ask).not.toHaveBeenCalled();
  });
  it("uses preferences for a new app, and says so", async () => {
    const s = await talk();
    await hear("I prefer charts in rupees", /keep that in mind/);
    await hear("what do you know about me", /I prefer charts in rupees/);
    for (const [t, r] of [["build me a sales dashboard", /show or do/], ["totals", /Which data/], ["example data", /Anything else/], ["no", /Shall I build/]] as [string, RegExp][]) await hear(t, r);
    expect(screen.getByRole("group", { name: "Confirm" })).toHaveTextContent("Your preferences are used too");
    await hear("yes", /started/);
    expect(JSON.stringify(s.startBuild.mock.calls)).toMatch(/I prefer charts in rupees/);
  });
  it("tells that a site is down, and that it is back", async () => {
    let now = [site({ up: false, why: "it answers with error 503", since: 100 })];
    await talk({ sites: async () => now, checkSites: async () => now });
    await waitFor(() => expect(all()).toMatch(/Talent Pool is down: it answers with error 503\. Say show me\./), { timeout: 4000 });
    await listening();
    now = [site({ since: 700, was_down_s: 600 })];
    await hear("is talent pool up", /Talent Pool is up\./);
    await waitFor(() => expect(all()).toMatch(/Talent Pool is back\. It was down for 10 minutes/), { timeout: 4000 });
  });
});

describe("the home screen", () => {
  const local = (over: Partial<LocalAgentApi>) => (b: Api): Api => ({ ...b, ai: { ...b.ai, security: async () => CALM }, local: { ...b.local!, sites: async () => [], projects: async () => ({ folder: "D", running: null, projects: [] }), projectPicture: async () => null, computer: async () => PC, ...over } });
  it("shows sites, apps, routines and reminders, and removes them", async () => {
    localStorage.setItem("atlas-about:u-admin", JSON.stringify({ routines: [{ id: "a", phrase: "good night", steps: ["lock my computer"] }], likes: [{ id: "c", text: "I prefer blue" }] }));
    localStorage.setItem("atlas-notebook:u-admin", JSON.stringify({ notes: [{ id: "n", text: "the audit" }], reminders: [{ id: "r", what: "call Raj", at: Date.now() - 1000 }] }));
    const removeSite = vi.fn(async () => []);
    const openProject = vi.fn(async () => {});
    renderApp({ email: "admin@example.com", api: local({ sites: async () => [site({ up: false, why: "it does not answer" }), site({ name: "Shop", url: "https://s.example.com/" })], projects: async () => ({ folder: "D", running: null, projects: [SALES] }), removeSite, openProject }) });
    expect(await screen.findByText("Talent Pool is down.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Shop" })).toHaveAttribute("href", "https://s.example.com/");
    await userEvent.click(screen.getByRole("button", { name: "Open Dashboard" }));
    expect(openProject).toHaveBeenCalledWith("dashboard");
    await userEvent.click(screen.getByRole("button", { name: "Stop watching Shop" }));
    expect(removeSite).toHaveBeenCalledWith("Shop");
    for (const n of ["Delete the routine good night", "Forget: I prefer blue", "Delete the note the audit"]) await userEvent.click(screen.getByRole("button", { name: n }));
    for (const t of ["Good night", "I prefer blue", "the audit"]) expect(screen.queryByText(t)).toBeNull();
    expect(screen.getByText("Now")).toBeInTheDocument();
  });
  it("a plus writes the start of the sentence, and the typed order is done without a voice", async () => {
    const run = vi.fn(async (a: string) => ({ say: `Did ${a}.` }));
    const ask = vi.fn();
    const addSite = vi.fn(async () => [site({})]);
    renderApp({ email: "admin@example.com", api: (b) => ({ ...local({ computerDo: run as never, addSite: addSite as never, checkSites: async () => [site({})] })(b), ai: { ...b.ai, security: async () => CALM, ask: ask as never, askStream: ask as never } }) });
    await userEvent.click(await screen.findByRole("button", { name: "Web site" }));
    const box = screen.getByPlaceholderText(/^Ask, or say what to do/);
    expect(box).toHaveValue("Watch ");
    await userEvent.type(box, "talent pool at t.example.com{Enter}");
    expect(await screen.findByText(/I watch talent pool from now on/)).toBeInTheDocument();
    expect(addSite).toHaveBeenCalledWith("talent pool", "t.example.com");
    const line = screen.getByLabelText("Type to Atlas");
    await userEvent.type(line, "shut down the computer{Enter}");
    expect(await screen.findByText(/Shut down the computer\? Save your work first/, { selector: ".talk-says" })).toBeInTheDocument();
    await userEvent.type(line, "yes{Enter}");
    expect(await screen.findByText("Did shutdown.")).toBeInTheDocument();
    expect(run).toHaveBeenCalledWith("shutdown", "", true);
    expect(said).toHaveLength(0);
    expect(recs).toHaveLength(0);
    expect(ask).not.toHaveBeenCalled();
  });
  it("a question typed there is still a question", async () => {
    const seen = vi.fn();
    renderApp({ email: "admin@example.com", api: (b) => ({ ...local({})(b), ai: { ...b.ai, security: async () => CALM, askStream: (async (q: string, o: never) => (seen(q), b.ai.askStream(q, o))) as never } }) });
    await userEvent.type(await screen.findByPlaceholderText(/^Ask, or say what to do/), "how many days of leave do I get{Enter}");
    await waitFor(() => expect(seen).toHaveBeenCalledWith("how many days of leave do I get"));
  });
  it("employees keep the simple page", async () => {
    renderApp({ email: "sam@example.com" });
    expect(await screen.findByRole("heading", { name: "What do you want to know?" })).toBeInTheDocument();
    expect(screen.queryByText("What you run")).toBeNull();
  });
  it("reads an address to watch", () => {
    expect(talkCommand("watch my-shop.vercel.app")).toEqual({ do: "watch", url: "my-shop.vercel.app", name: "My shop" });
    expect(talkCommand("Watch https://api.example.com/health as Pool API")).toEqual({ do: "watch", url: "https://api.example.com/health", name: "Pool API" });
    expect(talkCommand("watch the talent pool site at talent dot example dot com")).toEqual({ do: "watch", url: "talent.example.com", name: "talent pool" });
    expect(talkCommand("watch the video about leave")).toBeNull();
    expect(talkCommand("stop watching the shop")).toEqual({ do: "unwatch", text: "shop" });
  });
});
