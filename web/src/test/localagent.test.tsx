import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRealApi, type AskResponse, type AskStreamEvent, type LlmStatus } from "../api";
import { createLocalAgent } from "../api/local";
import { saveBody, type Chat } from "../chat";
import { resetCodeJobs } from "../lib/codeJobs";
import { normalizeLocalUrl, normalizeRepo, saveLocalConfig } from "../lib/localAgent";
import { renderApp } from "./utils";

const REPO = "https://github.com/example/demo";

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => resetCodeJobs());

const configure = () => saveLocalConfig("http://127.0.0.1:8787", "secret-token-123");

async function openCode() {
  await userEvent.click(await screen.findByRole("button", { name: "Code" }));
}
async function fillJob(task: string) {
  await userEvent.type(screen.getByLabelText("Repository"), REPO);
  await userEvent.type(screen.getByLabelText("Describe the code task"), task);
  await userEvent.click(screen.getByLabelText(/I trust this repository/));
}

describe("Composer mode switch", () => {
  it("switches between Documents and Code with the keyboard, and remembers the choice for the tab", async () => {
    const first = renderApp();
    const docs = await screen.findByRole("button", { name: "Documents" });
    const codeBtn = screen.getByRole("button", { name: "Code" });
    expect(docs).toHaveAttribute("aria-pressed", "true");
    expect(codeBtn).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByLabelText("Repository")).toBeNull();
    codeBtn.focus();
    await userEvent.keyboard("{Enter}");
    expect(codeBtn).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Repository")).toBeInTheDocument();
    expect(screen.getByLabelText("Engine")).toBeInTheDocument();
    expect(screen.getByLabelText("Update my task list")).toBeInTheDocument();
    expect(sessionStorage.getItem("atlas.mode")).toBe("code");
    first.unmount();
    renderApp();
    expect(await screen.findByRole("button", { name: "Code" })).toHaveAttribute("aria-pressed", "true");
  });

  it("typing @atlas at the start switches to Code mode and shows a chip", async () => {
    renderApp();
    const box = await screen.findByLabelText("Ask about your documents");
    await userEvent.type(box, "@atlas fix the bug");
    expect(await screen.findByRole("button", { name: "Code" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("@atlas")).toBeInTheDocument();
    expect(screen.getByLabelText("Describe the code task")).toHaveValue("fix the bug");
  });

  it("says Code mode needs Atlas Fixer when it is not set up, disables sending, and links to Settings", async () => {
    renderApp();
    await openCode();
    expect(screen.getByText(/needs Atlas Fixer on your laptop/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start code job" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Open Settings to add it" }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("tab", { name: "Local agent", selected: true })).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Address")).toBeInTheDocument();
  });

  it("explains when the agent does not answer", async () => {
    configure();
    renderApp({ api: (b) => ({ ...b, local: { ...b.local!, health: async () => Promise.reject(new Error("down")) } }) });
    await openCode();
    expect(await screen.findByText(/Atlas Fixer did not answer\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start code job" })).toBeDisabled();
  });
});

describe("Code job", () => {
  it("runs to approval, shows files, tests and a coloured diff with + and - kept, then links to the pull request", async () => {
    configure();
    renderApp();
    await openCode();
    await screen.findByRole("button", { name: "Start code job" }).then((b) => waitFor(() => expect(b).toBeEnabled()));
    await userEvent.selectOptions(screen.getByLabelText("Update my task list"), "tasks_md");
    await fillJob("make the greeting friendlier");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));

    const card = await screen.findByRole("article", { name: "Code job" });
    expect(within(card).getByRole("list", { name: "Steps" })).toBeInTheDocument();
    const approve = await within(card).findByRole("group", { name: "Approve the change" });
    expect(approve).toHaveTextContent("atlas-fixer/greeting");
    expect(approve).toHaveTextContent("Open pull request");
    expect(within(card).getByText("Files touched")).toBeInTheDocument();
    expect(within(card).getByText("src/greeting.ts")).toBeInTheDocument();
    expect(within(card).getByText("Tests passed")).toBeInTheDocument();
    expect(within(card).getByText(/Tests\s+3 passed \(3\)/)).toBeInTheDocument();
    const diff = within(card).getByLabelText("Diff of the changes");
    const add = within(diff).getByText(/^\+\s+return `Hello/);
    const del = within(diff).getByText(/^-\s+return 'Hello '/);
    expect(add).toHaveClass("diff-add");
    expect(del).toHaveClass("diff-del");

    await userEvent.click(within(card).getByRole("button", { name: "Open pull request" }));
    const link = await within(card).findByRole("link", { name: "Open the pull request" });
    expect(link).toHaveAttribute("href", "https://github.com/example/demo/pull/7");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(card).getByText("Task list updated")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Open pull request" })).toBeNull();
  });

  it("Discard pushes nothing", async () => {
    configure();
    renderApp();
    await openCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await fillJob("tidy up");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    const card = await screen.findByRole("article", { name: "Code job" });
    await userEvent.click(await within(card).findByRole("button", { name: "Discard" }));
    expect(await within(card).findByText("Discarded. Nothing was pushed.")).toBeInTheDocument();
    expect(within(card).queryByRole("link")).toBeNull();
  });

  it("Stop cancels a running job", async () => {
    configure();
    renderApp();
    await openCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await fillJob("slow job please");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    const card = await screen.findByRole("article", { name: "Code job" });
    await userEvent.click(await within(card).findByRole("button", { name: "Stop code job" }));
    expect(await within(card).findByText("Stopped. Nothing was pushed.")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Stop code job" })).toBeNull();
  });

  it("shows failed tests with their output as text, and offers no pull request", async () => {
    configure();
    renderApp({
      api: (b) => ({
        ...b,
        local: {
          ...b.local!,
          streamEvents: async (_id, on) => {
            on({ type: "step", name: "test", status: "running" });
            on({ type: "test", command: "npm test", passed: false, output_tail: "<img src=x onerror=alert(1)>\nFAIL one" });
            on({ type: "step", name: "test", status: "failed" });
            on({ type: "error", code: "tests_failed", message: "The tests failed, so nothing was pushed." });
          },
        },
      }),
    });
    await openCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await fillJob("break the tests");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    const card = await screen.findByRole("article", { name: "Code job" });
    expect(await within(card).findByText("Tests failed")).toBeInTheDocument();
    const out = within(card).getByLabelText("Test output");
    expect(out.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(out.querySelector("img")).toBeNull();
    expect(await within(card).findByRole("alert")).toHaveTextContent("The tests failed, so nothing was pushed.");
    expect(within(card).queryByRole("button", { name: "Open pull request" })).toBeNull();
  });

  it("does not link a pull request address that is not https", async () => {
    configure();
    renderApp({
      api: (b) => ({
        ...b,
        local: {
          ...b.local!,
          streamEvents: async (_id, on) => {
            on({ type: "done", branch: "b1", pr_url: "javascript:alert(1)", task_updated: false, summary: "Done." });
          },
        },
      }),
    });
    await openCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await fillJob("anything");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    const card = await screen.findByRole("article", { name: "Code job" });
    expect(await within(card).findByText(/No pull request was opened/)).toBeInTheDocument();
    expect(within(card).queryByRole("link")).toBeNull();
  });

  it("checks the repository address before starting", async () => {
    configure();
    renderApp();
    await openCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await userEvent.type(screen.getByLabelText("Repository"), "http://example.com/x");
    await userEvent.type(screen.getByLabelText("Describe the code task"), "do it");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    expect(await screen.findByText("Enter the repository as https://github.com/owner/name.")).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Code job" })).toBeNull();
  });

  it("keeps code jobs out of the account chats, and only a summary line in the tab", async () => {
    configure();
    renderApp();
    await openCode();
    await waitFor(() => expect(screen.getByRole("button", { name: "Start code job" })).toBeEnabled());
    await fillJob("rename the greeting");
    await userEvent.click(screen.getByRole("button", { name: "Start code job" }));
    const card = await screen.findByRole("article", { name: "Code job" });
    await within(card).findByRole("button", { name: "Discard" });
    await userEvent.click(within(card).getByRole("button", { name: "Discard" }));
    await within(card).findByText("Discarded. Nothing was pushed.");
    await waitFor(() => {
      const keys = Object.keys(sessionStorage).filter((k) => k.startsWith("atlas-chats:"));
      expect(keys.length).toBe(1);
      const raw = sessionStorage.getItem(keys[0])!;
      expect(raw).toContain("Code job: rename the greeting (discarded)");
      expect(raw).not.toContain("greeting.ts");
      expect(raw).not.toContain("code-job");
    });

    const chat: Chat = {
      id: "c1",
      title: "t",
      titled: true,
      items: [
        { kind: "user", id: "u1", text: "hi" },
        { kind: "code-job", id: "j1", jobId: "x", summary: "Code job: x" },
      ],
    };
    expect(saveBody(chat).items).toEqual([{ kind: "user", id: "u1", text: "hi" }]);
  });
});

describe("Settings: Local agent", () => {
  async function openLocal() {
    await userEvent.click(await screen.findByRole("button", { name: /: settings$/ }));
    const dialog = await screen.findByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Local agent" }));
    return dialog;
  }

  it("rejects an address that is not on this computer, and keeps the token out of localStorage", async () => {
    renderApp();
    const dialog = await openLocal();
    const token = within(dialog).getByLabelText("Token");
    expect(token).toHaveAttribute("type", "password");
    for (const bad of ["https://evil.example.com", "http://192.168.1.5:8787", "http://127.0.0.1.evil.com:8787", "http://localhost@evil.com:8787"]) {
      await userEvent.clear(within(dialog).getByLabelText("Address"));
      await userEvent.type(within(dialog).getByLabelText("Address"), bad);
      await userEvent.clear(token);
      await userEvent.type(token, "abc");
      await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
      expect(await within(dialog).findByRole("alert")).toHaveTextContent("Use an address on this computer");
      expect(localStorage.getItem("atlas.local.url")).toBeNull();
    }
    await userEvent.clear(within(dialog).getByLabelText("Address"));
    await userEvent.type(within(dialog).getByLabelText("Address"), "http://localhost:8787");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText(/Saved\./)).toBeInTheDocument();
    expect(localStorage.getItem("atlas.local.url")).toBe("http://localhost:8787");
    expect(sessionStorage.getItem("atlas.local.token")).toBe("abc");
    expect(JSON.stringify({ ...localStorage })).not.toContain("abc");
  });

  it("Test connection shows the engines and models", async () => {
    renderApp();
    const dialog = await openLocal();
    await userEvent.type(within(dialog).getByLabelText("Address"), "http://127.0.0.1:8787");
    await userEvent.type(within(dialog).getByLabelText("Token"), "tok");
    await userEvent.click(within(dialog).getByRole("button", { name: "Test connection" }));
    expect(await within(dialog).findByText(/Connected\. Atlas Fixer version/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Laptop model \(Ollama\): available, model qwen2\.5-coder:7b/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Claude: not available/)).toBeInTheDocument();
  });

  it("normalizes only loopback http addresses", () => {
    expect(normalizeLocalUrl("http://127.0.0.1:8787/")).toBe("http://127.0.0.1:8787");
    expect(normalizeLocalUrl("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normalizeLocalUrl("http://localhost:9000")).toBeNull();
    expect(normalizeLocalUrl("http://localhost")).toBeNull();
    expect(normalizeLocalUrl("https://localhost:8787")).toBeNull();
    expect(normalizeLocalUrl("http://[::1]:8787")).toBeNull();
    expect(normalizeLocalUrl("http://localhost:8787/path")).toBeNull();
    expect(normalizeRepo("https://github.com/o/n.git")).toBe("https://github.com/o/n");
    expect(normalizeRepo("https://gitlab.com/o/n")).toBeNull();
  });
});

describe("Local agent client", () => {
  it("sends the token only in X-Atlas-Local-Token to the local address, ignores unknown events, and refuses other hosts", async () => {
    configure();
    const seen: { url: string; headers: Record<string, string> }[] = [];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        const enc = new TextEncoder();
        c.enqueue(enc.encode('event: mystery\ndata: {"x":1}\n\nevent: token\ndata: {"text":"hi"}\n\nevent: done\ndata: {"branch":"b","pr_url":null,"task_updated":false,"summary":"s"}\n\n'));
        c.close();
      },
    });
    const f = vi.fn(async (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    });
    const agent = createLocalAgent(f as unknown as typeof fetch);
    const events: string[] = [];
    await agent.streamEvents("j1", (e) => events.push(e.type));
    expect(events).toEqual(["token", "done"]);
    expect(seen[0].url).toBe("http://127.0.0.1:8787/v1/jobs/j1/events");
    expect(seen[0].headers["X-Atlas-Local-Token"]).toBe("secret-token-123");
    expect(seen[0].headers.Authorization).toBeUndefined();
    await expect(agent.health({ url: "https://evil.example.com", token: "x" })).rejects.toMatchObject({ code: "local_not_configured" });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("Model picker, token speed and generation caption", () => {
  const LLM: LlmStatus = {
    providers: [
      { id: "extractive", available: true, model: null, reason: null },
      { id: "gemini", available: true, model: "gemini-2.0-flash", reason: null },
      { id: "claude", available: false, model: null, reason: "No Claude key is set." },
      { id: "ollama", available: true, model: "qwen2.5", reason: null },
    ],
    default: "ollama",
  };
  const ANSWER: AskResponse = {
    request_id: "r1",
    answer: "Hotels are capped at 150 euros [1].",
    refused: false,
    reason: null,
    cited: 1,
    generator: "llm",
    fallback_reason: null,
    sources: [{ n: 1, document_id: "d1", title: "Travel policy", excerpt: "150 euros.", similarity: 0.9 }],
    generation: { provider: "ollama", model: "qwen2.5", tokens_out: 80, tokens_per_s: 38.4, seconds: 6.2 },
  };

  it("lists providers, disables unavailable ones with the reason, and sends provider only when picked", async () => {
    const calls: (string | undefined)[] = [];
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          llmStatus: async () => LLM,
          askStream: async (_q, o) => {
            calls.push(o.provider);
            return ANSWER;
          },
        },
      }),
    });
    const select = await screen.findByLabelText("Model");
    await waitFor(() => expect(within(select).getAllByRole("option").length).toBe(5));
    const claude = within(select).getByRole("option", { name: /Claude - unavailable: No Claude key is set\./ });
    expect(claude).toBeDisabled();
    expect(within(select).getByRole("option", { name: "Auto (default)" })).not.toBeDisabled();

    const box = screen.getByLabelText("Ask about your documents");
    await userEvent.type(box, "How many days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("article", { name: "Atlas answer" });
    expect(calls).toEqual([undefined]);

    await userEvent.selectOptions(select, "gemini");
    await userEvent.type(box, "And sick days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(calls).toEqual([undefined, "gemini"]));
  });

  it("shows a quiet live speed line while streaming, then the generation caption", async () => {
    let finish!: () => void;
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          llmStatus: async () => LLM,
          askStream: (_q, o) =>
            new Promise<AskResponse>((resolve) => {
              o.onEvent({ type: "delta", text: "You get" } satisfies AskStreamEvent);
              o.onEvent({ type: "stats", tokens: 10, tokens_per_s: 41.6 });
              finish = () => resolve(ANSWER);
            }),
        },
      }),
    });
    await waitFor(() => expect(within(screen.getByLabelText("Model")).getAllByRole("option").length).toBe(5));
    await userEvent.type(screen.getByLabelText("Ask about your documents"), "How many days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    const live = await screen.findByText("42 tokens/s · qwen2.5 · Laptop");
    expect(live).toHaveAttribute("aria-hidden", "true");
    await act(async () => finish());
    expect(await screen.findByText("Laptop (Ollama) · qwen2.5 · 38 tokens/s · 6.2 s")).toBeInTheDocument();
    expect(screen.queryByText("42 tokens/s · qwen2.5 · Laptop")).toBeNull();
  });

  it("says plainly when an answer was quoted with no AI", async () => {
    renderApp();
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the hotel limit per night?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("article", { name: "Atlas answer" });
    expect(await screen.findByText("Quoted from your documents · no AI")).toBeInTheDocument();
  });

  it("the stream reader passes stats on and ignores events it does not know", async () => {
    const enc = new TextEncoder();
    const sse =
      'event: status\ndata: {"phase":"writing"}\n\nevent: surprise\ndata: {"a":1}\n\nevent: stats\ndata: {"tokens":5,"tokens_per_s":null}\n\n' +
      'event: done\ndata: {"request_id":"r","answer":"a","refused":false,"reason":null,"cited":0,"generator":"llm","fallback_reason":null,"sources":[]}\n\n';
    const bodies: string[] = [];
    const f = vi.fn(async (_u: string, init: RequestInit) => {
      bodies.push(String(init.body));
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(enc.encode(sse));
            c.close();
          },
        }),
        { status: 200, headers: { "Content-Type": "text/event-stream" } },
      );
    });
    const api = createRealApi("https://core.test", "https://ai.test", async () => "t", f as unknown as typeof fetch);
    const got: AskStreamEvent[] = [];
    const r = await api.ai.askStream("q?", { onEvent: (e) => got.push(e), provider: "claude" });
    expect(r.request_id).toBe("r");
    expect(got).toEqual([
      { type: "status", phase: "writing" },
      { type: "stats", tokens: 5, tokens_per_s: null },
    ]);
    expect(JSON.parse(bodies[0])).toEqual({ question: "q?", provider: "claude" });
    await api.ai.askStream("q2", { onEvent: () => {} });
    expect(JSON.parse(bodies[1])).toEqual({ question: "q2" });
  });
});

describe("Online and offline badge", () => {
  it("says Online, then Offline with a plain notice when the browser goes offline", async () => {
    renderApp();
    expect(await screen.findByText("Online")).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(await screen.findByText("Offline")).toBeInTheDocument();
    expect(screen.getByText(/Documents mode needs an Atlas service you can reach/)).toBeInTheDocument();
    expect(screen.getByText(/Code mode with the\s+Laptop engine can still work/)).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(await screen.findByText("Online")).toBeInTheDocument();
  });

  it("uses the agent's own offline flag when it is set up", async () => {
    configure();
    renderApp({
      api: (b) => ({
        ...b,
        local: { ...b.local!, health: async () => ({ ok: true, version: "1", offline: true, token_ok: true, engines: [] }) },
      }),
    });
    expect(await screen.findByText("Offline")).toBeInTheDocument();
  });
});
