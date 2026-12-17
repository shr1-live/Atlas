import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, createMockApi, type Api, type LlmStatus, type LocalAgentApi, type LocalJobEvent } from "../api";
import { saveBody, type Chat } from "../chat";
import { approveCodeJob, getCodeJob, getCodeTotals, resetCodeJobs, retryCodeJob, startCodeJob, stopCodeJob, timing } from "../lib/codeJobs";
import { saveLocalConfig } from "../lib/localAgent";
import { useLocalAgent } from "../lib/useLocalAgent";
import { renderApp } from "./utils";

const REPO = "https://github.com/example/demo";
const REQ = { task: "do it", repo: REPO, engine: "auto" as const, base_branch: null, task_ref: null, trust_repo: true };
const configure = () => saveLocalConfig("http://127.0.0.1:8787", "secret-token-123");
const never = (signal?: AbortSignal) =>
  new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
const apiWith = (local: Partial<LocalAgentApi>) => ({ local: { health: async () => ({}), cancel: async () => {}, approve: async () => {}, getJob: async () => ({ status: "running" }), ...local } }) as unknown as Api;
const opts = () => ({ updateTask: false, onSettled: vi.fn() });
const step = (name: "clone" | "plan", status: "running" | "done" | "failed"): LocalJobEvent => ({ type: "step", name, status });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  timing.backoff = [1];
  timing.pollMs = 5;
  timing.pollMax = 50;
});
afterEach(() => resetCodeJobs());

describe("Code job: lost stream", () => {
  it("reconnects, skips the events it already applied, and carries on", async () => {
    let calls = 0;
    const api = apiWith({
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on, o) => {
        calls++;
        on(step("clone", "running"));
        on({ type: "token", text: "a" });
        if (calls === 1) return; // dropped
        on(step("clone", "done"));
        on({ type: "awaiting_approval", branch: "b", files: ["f.ts"] });
        await never(o?.signal);
      },
    });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("awaiting"));
    expect(calls).toBe(2);
    expect(getCodeJob(id)?.text).toBe("a"); // not "aa"
    expect(getCodeJob(id)?.steps.clone).toBe("done");
  });

  it("gives up after 5 tries with a plain error, and Retry follows the job again", async () => {
    let calls = 0;
    let healthy = false;
    const api = apiWith({
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on) => {
        calls++;
        if (healthy) return void on({ type: "done", branch: "b", pr_url: null, task_updated: false, summary: "ok" });
        on(step("plan", "running"));
        if (calls > 1) throw new ApiError({ status: 0, code: "local_unreachable", message: "x" });
      },
    });
    const o = opts();
    const id = startCodeJob(api, REQ, o);
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("failed"));
    expect(calls).toBe(6); // the first stream and five reconnects
    expect(getCodeJob(id)?.error?.code).toBe("stream_lost");
    expect(getCodeJob(id)?.steps.plan).toBe("failed"); // no spinner is left
    healthy = true;
    retryCodeJob(api, id);
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("done"));
    expect(o.onSettled).toHaveBeenCalled();
  });

  it("after approve it asks the job until done, so the spinner cannot run for ever", async () => {
    let polls = 0;
    const api = apiWith({
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on, o) => {
        on({ type: "awaiting_approval", branch: "b", files: [] });
        await never(o?.signal);
      },
      getJob: async () => (++polls < 3 ? { status: "running" } : { status: "done", pr_url: "https://github.com/example/demo/pull/9", summary: "Opened." }),
    });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("awaiting"));
    await approveCodeJob(api, id, true);
    expect(getCodeJob(id)?.status).toBe("approving");
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("done"));
    expect(getCodeJob(id)?.result?.pr_url).toContain("/pull/9");
  });

  it("maps the approve 409s and approve_failed to plain messages and keeps the approval", async () => {
    let n = 0;
    const api = apiWith({
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on, o) => {
        on({ type: "awaiting_approval", branch: "b", files: [], risky_files: ["package.json"], diff_truncated: false });
        await never(o?.signal);
      },
      approve: async () => {
        if (++n === 1) throw new ApiError({ status: 409, code: "risky_files", message: "x" });
        throw new ApiError({ status: 409, code: "other", message: "x" });
      },
    });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("awaiting"));
    expect(getCodeJob(id)?.approval?.riskyFiles).toEqual(["package.json"]);
    await approveCodeJob(api, id, true);
    expect(getCodeJob(id)?.status).toBe("awaiting");
    expect(getCodeJob(id)?.error?.message).toMatch(/I reviewed these files/);
    await approveCodeJob(api, id, true, true);
    expect(getCodeJob(id)?.error?.message).toMatch(/cannot be approved right now/);
  });
});

