import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type DayPlan, type LocalAgentApi, type SecurityReport } from "../api";
import { withRemote } from "../api/remote";
import { spokenDay } from "../lib/day";
import { setRemote } from "../lib/linked";
import { isOrder } from "../lib/order";
import { talkCommand } from "../lib/talk";
import { closeTalk } from "../lib/talkState";
import { renderApp } from "./utils";

const CALM: SecurityReport = { source: "postgres", hours: 24, your_address: "192.0.2.10", can_block: true, totals: {}, alerts: [], events: [], blocks: [] };
const at = (min: number) => Math.floor(Date.now() / 1000) + min * 60;
const plan = (over: Partial<DayPlan> = {}): DayPlan => ({ on: true, missed: 0, events: [{ what: "Review with Raj", where: "Room 2", all_day: false, start: at(8), end: at(38) }], ...over });
const admin = "admin@example.com";
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
});
afterEach(() => act(() => (closeTalk(), setRemote(false))));
const app = (over: Partial<LocalAgentApi>, ask = vi.fn(), command = vi.fn()) => {
  renderApp({ email: admin, api: (b: Api) => ({ ...b, ai: { ...b.ai, security: async () => CALM, askStream: ask as never, command: command as never }, local: { ...b.local!, sites: async () => [], projects: async () => ({ folder: "", running: null, projects: [] }), projectPicture: async () => null, day: async () => plan({ on: false, events: [] }), ...over } }) });
  return { ask, command };
};
const type = async (t: string) => userEvent.type(await screen.findByLabelText("Ask about your documents"), `${t}{Enter}`);
const more = async (t: string) => userEvent.type(screen.getByLabelText("Type to Atlas"), `${t}{Enter}`);

describe("understanding", () => {
  it.each([
    ["what is this error on my screen", { do: "look", text: "what is this error on my screen" }], ["What does this error mean?", { do: "look", text: "What does this error mean?" }],
    ["type hello team in word", { do: "type", text: "hello team", where: "word" }], ["Atlas, please write “Good morning, Raj” in Notepad.", { do: "type", text: "Good morning, Raj", where: "notepad" }],
    ["write a mail to raj@example.com that the report is late", { do: "mail", text: "write a mail to raj@example.com that the report is late" }], ["draft an email about the delay", { do: "mail", text: "draft an email about the delay" }], ["write a mail", { do: "mail", text: "" }], ["type my salary is 5 lakh", { do: "type", text: "my salary is 5 lakh", where: "" }], ["Write I quit into Notepad please", { do: "type", text: "I quit", where: "notepad" }], ["Type hello Raj in the Teams chat", { do: "type", text: "hello Raj", where: "teams" }],
    ["Do I have a meeting with Raj today?", { do: "today" }], ["What did I note about Raj?", { do: "notes" }], ["I must not forget to call the doctor", { do: "remember", text: "to call the doctor" }],
    ["my meetings today", { do: "today" }], ["what is on today", { do: "today" }], ["what do I have tomorrow", { do: "tomorrow" }],
  ])("%s", (t, want) => expect(talkCommand(t)).toEqual(want));
  it.each(["what does this policy mean", "what is this error code policy about", "write a summary of the leave policy", "how do I write a mail to HR", "who approves meetings", "what type of leave is in the handbook"])("still a question: %s", (t) =>
    expect(["look", "type", "mail", "today", "tomorrow"]).not.toContain(talkCommand(t)?.do),
  );
  it("tells the day, and what it could not read", () => {
    const now = Date.now() / 1000;
    expect(spokenDay(plan(), false, now)).toMatch(/^Today: .*, Review with Raj\.$/);
    expect(spokenDay(plan({ events: [] , missed: 2 }))).toBe("Today there is nothing in your calendar. 2 entries of your calendar I could not read, so look there too.");
    expect(spokenDay(plan(), false, now + 9999)).toBe("Today there is nothing more in your calendar.");
    expect(spokenDay(plan({ on: false }))).toBe("");
  });
});

it.each(["Send a mail to Raj that I quit", "Email Raj that I am late", "Send Raj an email about the delay", "Write to Raj that I quit", "Write Raj a mail about it", "Write a friendly mail to the team", "Draft a reply to Raj saying no", "I prefer to be called Shri"])("private, never a question for the server: %s", (t) =>
  expect(["mail", "prefer"]).toContain(talkCommand(t)?.do),
);
it.each([
  "How many hours at the screen are allowed?", "What does the policy say about working on the screen all day?", "Write a summary of the travel policy in word", "Enter the working hours in Excel", "Tell me in one sentence what the leave policy says", "Reminder letters policy",
  "Set a reminder policy for invoices", "I never use my leave days, do they expire", "Is payroll down?", "Is the server room policy up?", "What is the email policy", "Write a summary of the mail policy", "which types of leave exist", "type of contract for interns",
])("a question of an admin stays one: %s", (t) => expect(isOrder(t, [], "u-admin"), JSON.stringify(talkCommand(t))).toBe(false));

