import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type LocalAgentApi, type Pilot } from "../api";
import { ABILITIES, missing, search } from "../lib/abilities";
import { clearNews } from "../lib/news";
import { isOrder } from "../lib/order";
import { spokenPilot, worthTelling } from "../lib/pilot";
import { siteWish } from "../lib/sites";
import { talkCommand } from "../lib/talk";
import { closeTalk } from "../lib/talkState";
import { renderApp } from "./utils";

const PILOT: Pilot = { on: false, trust: false, per_day: 5, projects: [], tasks: [], doing: "", paused: 0, used_today: 0, done: 0, trouble: {}, prs: [], history: [] };
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  clearNews();
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
});
afterEach(() => act(() => closeTalk()));
const app = (over: Partial<LocalAgentApi> = {}, email = "admin@example.com") => renderApp({ email, api: (b: Api) => ({ ...b, local: { ...b.local!, sites: async () => [], ...over } }) });
async function hub(tab?: string, over: Partial<LocalAgentApi> = {}) {
  app(over);
  await userEvent.click(await screen.findByRole("button", { name: "Everything Atlas can do" }));
  const box = await screen.findByRole("dialog", { name: "Everything Atlas can do" });
  if (tab) await userEvent.click(within(box).getByRole("tab", { name: tab }));
  return within(box);
}