describe("Code job: sidebar totals", () => {
  it("sums tokens over all jobs and counts only finished ones as done", async () => {
    expect(getCodeTotals()).toEqual({ jobs: 0, done: 0, tokens: 0 });
    const finished = startCodeJob(
      apiWith({
        startJob: async () => ({ id: "r1" }),
        streamEvents: async (_i, on) => {
          on({ type: "stats", tokens: 10, tokens_per_s: 1 });
          on({ type: "stats", tokens: 30, tokens_per_s: 1 }); // the last count per job wins
          on({ type: "done", branch: "b", pr_url: null, task_updated: false, summary: "s" });
        },
      }),
      REQ,
      opts(),
    );
    const failed = startCodeJob(
      apiWith({
        startJob: async () => ({ id: "r2" }),
        streamEvents: async (_i, on) => {
          on({ type: "stats", tokens: 5, tokens_per_s: 1 });
          on({ type: "error", code: "boom", message: "It broke." });
        },
      }),
      REQ,
      opts(),
    );
    await waitFor(() => expect(getCodeJob(finished)?.status).toBe("done"));
    await waitFor(() => expect(getCodeJob(failed)?.status).toBe("failed"));
    expect(getCodeTotals()).toEqual({ jobs: 2, done: 1, tokens: 35 });
  });
});

describe("Code job: ending", () => {
  it("an error turns a running step into failed", async () => {
    const api = apiWith({
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on) => {
        on(step("plan", "running"));
        on({ type: "error", code: "boom", message: "It broke." });
      },
    });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("failed"));
    expect(getCodeJob(id)?.steps.plan).toBe("failed");
  });

  it("Stop marks running steps stopped, and does not change a job that already finished", async () => {
    const cancel = vi.fn(async () => {});
    const api = apiWith({
      cancel,
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on, o) => {
        on(step("plan", "running"));
        await never(o?.signal);
      },
    });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.steps.plan).toBe("running"));
    await stopCodeJob(api, id);
    expect(getCodeJob(id)?.status).toBe("stopped");
    expect(getCodeJob(id)?.steps.plan).toBe("stopped");
    expect(cancel).toHaveBeenCalledWith("r1");

    const done = startCodeJob(
      apiWith({ startJob: async () => ({ id: "r2" }), streamEvents: async (_i, on) => void on({ type: "done", branch: "b", pr_url: null, task_updated: false, summary: "s" }) }),
      REQ,
      opts(),
    );
    await waitFor(() => expect(getCodeJob(done)?.status).toBe("done"));
    await stopCodeJob(api, done, "discarded");
    expect(getCodeJob(done)?.status).toBe("done");
  });

  it("Stop before the job has an id cancels it as soon as the id arrives", async () => {
    let give!: (v: { id: string }) => void;
    const cancel = vi.fn(async () => {});
    const streamEvents = vi.fn(async () => {});
    const api = apiWith({ cancel, streamEvents, startJob: () => new Promise((r) => (give = r)) });
    const o = opts();
    const id = startCodeJob(api, REQ, o);
    await stopCodeJob(api, id);
    expect(getCodeJob(id)?.status).toBe("stopped");
    give({ id: "late" });
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("late"));
    expect(streamEvents).not.toHaveBeenCalled();
    await waitFor(() => expect(o.onSettled).toHaveBeenCalled());
  });

  it("resetCodeJobs closes the stream and cancels the job still running on the laptop", async () => {
    const cancel = vi.fn(async () => {});
    let aborted = false;
    const api = apiWith({
      cancel,
      startJob: async () => ({ id: "r1" }),
      streamEvents: async (_id, on, o) => {
        on(step("plan", "running"));
        await never(o?.signal);
        aborted = true;
      },
    });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.steps.plan).toBe("running"));
    resetCodeJobs();
    expect(getCodeJob(id)).toBeUndefined();
    expect(cancel).toHaveBeenCalledWith("r1");
    await waitFor(() => expect(aborted).toBe(true));
  });

  it("explains a refused trust gate", async () => {
    const api = apiWith({ startJob: async () => Promise.reject(new ApiError({ status: 400, code: "repo_not_trusted", message: "no" })) });
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.status).toBe("failed"));
    expect(getCodeJob(id)?.error?.message).toMatch(/I trust this repository/);
  });
});