describe("on the home screen", () => {
  it("shows the day, and says when a meeting starts soon", async () => {
    app({ day: async () => plan() });
    expect(await screen.findByText("Review with Raj")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Documents" }));
    expect(await screen.findByText(/^Review with Raj starts in 8 minutes, Room 2\.$/)).toBeInTheDocument();
  });
  it("looks at the screen and types only after a clear yes, and nothing goes to the server", async () => {
    const askScreen = vi.fn(async () => "The disk is full.");
    const typeText = vi.fn(async () => "I typed it in Report - Word.");
    const s = app({ askScreen, typeText });
    await type("what is this error on my screen");
    expect(await screen.findByText(/one picture of your screen to Claude\. Close what is private first/)).toBeInTheDocument();
    await more("okay thanks");
    expect(askScreen).not.toHaveBeenCalled();
    await more("what is this error on my screen");
    await more("yes");
    expect(await screen.findByText("The disk is full.")).toBeInTheDocument();
    expect(askScreen).toHaveBeenCalledWith("what is this error on my screen", true);
    await more("type hello team in word");
    expect(typeText).not.toHaveBeenCalled();
    await more("yes");
    expect(await screen.findByText("I typed it in Report - Word.")).toBeInTheDocument();
    expect(typeText).toHaveBeenCalledWith("hello team", "word", true);
    expect(JSON.stringify([s.ask.mock.calls, s.command.mock.calls])).not.toMatch(/screen|hello/);
  });
  it("keeps the answers of several typed orders on the screen", async () => {
    app({ computerDo: (async (a: string) => ({ say: `Did ${a}.` })) as never, computer: async () => ({ on: true, works: true, programs: [] }) });
    await type("volume up, next song, and then lock my computer");
    expect(await screen.findByText(/Did lock/)).toHaveTextContent("Did volume-up, sir. Did next-track, sir. Did lock, sir.");
  });
  it("writes a mail and opens it in the mail program; it never sends", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    app({ draftMail: async () => ({ subject: "Late report", text: "Hi Raj,\nit is late & I am sorry." }) });
    await type("write a mail to raj@example.com that the report is late");
    expect(await screen.findByText(/Shall I open it in your mail program/)).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();
    await more("yes");
    await waitFor(() => expect(open).toHaveBeenCalledWith("mailto:raj%40example.com?subject=Late%20report&body=Hi%20Raj%2C%0D%0Ait%20is%20late%20%26%20I%20am%20sorry.", "_self"));
    open.mockRestore();
  });
});

it("asks when, takes a correction, and tells the server nothing of a meeting", async () => {
  const s = app({});
  const url = vi.fn(() => "blob:x");
  Object.assign(URL, { createObjectURL: url, revokeObjectURL: () => {} });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await type("schedule a meeting with Raj");
  expect(await screen.findByText(/tomorrow at 4 for 30 minutes/)).toBeInTheDocument();
  await more("tomorrow at 4 pm");
  expect(await screen.findByText(/Meeting with Raj, tomorrow at 4:00.*Shall I make it/)).toBeInTheDocument();
  await more("no, make it 5 pm");
  expect(await screen.findByText(/Meeting with Raj, tomorrow at 5:00.*Shall I make it/)).toBeInTheDocument();
  expect(click).not.toHaveBeenCalled();
  await more("yes");
  expect(await screen.findByText(/gave the meeting file to your browser/)).toBeInTheDocument();
  expect(click).toHaveBeenCalledTimes(1);
  expect([s.ask.mock.calls, s.command.mock.calls]).toEqual([[], []]);
  click.mockRestore();
});
it("says all quiet only after everything was read", async () => {
  app({ sites: async () => Promise.reject(new Error("x")) });
  expect(await screen.findByText("I could not check your sites.")).toBeInTheDocument();
  expect(screen.queryByText(/All quiet/)).toBeNull();
});

describe("from a phone", () => {
  it("uses the server only when this device has no computer of its own, and only for what is allowed", async () => {
    const order = vi.fn(async (op: string) => (op === "sites" ? { sites: [] } : op === "computer" ? { say: "Locked." } : {}));
    const local = Object.fromEntries(["health", "sites", "checkSites", "projects", "startBuild", "getJob", "cancel", "computer", "computerDo", "day", "projectPicture", "addSite", "removeSite", "openProject", "undoProject", "askScreen", "typeText", "draftMail"].map((n) => [n, vi.fn(async () => "here")])) as unknown as LocalAgentApi;
    const a = withRemote(local, { remote: { online: async () => true, order } } as never);
    act(() => setRemote(true));
    expect(await a.sites!()).toBe("here"); // the own computer goes first
    sessionStorage.clear();
    expect(await a.sites!()).toEqual([]);
    expect(await a.computerDo!("lock", "", false)).toEqual({ say: "Locked." });
    for (const f of [() => a.askScreen!("x", true), () => a.typeText!("x", "word", true), () => a.openProject!("x"), () => a.addSite!("x", "y")]) await expect(f()).rejects.toMatchObject({ code: "not_from_phone" });
    act(() => setRemote(false));
    expect(await a.sites!()).toBe("here");
  });
  it("shows the board on a phone when the computer is connected, and says why it refuses", async () => {
    sessionStorage.clear();
    localStorage.clear();
    const order = vi.fn(async () => {
      throw new ApiError({ status: 403, code: "not_you", message: 'write "phone": ["u-admin"] into chat.json' });
    });
    renderApp({ email: admin, api: (b: Api) => ({ ...b, ai: { ...b.ai, security: async () => CALM, remote: { online: async () => true, order } }, local: withRemote(b.local!, { ...b.ai, remote: { online: async () => true, order } }) }) });
    expect(await screen.findByRole("button", { name: "Web site" })).toBeInTheDocument();
    await type("are my sites up");
    expect(await screen.findByText(/into chat\.json/)).toBeInTheDocument();
  });
});