describe("the list", () => {
  it("has a button or a word for every ability, and no name twice", () => {
    const all = ABILITIES.flatMap((g) => g.items);
    expect(new Set(all.map((a) => a.name)).size).toBe(all.length);
    for (const a of all) expect([a.name, !!(a.say || a.write || a.go || a.tab || a.needs)]).toEqual([a.name, true]);
  });
  it("every sentence that a button says is really understood", () => {
    for (const a of ABILITIES.flatMap((g) => g.items).filter((x) => x.say)) expect([a.say, !!talkCommand(a.say!) || !!siteWish(a.say!, []) || /computer/.test(a.say!)]).toEqual([a.say, true]);
  });
  it("tells what is missing", () => {
    const build = ABILITIES.flatMap((g) => g.items).find((a) => a.name === "Build an app")!;
    expect(missing(build, false, null)).toEqual([{ id: "fixer", name: "Atlas Fixer on this computer", fix: "connect" }]);
    expect(missing(build, true, [{ id: "claude", name: "Claude Code", ok: false, say: "", fix: "" }])[0].name).toBe("Claude Code");
    expect(missing(build, true, [{ id: "claude", name: "Claude Code", ok: true, say: "", fix: "" }])).toEqual([]);
    expect(search("calendar").flatMap((g) => g.items).map((a) => a.name)).toContain("Plan a meeting");
  });
  it("starts a sentence in the question box, leads to the setup page, and searches", async () => {
    const box = await hub();
    expect(await box.findByRole("link", { name: "Set up: What is on today" })).toHaveAttribute("href", "http://127.0.0.1:8787/setup");
    await userEvent.type(box.getByRole("searchbox", { name: "Search" }), "build");
    expect(box.queryByText("Reminders and notes")).toBeNull();
    await userEvent.click(box.getByRole("button", { name: "Start: Build an app" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Ask about your documents")).toHaveValue("Build me a "));
  });
  it("closes with Escape and gives the focus back", async () => {
    await hub();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Everything Atlas can do" })).toHaveFocus();
  });
  it("is in Ctrl+K too, and only for admins", async () => {
    app({}, "sam@example.com");
    await screen.findByLabelText("Ask about your documents");
    await userEvent.keyboard("{Control>}k{/Control}");
    expect(await screen.findByText("Start a new chat")).toBeInTheDocument();
    expect(screen.queryByText("Self-repair of projects")).toBeNull();
    act(() => void window.dispatchEvent(new CustomEvent("atlas:open-hub")));
    expect(screen.queryByRole("dialog", { name: "Everything Atlas can do" })).toBeNull();
  });
  it("without Atlas Fixer it says how to connect", async () => {
    sessionStorage.clear();
    const box = await hub("Memory");
    expect(box.getByRole("button", { name: "Connect this computer" })).toBeInTheDocument();
  });
});

describe("self-repair", () => {
  it("cannot be switched on without a project and the word that it is trusted", async () => {
    let now = PILOT;
    const savePilot = vi.fn(async (s) => (now = { ...now, ...s }));
    const box = await hub("Self-repair", { pilot: async () => now, savePilot });
    expect(await box.findByRole("button", { name: "Switch on" })).toBeDisabled();
    await userEvent.type(box.getByLabelText("Add a project"), "shop");
    await userEvent.click(box.getByRole("button", { name: "Add" }));
    expect(box.getByRole("alert")).toHaveTextContent("https://github.com/you/shop");
    expect(savePilot).not.toHaveBeenCalled();
    await userEvent.clear(box.getByLabelText("Add a project"));
    await userEvent.type(box.getByLabelText("Add a project"), "https://github.com/me/shop.git");
    await userEvent.click(box.getByRole("button", { name: "Add" }));
    expect(await box.findByText("me/shop")).toBeInTheDocument();
    expect(box.getByRole("button", { name: "Switch on" })).toBeDisabled();
    await userEvent.click(box.getByRole("checkbox", { name: /I trust these projects/ }));
    await userEvent.click(box.getByRole("button", { name: "Switch on" }));
    expect(savePilot).toHaveBeenLastCalledWith(expect.objectContaining({ on: true, trust: true, projects: [{ repo: "me/shop", branch: null, site: null, checks: true, issues: true, reviews: true }] }));
    expect(await box.findByText("Self-repair is on")).toBeInTheDocument();
    await userEvent.click(box.getByRole("checkbox", { name: /I trust these projects/ }));
    expect(savePilot).toHaveBeenLastCalledWith(expect.objectContaining({ on: false, trust: false }));
  });
  it("a task gets its project, days and time", async () => {
    const savePilot = vi.fn(async (s) => ({ ...PILOT, ...s }));
    const box = await hub("Self-repair", { pilot: async () => ({ ...PILOT, projects: [{ repo: "me/shop", branch: null, site: null, checks: true, issues: true, reviews: true }] }), savePilot });
    await userEvent.type(await box.findByLabelText("What should Atlas do"), "Look for old packages");
    await userEvent.click(box.getByRole("checkbox", { name: "Fri" }));
    await userEvent.click(box.getByRole("button", { name: "Add the task" }));
    expect(savePilot).toHaveBeenCalledWith(expect.objectContaining({ tasks: [{ words: "Look for old packages", repo: "me/shop", days: [0, 4], at: "09:00" }] }));
  });
  it("shows what waits on the home screen, and an old Atlas Fixer in plain words", async () => {
    app({ pilot: async () => ({ ...PILOT, on: true, prs: [{ repo: "me/shop", url: "https://github.com/me/shop/pull/7", title: "Repair the check tests", repairs: 0 }] }) });
    expect(await screen.findByRole("link", { name: /Repair the check tests: Atlas made a pull request for me\/shop/ })).toHaveAttribute("href", "https://github.com/me/shop/pull/7");
    expect(screen.queryByText(/All quiet/)).toBeNull();
    expect(screen.getByText("Self-repair is on")).toBeInTheDocument();
  });
  it("tells only what matters, once, and nothing old on the first look", async () => {
    const h = (id: string, at: number, kind: Pilot["history"][0]["kind"], text: string) => ({ id, at, kind, text, repo: "me/shop", url: "" });
    localStorage.setItem("atlas-pilot-told", JSON.stringify(["1"]));
    app({ pilot: async () => ({ ...PILOT, on: true, history: [h("4", 104, "needs-you", "Something needs you."), h("3", 103, "work", "I work on it: x."), h("2", 102, "quiet", "y: nothing to report."), h("1", 90, "pr", "An old one.")] }) });
    expect((await screen.findAllByText("Something needs you.")).length).toBeGreaterThan(0);
    expect(screen.queryByText("An old one.")).toBeNull();
    expect(worthTelling(h("x", 1, "work", ""))).toBe(false);
  });
  it("answers aloud", () => {
    expect(spokenPilot(null)).toMatch(/Atlas Fixer/);
    expect(spokenPilot(PILOT)).toMatch(/off/);
    expect(spokenPilot({ ...PILOT, on: true })).toBe("Nothing had to be repaired yet.");
    expect(spokenPilot({ ...PILOT, on: true, prs: [{ repo: "a/b", url: "", title: "Repair x", repairs: 0 }] })).toBe("One pull request waits for you: Repair x.");
    for (const [t, d] of [["what did you repair", "repairs"], ["Is self-repair on?", "repairs"], ["show me everything you can do", "hub"], ["are you healthy", "hub"], ["how much did you cost today", "hub"], ["what can you do", "hub"], ["So what can atlas do for now", "hub"], ["what can u do?", "hub"], ["turn on self repair", "hub"], ["self-repair off", "hub"], ["what did u fix", "repairs"], ["show memory", "hub"], ["help", "help"]]) expect([t, talkCommand(t)?.do, isOrder(t, [], "u")]).toEqual([t, d, true]);
    for (const t of ["what did you fix in the travel policy", "how much does a hotel cost", "show me the memory of the meeting", "who repairs the coffee machine", "How much did it cost?", "Show the budget", "Show me the costs", "Show me the health", "Show me the memory", "What are the features?", "Any repairs?", "what can you do with a company phone", "what can managers do"]) expect([t, isOrder(t, [], "u")]).toEqual([t, false]);
  });
});

it("memory: add, change, forget, and a refusal in plain words", async () => {
  const lines = [{ id: "a", scope: "all", kind: "rule" as const, text: "Show rupees", from: "you", at: 1 }];
  const addMemory = vi.fn(async (text: string) => {
    if (/key/.test(text)) throw new ApiError({ status: 400, code: "secret", message: "That looks like a password or a key. I do not keep that." });
    return [...lines, { ...lines[0], id: "b", text }];
  });
  const changeMemory = vi.fn(async () => lines);
  const removeMemory = vi.fn(async () => []);
  const box = await hub("Memory", { memory: async () => lines, addMemory, changeMemory, removeMemory });
  await userEvent.type(await box.findByLabelText("Remember this"), "my key is x");
  await userEvent.click(box.getByRole("button", { name: "Remember" }));
  expect(await box.findByRole("alert")).toHaveTextContent("I do not keep that");
  await userEvent.clear(box.getByLabelText("Remember this"));
  await userEvent.type(box.getByLabelText("Remember this"), "Short names");
  await userEvent.click(box.getByRole("button", { name: "Remember" }));
  expect(await box.findByText("Short names")).toBeInTheDocument();
  await userEvent.click(box.getByRole("button", { name: "Change: Show rupees" }));
  await userEvent.type(box.getByLabelText("Change this line"), " always{Enter}");
  expect(changeMemory).toHaveBeenCalledWith("a", "Show rupees always");
  await userEvent.click(await box.findByRole("button", { name: "Forget: Show rupees" }));
  expect(await box.findByText("Nothing yet.")).toBeInTheDocument();
});

it("cost: honest without experience, and the limit is saved", async () => {
  const none = { jobs: 0, tokens: 0, cost: 0 };
  const b = { limit: null as number | null, route: true, today: none, days: [], models: [], guess: { small: null, code: null, build: null } };
  const setBudget = vi.fn(async (limit: number | null, route: boolean) => ({ ...b, limit, route }));
  const box = await hub("Cost", { budget: async () => b, setBudget });
  expect(await box.findByText(/not known yet/)).toBeInTheDocument();
  await userEvent.type(box.getByLabelText(/Limit for a day/), "2.5");
  await userEvent.click(box.getByRole("button", { name: "Save the limit" }));
  expect(setBudget).toHaveBeenCalledWith(2.5, true);
  expect(await box.findByText("Saved.")).toBeInTheDocument();
});

it("health: what needs you comes first, and it can be repaired from here", async () => {
  const items = [{ id: "git", name: "Git", ok: true, say: "Ready.", fix: "" as const }, { id: "github", name: "GitHub", ok: false, say: "Nobody is signed in.", fix: "" as const }];
  const heal = vi.fn(async () => ({ items, healed: [{ at: 1, text: "I deleted 2 old working folders." }] }));
  const box = await hub("Health", { report: async () => ({ items, healed: [] }), heal });
  await waitFor(() => expect(box.getAllByRole("listitem")[0]).toHaveTextContent("GitHubNeeds you"));
  await userEvent.click(box.getByRole("button", { name: "Check and repair now" }));
  expect(await box.findByText(/I deleted 2 old working folders/)).toBeInTheDocument();
});

it("a limit that is no number never takes the limit away", async () => {
  const none = { jobs: 0, tokens: 0, cost: 0 };
  const b = { limit: 3 as number | null, route: true, today: none, days: [], models: [], guess: { small: null, code: null, build: null } };
  const setBudget = vi.fn(async (limit: number | null, route: boolean) => ({ ...b, limit, route }));
  const box = await hub("Cost", { budget: async () => b, setBudget });
  const field = await box.findByLabelText(/Limit for a day/);
  await userEvent.clear(field);
  await userEvent.type(field, "about five{Enter}");
  expect(box.getByRole("alert")).toHaveTextContent("was not changed");
  expect(setBudget).not.toHaveBeenCalled();
  for (const [t, n] of [["$5", 5], ["5,50", 5.5], ["6 dollars", 6]] as const) {
    await userEvent.clear(field);
    await userEvent.type(field, `${t}{Enter}`);
    expect(setBudget).toHaveBeenLastCalledWith(n, true);
  }
});
it("opened from Ctrl+K the keyboard is in the window, and Ctrl+K does not open a second one behind it", async () => {
  app();
  await userEvent.click(await screen.findByLabelText("Ask about your documents"));
  await userEvent.keyboard("{Control>}k{/Control}");
  await userEvent.click(await screen.findByText("Cost and limit"));
  const box = await screen.findByRole("dialog", { name: "Everything Atlas can do" });
  await waitFor(() => expect(box.contains(document.activeElement)).toBe(true));
  await userEvent.keyboard("{Control>}k{/Control}");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});
it("closing the newer news does not lose the older one", async () => {
  const h = (id: string, at: number, text: string) => ({ id, at, kind: "needs-you" as const, text, repo: "me/shop", url: "" });
  localStorage.setItem("atlas-pilot-told", "[]");
  const over = { pilot: async () => ({ ...PILOT, on: true, history: [h("b", 2, "The newer one."), h("a", 1, "The older one.")] }) };
  const view = app(over);
  const row = (await screen.findAllByText("The newer one.")).map((x) => x.closest("li")).find((x) => x?.querySelector(".board-x"))!;
  await userEvent.click(within(row).getByRole("button", { name: "Close this message" }));
  expect(JSON.parse(localStorage.getItem("atlas-pilot-told")!)).toEqual(["b"]);
  (view as unknown as { unmount: () => void } | undefined)?.unmount?.();
});