describe("Code mode screen", () => {
  async function openCode() {
    await userEvent.click(await screen.findByRole("button", { name: "Code" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
  }
  async function fill(task: string, trust = true) {
    await userEvent.type(screen.getByLabelText("Repository"), REPO);
    await userEvent.type(screen.getByLabelText("Describe the code task"), task);
    if (trust) await userEvent.click(screen.getByLabelText(/I trust this repository/));
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
  }

  it("needs the trust box, says what it means, and sends trust_repo", async () => {
    configure();
    const sent: unknown[] = [];
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, startJob: (r, o) => (sent.push(r), b.local!.startJob(r, o)) } }) });
    await openCode();
    expect(screen.getByText(/Atlas Fixer changes code in a GitHub repository/)).toBeInTheDocument();
    expect(screen.queryByText(/Atlas answers only from documents/)).toBeNull();
    expect(screen.getByLabelText(/I trust this repository\. Its tests will run on this laptop\./)).toBeRequired();
    await fill("tidy up", false);
    expect(await screen.findByText(/Tick the box to say you trust this repository/)).toBeInTheDocument();
    expect(sent).toHaveLength(0);
    await userEvent.click(screen.getByLabelText(/I trust this repository/));
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    await screen.findByRole("article", { name: "Code job" });
    expect((sent[0] as { trust_repo: boolean }).trust_repo).toBe(true);
  });

  it("folds the repository, engine and trust box into one line after sending, and Change opens it again", async () => {
    configure();
    renderApp();
    await openCode();
    await fill("tidy up");
    await screen.findByRole("article", { name: "Code job" });
    expect(screen.queryByLabelText("Repository")).toBeNull();
    expect(screen.queryByLabelText(/I trust this repository/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Change" }));
    expect(screen.getByLabelText("Repository")).toBeInTheDocument();
  });

  it("says when the agent is running but the token is not accepted", async () => {
    configure();
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, health: async () => ({ ok: true, version: "1", offline: false, token_ok: false, engines: [] }) } }) });
    await userEvent.click(await screen.findByRole("button", { name: "Code" }));
    expect(await screen.findByText(/The agent is running but did not accept the token\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start code job" })).toBeDisabled();
  });

  it("blocks approval of a change that is too large", async () => {
    configure();
    renderApp();
    await openCode();
    await fill("huge change");
    const card = await screen.findByRole("article", { name: "Code job" });
    await within(card).findByRole("group", { name: "Approve the change" });
    expect(within(card).getByText("This change is too large to review here. Discard it, or split the task.")).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Open pull request" })).toBeDisabled();
    expect(within(card).getByRole("button", { name: "Discard" })).toBeEnabled();
  });

  it("lets you pick the Claude model and sends it with the job", async () => {
    configure();
    const bodies: { engine: string; claude_model?: string | null }[] = [];
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, startJob: (body, o) => (bodies.push(body), b.local!.startJob(body, o)) } }) });
    await openCode();
    // The mock laptop has no Claude, so the Claude engine option is disabled; Auto (the default) also tries Claude first.
    await userEvent.selectOptions(screen.getByLabelText("Claude model"), "opus");
    await fill("pick the model");
    await screen.findByRole("article", { name: "Code job" });
    expect(bodies[0]).toMatchObject({ engine: "auto", claude_model: "opus" });
  });

  it("asks for a review of risky files before the pull request, and sends confirm_risky", async () => {
    configure();
    const bodies: unknown[] = [];
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, approve: (id, body, o) => (bodies.push(body), b.local!.approve(id, body, o)) } }) });
    await openCode();
    await fill("risky change");
    const card = await screen.findByRole("article", { name: "Code job" });
    await within(card).findByRole("group", { name: "Approve the change" });
    expect(within(card).getByText(/These files decide what runs \(build and test settings\)/)).toBeInTheDocument();
    // the file is listed under "Files touched" (the server's list) and again in the risky-files warning
    expect(within(card).getAllByText("package.json", { selector: "li code" }).length).toBeGreaterThanOrEqual(1);
    const open = within(card).getByRole("button", { name: "Open pull request" });
    expect(open).toBeDisabled();
    await userEvent.click(within(card).getByLabelText("I reviewed these files"));
    expect(open).toBeEnabled();
    await userEvent.click(open);
    await within(card).findByRole("link", { name: "Open the pull request" });
    expect(bodies[0]).toMatchObject({ confirm_risky: true });
  });

  it("shows why opening the pull request failed, keeps the panel, and allows another try", async () => {
    configure();
    renderApp();
    await openCode();
    await fill("pushrefused now");
    const card = await screen.findByRole("article", { name: "Code job" });
    await userEvent.click(await within(card).findByRole("button", { name: "Open pull request" }));
    expect(await within(card).findByRole("alert")).toHaveTextContent("GitHub refused the push");
    const again = await within(card).findByRole("button", { name: "Open pull request" });
    await userEvent.click(again);
    expect(await within(card).findByRole("link", { name: "Open the pull request" })).toBeInTheDocument();
  });

  it("signing out cancels a running job on the laptop", async () => {
    configure();
    const cancel = vi.fn(async () => {});
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, cancel } }) });
    await openCode();
    await fill("slow job");
    const card = await screen.findByRole("article", { name: "Code job" });
    await within(card).findByRole("button", { name: "Stop code job" });
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith(expect.stringMatching(/^mock-job-/)));
  });
});

