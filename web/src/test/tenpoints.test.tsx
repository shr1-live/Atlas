import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type AskResponse, type LocalAgentApi, type LocalJobEvent } from "../api";
import { backCodeJob, getCodeJob, resetCodeJobs, startCodeJob } from "../lib/codeJobs";
import { isOrder } from "../lib/order";
import { spokenAnswer, talkCommand } from "../lib/talk";
import { closeTalk } from "../lib/talkState";
import { renderApp } from "./utils";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("atlas.local.url", "http://127.0.0.1:8787");
  sessionStorage.setItem("atlas.local.token", "t".repeat(20));
});
afterEach(() => (act(() => closeTalk()), resetCodeJobs()));
const app = (over: Partial<LocalAgentApi> = {}, ai: Partial<Api["ai"]> = {}) => renderApp({ email: "admin@example.com", api: (b: Api) => ({ ...b, ai: { ...b.ai, ...ai }, local: { ...b.local!, sites: async () => [], ...over } }) });
async function hub(tab: string, over: Partial<LocalAgentApi> = {}) {
  app(over);
  await userEvent.click(await screen.findByRole("button", { name: "Everything Atlas can do" }));
  const box = await screen.findByRole("dialog", { name: "Everything Atlas can do" });
  await userEvent.click(within(box).getByRole("tab", { name: tab }));
  return within(box);
}

describe("orders", () => {
  it.each([
    ["look up the newest React version", { do: "lookup", text: "the newest React version" }],
    ["Atlas, what is the newest Python version on the internet?", { do: "lookup", text: "what is the newest Python version" }],
    ["find out who won the match on the web", { do: "lookup", text: "who won the match" }],
    ["ask my database how many orders came in today", { do: "database", text: "how many orders came in today" }],
    ["any new mails?", { do: "account", text: "gmail" }],
    ["show me my jira tasks", { do: "account", text: "jira" }],
    ["is the deploy done", { do: "account", text: "deploys" }],
    ["back up the database", { do: "backup" }],
    ["show me the log", { do: "hub", tab: "log" }],
    ["search online for a cheap flight to Goa on the web", { do: "lookup", text: "online for a cheap flight to Goa" }],
    ["How many orders came in this week in my database?", { do: "database", text: "How many orders came in this week" }],
    ["Ask our db how many users signed up", { do: "database", text: "how many users signed up" }],
    ["Search my database for customers named Raj", { do: "database", text: "customers named Raj" }],
    ["Check my emails from Raj", { do: "account", text: "gmail" }],
    ["Do I have a mail from Priya about my salary?", { do: "account", text: "gmail" }],
    ["Read my last mail", { do: "account", text: "gmail" }],
    ["open my accounts", { do: "hub", tab: "accounts" }],
  ])("%s", (said, want) => {
    expect(talkCommand(said)).toEqual(want);
    expect(isOrder(said, [], "u")).toBe(true);
  });
  it.each(["look up the travel policy", "look up my leave balance", "What does the policy say about mail?", "Can I work online?", "how do I check my mail abroad", "what is the backup policy", "is online training paid", "search the web for shoes",
    "What does the policy say about posting on the internet?", "What does the travel policy say about booking hotels online?", "Am I allowed to share customer data on the web?", "How do I submit my expenses online?", "Where can I request leave online?", "Are the payslips online?",
    "Look up the notice period", "look up the hotel limit in London", "look up the vacation days", "look up the dress code", "look up our security guidelines", "look up who approves expenses", "look up Raj's salary",
    "Check the database backup policy", "Check the database retention rules", "Query the database policy", "What does the policy say about backups?", "make a copy", "create a copy", "new email", "are there any rules about mails"])("a question about documents stays one: %s", (said) =>
    expect(["lookup", "database", "account", "backup"]).not.toContain(talkCommand(said)?.do),
  );
});