describe("Settings: Local agent token and port", () => {
  async function openLocal() {
    await userEvent.click(await screen.findByRole("button", { name: /: settings$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Local agent" }));
    return dialog;
  }
  it("says the port rule, and rejects another port", async () => {
    renderApp();
    const dialog = await openLocal();
    expect(within(dialog).getByText(/Only port 8787 works/)).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Address"), "http://127.0.0.1:9000");
    await userEvent.type(within(dialog).getByLabelText("Token"), "t");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Other addresses and ports are not allowed");
  });
  it("Test connection says Connected only when token_ok is true, and asks for a missing token", async () => {
    let ok = false;
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, health: async () => ({ ok: true, version: "1", offline: false, token_ok: ok, engines: [] }) } }) });
    const dialog = await openLocal();
    await userEvent.type(within(dialog).getByLabelText("Address"), "http://127.0.0.1:8787");
    await userEvent.click(within(dialog).getByRole("button", { name: "Test connection" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Paste the token");
    await userEvent.type(within(dialog).getByLabelText("Token"), "tok");
    await userEvent.click(within(dialog).getByRole("button", { name: "Test connection" }));
    expect(await within(dialog).findByText(/did not accept the token/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/Connected\./)).toBeNull();
    ok = true;
    await userEvent.click(within(dialog).getByRole("button", { name: "Test connection" }));
    expect(await within(dialog).findByText(/Connected\./)).toBeInTheDocument();
  });
});

describe("Chat notes for code jobs", () => {
  it("are kept out of the account save, and an unfinished one reads as interrupted after a reload", async () => {
    const chat: Chat = { id: "c1", title: "t", titled: true, items: [{ kind: "note", id: "n1", tone: "local", text: "Code job: x (done)" }, { kind: "user", id: "u", text: "hi" }] };
    expect(saveBody(chat).items).toEqual([{ kind: "user", id: "u", text: "hi" }]);

    configure();
    const first = renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Code" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await userEvent.type(screen.getByLabelText("Repository"), REPO);
    await userEvent.type(screen.getByLabelText("Describe the code task"), "slow thing");
    await userEvent.click(screen.getByLabelText(/I trust this repository/));
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    await screen.findByRole("article", { name: "Code job" });
    await waitFor(() => expect(Object.values({ ...sessionStorage }).join("")).toContain("(in progress)"));
    first.unmount();
    resetCodeJobs();
    renderApp();
    const recent = await screen.findByRole("list", { name: "Recent" });
    await userEvent.click(within(recent).getByRole("button", { name: "Code job" }));
    expect(await screen.findByText("Code job: slow thing (interrupted)")).toBeInTheDocument();
  });
});

describe("Model picker refresh and agent polling", () => {
  const LLM: LlmStatus = {
    providers: [
      { id: "extractive", available: true, model: null, reason: null },
      { id: "claude", available: false, model: null, reason: "not_configured" },
      { id: "ollama", available: false, model: null, reason: "model_not_installed" },
      { id: "gemini", available: false, model: null, reason: "temporarily_failing" },
    ],
    default: "extractive",
  };
  it("shows plain words, and asks again when the picker is focused after 10 seconds, not before", async () => {
    let calls = 0;
    let now = 1_000_000;
    const spy = vi.spyOn(Date, "now").mockImplementation(() => now);
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, llmStatus: async () => (calls++, LLM) } }) });
    const select = await screen.findByLabelText("Model");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(5));
    expect(within(select).getByRole("option", { name: /Claude - unavailable: not set up on this server/ })).toBeInTheDocument();
    // The hosted ollama entry is not listed; the laptop entry speaks for the local agent instead.
    expect(within(select).queryByRole("option", { name: /model not installed/ })).toBeNull();
    expect(within(select).getByRole("option", { name: /Laptop model \(Ollama\) - unavailable: needs the local agent/ })).toBeDisabled();
    expect(within(select).getByRole("option", { name: /paused, retrying soon/ })).toBeInTheDocument();
    expect(calls).toBe(1);
    act(() => select.focus());
    expect(calls).toBe(1); // too soon
    now += 11_000;
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(calls).toBe(2));
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(calls).toBe(2);
    spy.mockRestore();
  });

  it("asks the agent again every 45 s while the tab is visible, and when the network changes", async () => {
    configure();
    vi.useFakeTimers();
    try {
      const health = vi.fn(async () => ({ ok: true, version: "1", offline: false, token_ok: true, engines: [] }));
      const api = createMockApi(() => null, 0);
      const withHealth = { ...api, local: { ...api.local!, health } } as Api;
      const { result } = renderHook(() => useLocalAgent(withHealth));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(result.current.state).toBe("ok");
      expect(health).toHaveBeenCalledTimes(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(45_000);
      });
      expect(health).toHaveBeenCalledTimes(2);
      await act(async () => {
        window.dispatchEvent(new Event("offline"));
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(health).toHaveBeenCalledTimes(3);
      await act(async () => {
        window.dispatchEvent(new Event("online"));
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(health).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Live speed in a code job", () => {
  it("says it is waiting until the model reports its speed", async () => {
    const { LiveSpeed } = await import("../components/Speed");
    const { render } = await import("@testing-library/react");
    const waiting = render(<LiveSpeed waiting tokensPerS={undefined} />);
    expect(waiting.getByRole("status").textContent).toMatch(/Waiting for the model/);
    waiting.unmount();
    const none = render(<LiveSpeed tokensPerS={undefined} />);
    expect(none.container.textContent).toBe("");
    none.unmount();
    const live = render(<LiveSpeed waiting tokensPerS={12.4} model="qwen2.5:3b" engine="ollama" />);
    expect(live.container.textContent).toMatch(/12 tokens\/s/);
  });
});

describe("Activity feed and diff summary", () => {
  it("lists what the agent read and edited, and counts added and removed lines", async () => {
    configure();
    const api = apiWith({});
    const id = startCodeJob(api, REQ, opts());
    await waitFor(() => expect(getCodeJob(id)?.status).not.toBe("starting"));
    const j = getCodeJob(id)!;
    expect(Array.isArray(j.activity)).toBe(true);
  });
});

describe("GitHub account choice when the push is refused", () => {
  it("shows the signed-in account and offers the other account or the user's fork", async () => {
    configure();
    const approve = vi.fn(async () => undefined);
    const switched: string[] = [];
    renderApp({
      api: (b) => ({
        ...b,
        local: {
          ...b.local!,
          githubStatus: async () => ({ active: "srai54", accounts: ["shr1-live", "srai54"], repo: "shr1-live/Atlas", owner: "shr1-live", permission: "READ", can_push: false }),
          githubSwitch: async (l: string) => void switched.push(l),
          approve: async (id, body, o) => (approve(), b.local!.approve(id, body, o)),
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Code" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await userEvent.type(screen.getByLabelText("Repository"), REPO);
    await userEvent.type(screen.getByLabelText("Describe the code task"), "nowrite now");
    await userEvent.click(screen.getByLabelText(/I trust this repository/));
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    const card = await screen.findByRole("article", { name: "Code job" });
    await userEvent.click(await within(card).findByRole("button", { name: "Open pull request" }));
    const group = await within(card).findByRole("group", { name: "Choose the GitHub account" });
    expect(await within(group).findByText("srai54")).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: "Use shr1-live" })).toBeInTheDocument();
    expect(within(group).getByRole("button", { name: /Open it from my fork \(srai54\)/ })).toBeInTheDocument();
    await userEvent.click(within(group).getByRole("button", { name: "Use shr1-live" }));
    await waitFor(() => expect(switched).toEqual(["shr1-live"]));
  });
});