describe("private sentences stay what they were", () => {
  it.each([
    ["Remind me to look up flights to Goa on the internet", "remind"],
    ["Remember that I sold the car on the internet", "remember"],
    ["Write an email to Raj about the salary list we found on the internet", "mail"],
    ["Send a mail to Priya that her medical file is on the internet", "mail"],
    ["Write an email to Raj that the numbers are in my database", "mail"],
    ["Remind me to back up the database", "remind"],
  ])("%s", (said, kind) => expect(talkCommand(said)?.do).toBe(kind));
  it("a doubt of the second model is said aloud", () => expect(spokenAnswer({ request_id: "r", answer: "It is 5 [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [], second: { provider: "x", verdict: "doubts" } })).toContain("I am not sure"));
});

describe("accounts", () => {
  it("reads an account, asks the database, and makes a copy", async () => {
    const box = await hub("Accounts", {
      accounts: async () => [{ id: "jira", name: "Jira", on: true }, { id: "gmail", name: "Gmail", on: false }, { id: "database", name: "Database", on: true }],
      readAccount: async () => ({ say: "1 open task for you in Jira.", rows: [{ title: "SHOP-7: Cart", note: "To do", url: "https://t.atlassian.net/browse/SHOP-7" }, { title: "bad link", note: "", url: "javascript:alert(1)" }] }),
      askDatabase: async (q) => ({ say: "1 row.", sql: `SELECT 1 /* ${q} */`, columns: ["city"], table: [["<b>Pune</b>"]] }),
      backups: async () => ({ on: false, trouble: "", folder: "Atlas Backups", busy: false, keep: 14, connected: true, files: [] }),
      backupNow: async () => {
        throw new ApiError({ status: 502, code: "dump", message: "The backup did not work: server version mismatch" });
      },
    });
    expect(await box.findByRole("link", { name: "Connect Gmail" })).toHaveAttribute("href", "http://127.0.0.1:8787/setup");
    await userEvent.click(box.getByRole("button", { name: "Read Jira" }));
    expect(await box.findByRole("link", { name: "SHOP-7: Cart" })).toBeInTheDocument();
    expect(box.queryByRole("link", { name: "bad link" })).toBeNull();
    await userEvent.type(box.getByLabelText("Your question"), "Which city?");
    await userEvent.click(box.getByRole("button", { name: "Ask" }));
    expect(await box.findByRole("cell", { name: "<b>Pune</b>" })).toBeInTheDocument();
    await userEvent.click(box.getByRole("button", { name: "Make a copy now" }));
    expect(await box.findByRole("alert")).toHaveTextContent("version mismatch");
  });
});

describe("the log", () => {
  it("takes a pull request back only after a second click", async () => {
    const undoPr = vi.fn(async () => ({ say: "It was merged already, so I opened a pull request that takes it back.", url: "https://github.com/you/shop/pull/13" }));
    const box = await hub("Log", { undoPr, log: async () => [{ at: 1, what: "Pull request opened", detail: "you/shop: Fix", by: "self-repair", ok: true, url: "https://github.com/you/shop/pull/12" }, { at: 1, what: "Computer", detail: "lock", by: "phone", ok: false }] });
    expect(await box.findByText(/asked from a phone, did not work/)).toBeInTheDocument();
    await userEvent.click(box.getByRole("button", { name: "Take back: you/shop: Fix" }));
    expect(undoPr).not.toHaveBeenCalled();
    await userEvent.click(box.getByRole("button", { name: "Yes, take it back" }));
    expect(undoPr).toHaveBeenCalledWith("https://github.com/you/shop/pull/12");
    expect(await box.findByRole("link", { name: "Open it" })).toHaveAttribute("href", "https://github.com/you/shop/pull/13");
  });
  it("an older Atlas Fixer says so", async () => expect(await (await hub("Log", { log: undefined })).findByRole("alert")).toHaveTextContent("too old"));
});

describe("how Atlas works", () => {
  it("saves both choices", async () => {
    const setWork = vi.fn(async (web: boolean, sandbox: "auto" | "on" | "off") => ({ web, sandbox, docker: true }));
    const box = await hub("Health", { setWork });
    await userEvent.click(await box.findByRole("checkbox", { name: /Look things up/ }));
    await waitFor(() => expect(setWork).toHaveBeenCalledWith(false, "auto"));
    await userEvent.selectOptions(box.getByRole("combobox", { name: /Tests of your projects/ }), "on");
    await waitFor(() => expect(setWork).toHaveBeenLastCalledWith(false, "on"));
  });
});

describe("an answer", () => {
  const RESP: AskResponse = { request_id: "r", answer: "It is 540 euro [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Hotels", excerpt: "180 euro per night", similarity: 0.9 }], generation: { provider: "gemini", model: "m", tokens_out: 5, tokens_per_s: 1, seconds: 1 } } as AskResponse;
  async function ask(extra: Partial<AskResponse>) {
    const askStream = vi.fn(async () => ({ ...RESP, ...extra }));
    app({}, { askStream } as unknown as Partial<Api["ai"]>);
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How much is a hotel for 3 nights?{Enter}");
    await screen.findByText(/540 euro/);
    return askStream;
  }
  it("shows the calculation, and regenerate asks for a new one", async () => {
    const f = await ask({ calculations: ["3 \u00d7 180 = 540"], second: { provider: "claude", verdict: "agrees" }, reused: true });
    expect(await screen.findByText("3 \u00d7 180 = 540")).toBeInTheDocument();
    expect(screen.getByText(/A second model checked it. Kept from an earlier question/)).toBeInTheDocument();
    expect((f.mock.calls[0] as unknown as [string, { fresh?: boolean }])[1].fresh).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect((f.mock.calls[1] as unknown as [string, { fresh?: boolean }])[1].fresh).toBe(true));
  });
  it("says when the second model does not agree, and nothing when it was not checked", async () => {
    await ask({ second: { provider: "claude", verdict: "doubts" } });
    expect(await screen.findByText(/Not sure: a second AI model does not agree/)).toBeInTheDocument();
    expect(screen.queryByText(/second model checked/)).toBeNull();
  });
  it("a general answer says so, and only the next question carries it along", async () => {
    const f = await ask({ generator: "general", sources: [], cited: 0, answer: "It is 540 euro" });
    expect(await screen.findByText(/General answer, not from your documents/)).toBeInTheDocument();
    expect(screen.queryByText("Sources")).toBeNull();
    const sent = (n: number) => (f.mock.calls[n] as unknown as [string, { general?: boolean; previousAnswer?: string }])[1];
    expect(sent(0).general).toBe(true);
    expect(sent(0).previousAnswer).toBeUndefined();
    await userEvent.type(screen.getByLabelText("Ask about your documents"), "Make it shorter{Enter}");
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    expect(sent(1).previousAnswer).toBe("It is 540 euro");
  });
  it("an answer from a document is not carried along, and has no general label", async () => {
    const f = await ask({});
    expect(screen.queryByText(/General answer/)).toBeNull();
    await userEvent.type(screen.getByLabelText("Ask about your documents"), "Make it shorter{Enter}");
    await waitFor(() => expect(f).toHaveBeenCalledTimes(2));
    expect((f.mock.calls[1] as unknown as [string, { previousAnswer?: string }])[1].previousAnswer).toBeUndefined();
  });
  it("the voice says that it is general, and that the key was refused", () => {
    expect(spokenAnswer({ ...RESP, generator: "general", sources: [], answer: "Docker runs programs in containers." })).toContain("not from your documents");
    expect(spokenAnswer({ ...RESP, refused: true, answer: "", reason: "no_evidence", sources: [], fallback_reason: "key_rejected" })).toContain("key was refused");
    expect(spokenAnswer({ ...RESP, refused: true, answer: "", reason: "no_evidence", sources: [] })).not.toContain("key was refused");
  });
});

describe("a code job", () => {
  it("shows what it read, and goes one step back", async () => {
    let on!: (e: LocalJobEvent) => void;
    const api = { local: { startJob: async () => ({ id: "r1" }), cancel: async () => {}, streamEvents: (_: string, f: typeof on, o: { signal: AbortSignal }) => ((on = f), new Promise<void>((r) => o.signal.addEventListener("abort", () => r()))), jobBack: vi.fn(async () => (on({ type: "awaiting_approval", branch: "b", files: ["a"], back: false }), "the first version")) } } as unknown as Api;
    const id = startCodeJob(api, { task: "x", repo: "https://github.com/a/b", engine: "auto", base_branch: null, task_ref: null, trust_repo: true }, { updateTask: false, onSettled: () => {} });
    await waitFor(() => expect(on).toBeDefined());
    on({ type: "page", url: "https://react.dev/x" });
    on({ type: "page", url: "javascript:x" });
    on({ type: "page", search: "words" });
    on({ type: "awaiting_approval", branch: "b", files: ["a"], back: true, where: "sandbox" });
    expect(getCodeJob(id)).toMatchObject({ pages: ["https://react.dev/x"], boxed: true, approval: { back: true } });
    await expect(backCodeJob(id)).resolves.toBe("the first version");
    expect(getCodeJob(id)?.approval?.back).toBe(false);
  });
  it.each([
    [{ kind: "code", small_first: false, known: true, jobs: 4, low: 0.1, usual: 0.2, high: 0.9, s: 120, left: 1.5 }, /about \$0.20 \(\$0.10 to \$0.90\) and 2 min of AI time.*\$1.50 is left/],
    [{ kind: "small", small_first: true, known: false, jobs: 0, left: null }, /not known yet.*small model goes first/],
  ])("tells the cost before it starts", async (e, words) => {
    app({ estimate: async () => e as never });
    await userEvent.click(await screen.findByRole("button", { name: "Code" }));
    await userEvent.type(screen.getByLabelText("Describe the code task"), "fix the login");
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});
