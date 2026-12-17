import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { createMockApi } from "../api";
import { createMockAuth } from "../auth/client";
import { cleanCodeUrl, createRealCodeClient, readSse } from "../code/client";
import { createMockCodeClient } from "../code/mock";
import { initialView, reduce, speakable, transcriptToItems } from "../code/reducer";
import type { CodeClient, CodeEvent } from "../code/types";
import { Markdown } from "../components/Markdown";

function renderCode(code: CodeClient = createMockCodeClient({ delayMs: 1 })) {
  const auth = createMockAuth({ email: "sam@example.com", accessToken: "t" });
  const api = createMockApi(() => auth.current()?.email ?? null, 0);
  render(
    <MemoryRouter initialEntries={["/code"]}>
      <App auth={auth} api={api} code={code} />
    </MemoryRouter>,
  );
  return code;
}

async function ready() {
  await waitFor(() => expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("atlas-demo"));
  // Narrow test screens start with the side panel closed.
  const show = screen.queryByRole("button", { name: "Show side panel" });
  if (show) await userEvent.click(show);
  return screen.getByRole("textbox", { name: "Message Atlas Code" });
}

describe("Atlas Code page", () => {
  it("is in the sidebar for every role and shows the workspace", async () => {
    renderCode();
    expect(await screen.findByRole("link", { name: "Code" })).toHaveAttribute("href", "/code");
    await ready();
    expect(await screen.findByRole("heading", { level: 1, name: "Atlas Code" })).toBeInTheDocument();
    expect(screen.getByText("wave/atlas-code")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /What should we build in atlas-demo/ })).toBeInTheDocument();
  });

  it("runs the loop: plan, tools, permission, edit with a diff, tests, verify", async () => {
    const user = userEvent.setup();
    renderCode();
    const box = await ready();
    await user.type(box, "Run the tests and fix whatever fails{Enter}");
    // The first command asks for permission (default mode).
    const allow = await screen.findByRole("button", { name: "Allow once" });
    expect(screen.getByText("Allow Atlas to run this command?")).toBeInTheDocument();
    await user.click(allow);
    // Then the edit asks.
    await screen.findByText("Allow Atlas to make this change?");
    await user.click(screen.getByRole("button", { name: /Always allow/ }));
    // And the second test run.
    await screen.findByText("Allow Atlas to run this command?");
    await user.click(screen.getByRole("button", { name: "Allow once" }));
    expect(await screen.findByText(/passed/, { selector: ".code-verify span" })).toHaveTextContent("Check npm test passed");
    const log = screen.getByRole("log");
    expect(within(log).getByText("Update")).toBeInTheDocument();
    expect(within(log).getByLabelText("Changes")).toHaveTextContent('return n === 1 ? "1 day"');
    expect(within(log).getAllByText("Run").length).toBe(2);
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeInTheDocument());
    // The task list ends all done.
    expect(screen.getByRole("button", { name: /Tasks 4\/4/ })).toBeInTheDocument();
  });

  it("a denied edit leaves the file alone and says so", async () => {
    const user = userEvent.setup();
    renderCode();
    const box = await ready();
    await user.type(box, "fix it{Enter}");
    await user.click(await screen.findByRole("button", { name: "Allow once" }));
    await screen.findByText("Allow Atlas to make this change?");
    await user.click(screen.getByRole("button", { name: /No, tell Atlas/ }));
    expect(await screen.findByText(/I left the file as it was/)).toBeInTheDocument();
    expect(screen.getByText("Status: Not allowed")).toBeInTheDocument();
  });

  it("plan mode reads only and ends with a plan", async () => {
    const user = userEvent.setup();
    renderCode();
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Permission mode" }), "plan");
    expect(screen.getByText(/only reads and plans/)).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Message Atlas Code" }), "fix the bug{Enter}");
    expect(await screen.findByText("Plan")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Allow once" })).not.toBeInTheDocument();
  });

  it("Shift+Tab cycles the mode like Claude Code", async () => {
    const user = userEvent.setup();
    renderCode();
    const box = await ready();
    box.focus();
    await user.keyboard("{Shift>}{Tab}{/Shift}");
    expect(screen.getByRole("combobox", { name: "Permission mode" })).toHaveValue("acceptEdits");
  });

  it("auto mode runs without prompts", async () => {
    const user = userEvent.setup();
    renderCode();
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Permission mode" }), "auto");
    await user.type(screen.getByRole("textbox", { name: "Message Atlas Code" }), "fix{Enter}");
    expect(await screen.findByText(/2 passed/, { selector: "strong" })).toBeInTheDocument();
    expect(screen.queryByText("Allow Atlas to run this command?")).not.toBeInTheDocument();
  });

  it("slash commands: suggestions, /help and /cost", async () => {
    const user = userEvent.setup();
    renderCode();
    const box = await ready();
    await user.type(box, "/co");
    const list = screen.getByRole("listbox", { name: "Commands" });
    expect(within(list).getByText("/compact")).toBeInTheDocument();
    expect(within(list).getByText("/cost")).toBeInTheDocument();
    await user.clear(box);
    await user.type(box, "/help{Enter}");
    expect(await screen.findByText(/\/compact\s+Summarise/)).toBeInTheDocument();
    await user.type(box, "/cost{Enter}");
    expect(await screen.findByText(/Estimated cost/)).toBeInTheDocument();
  });

  it("the stop button interrupts a run", async () => {
    const user = userEvent.setup();
    renderCode(createMockCodeClient({ delayMs: 200 }));
    const box = await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Permission mode" }), "auto");
    await user.type(box, "fix{Enter}");
    await user.click(await screen.findByRole("button", { name: "Stop" }));
    expect(await screen.findByText(/Interrupted/)).toBeInTheDocument();
  });

  it("files and changes panels", async () => {
    const user = userEvent.setup();
    renderCode();
    await ready();
    await user.click(screen.getByRole("button", { name: "Files" }));
    await user.click(await screen.findByRole("button", { name: /src/ }));
    await user.click(await screen.findByRole("button", { name: /lib/ }));
    await user.click(await screen.findByRole("button", { name: /format\.ts$/ }));
    expect(await screen.findByText(/export function formatDays/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Changes" }));
    expect(await screen.findByText("No changes yet.")).toBeInTheDocument();
  });

  it("asks for the token when the real server needs one, and keeps it out of the URL", async () => {
    sessionStorage.clear();
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
      const auth = new Headers((init as RequestInit)?.headers).get("Authorization");
      if (auth !== "Bearer tok-1") return new Response(JSON.stringify({ error: { code: "unauthorized", message: "no" } }), { status: 401 });
      if (String(url).endsWith("/v1/code/info"))
        return new Response(JSON.stringify({ workspace: "proj", provider: "anthropic", model: "m", modes: [], branch: "main", neural_tts: false, commands: [] }));
      return new Response(JSON.stringify({ id: "s1", mode: "default", running: false, todos: [], usage: { input_tokens: 0, output_tokens: 0, cost_usd: 0, model_calls: 0 }, context_tokens: 0, transcript: [], provider: "anthropic", model: "m", pending: [] }), { status: 201 });
    });
    renderCode(createRealCodeClient());
    expect(await screen.findByRole("heading", { name: /Connect Atlas Code/ })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Token"), "tok-1");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("proj")).toBeInTheDocument();
    for (const [url] of fetchSpy.mock.calls) expect(String(url)).not.toContain("tok-1");
    expect(sessionStorage.getItem("atlas-code-token")).toBe("tok-1");
    fetchSpy.mockRestore();
    sessionStorage.clear();
  });
});

describe("Atlas Code client", () => {
  it("accepts only local server addresses", () => {
    expect(cleanCodeUrl("http://127.0.0.1:8765/x")).toBe("http://127.0.0.1:8765");
    expect(cleanCodeUrl("http://localhost:9000")).toBe("http://localhost:9000");
    expect(cleanCodeUrl("https://evil.example:8765")).toBeNull();
    expect(cleanCodeUrl("javascript:alert(1)")).toBeNull();
    expect(cleanCodeUrl("not a url")).toBeNull();
  });

  it("parses a server-sent event stream split across chunks", async () => {
    const enc = new TextEncoder();
    const parts = [": connected\n\nevent: tool_use\ndata: {\"type\":\"tool_use\",\"da", "ta\":{\"id\":\"t1\"}}\n\nevent: end\ndata: {}\n\ndata: broken\n\n"];
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        parts.forEach((p) => c.enqueue(enc.encode(p)));
        c.close();
      },
    });
    const got: CodeEvent[] = [];
    await readSse(body, (e) => got.push(e));
    expect(got).toEqual([{ type: "tool_use", data: { id: "t1" } }]);
  });
});

describe("Atlas Code reducer", () => {
  it("joins results, permissions and decisions to the right tool call", () => {
    let v = reduce(initialView(), { type: "start", text: "go" });
    v = reduce(v, { type: "event", event: { type: "tool_use", data: { id: "a", name: "Bash", input: { command: "ls" }, summary: "ls" } } });
    v = reduce(v, { type: "event", event: { type: "permission_request", data: { request_id: "p1", tool_use_id: "a", reason: "r", always_rule: "Bash(ls:*)" } } });
    expect(v.waiting).toBe("p1");
    v = reduce(v, { type: "event", event: { type: "permission_decision", data: { request_id: "p1", decision: "allow" } } });
    v = reduce(v, { type: "event", event: { type: "tool_result", data: { id: "a", content: "x", is_error: false, meta: { exit_code: 0 } } } });
    const tool = v.items.find((i) => i.kind === "tool");
    expect(tool).toMatchObject({ status: "ok", content: "x", decision: "allow" });
    expect(v.waiting).toBeNull();
    v = reduce(v, { type: "event", event: { type: "tool_use", data: { id: "b", name: "Read", input: {} } } });
    v = reduce(v, { type: "event", event: { type: "done", data: {} } });
    expect(v.running).toBe(false);
    expect(v.items.find((i) => i.id === "b")).toMatchObject({ status: "error" });
  });

  it("rebuilds a transcript and makes speakable text", () => {
    const items = transcriptToItems([
      { role: "user", text: "hi", tool_uses: [], tool_results: [] },
      { role: "assistant", text: "ok", tool_uses: [{ id: "t", name: "Read", input: { file_path: "a.py" } }], tool_results: [] },
      { role: "user", text: "", tool_uses: [], tool_results: [{ tool_use_id: "t", content: "1\tx", is_error: false }] },
    ]);
    expect(items.map((i) => i.kind)).toEqual(["user", "text", "tool"]);
    expect(speakable("Fixed `formatDays` in src/lib/format.ts:2.\n```ts\ncode\n```\n**2 passed**")).toBe(
      "Fixed formatDays in format.ts line 2. (code omitted) 2 passed",
    );
  });
});

describe("Markdown", () => {
  it("renders code, lists and emphasis as elements, never as HTML", () => {
    const { container } = render(<Markdown text={"**bold** and `code`\n\n- one\n- two\n\n```js\n<script>alert(1)</script>\n```\n<img src=x onerror=alert(1)>"} />);
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelector("code.md-code")?.textContent).toBe("code");
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });
});

describe("act warnings guard", () => {
  it("mock client can be created and closed without a session", async () => {
    const c = createMockCodeClient({ delayMs: 1 });
    await act(async () => {
      const s = await c.createSession();
      expect(s.mode).toBe("default");
    });
  });
});

describe("Markdown edge cases", () => {
  it("does not hang on a one-line fence or a fence with extra words", () => {
    const { container } = render(<Markdown text={"Run ```npm test``` now\n```js title=x\nconst a = 1;\n```"} />);
    expect(container.textContent).toContain("npm test");
    expect(container.textContent).toContain("const a = 1;");
  });
});

describe("Atlas Code projects, history and undo", () => {
  it("switches between projects; each has its own files and session", async () => {
    const user = userEvent.setup();
    renderCode();
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Project" }), "docs-site");
    await waitFor(() => expect(screen.getByRole("heading", { name: /What should we build in docs-site/ })).toBeInTheDocument());
    expect(screen.getByText("main")).toBeInTheDocument(); // the branch of that project
    await user.type(screen.getByRole("textbox", { name: "Message Atlas Code" }), "explain this project{Enter}");
    expect(await screen.findByText(/has 4 files/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Files" }));
    expect(await screen.findByRole("button", { name: /pages/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^src$/ })).not.toBeInTheDocument();
  });

  it("manages projects: add inside the allowed folders only, pin, open", async () => {
    const user = userEvent.setup();
    renderCode();
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Project" }), "__manage");
    expect(await screen.findByRole("heading", { name: "Projects" })).toBeInTheDocument();
    await user.type(screen.getByLabelText("Folder (full path)"), "/etc/secret");
    await user.click(screen.getByRole("button", { name: "Add and open" }));
    expect(await screen.findByText(/outside the folders the server allows/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Folder (full path)"));
    await user.type(screen.getByLabelText("Folder (full path)"), "~/projects/new-tool");
    await user.click(screen.getByRole("button", { name: "Add and open" }));
    await waitFor(() => expect(screen.getByRole("combobox", { name: "Project" })).toHaveValue("new-tool"));
    const row = screen.getByText("docs-site", { selector: ".proj-name" }).closest("li")!;
    await user.click(within(row).getByRole("button", { name: "Pin" }));
    expect(await within(row).findByRole("button", { name: "Unpin" })).toBeInTheDocument();
  });

  it("resumes an earlier session from History", async () => {
    const user = userEvent.setup();
    renderCode();
    await ready();
    await user.click(screen.getByRole("button", { name: "History" }));
    await user.click(await screen.findByRole("button", { name: /Add a dark mode toggle/ }));
    expect(await screen.findByText(/Added the toggle/)).toBeInTheDocument();
  });

  it("undoes a request: files go back and the conversation is trimmed", async () => {
    const user = userEvent.setup();
    const code = createMockCodeClient({ delayMs: 1 });
    renderCode(code);
    await ready();
    await user.selectOptions(screen.getByRole("combobox", { name: "Permission mode" }), "auto");
    await user.type(screen.getByRole("textbox", { name: "Message Atlas Code" }), "fix{Enter}");
    await screen.findByText(/2 passed/, { selector: "strong" });
    expect((await code.file("src/lib/format.ts")).content).toContain('"1 day"');
    await user.click(screen.getByRole("button", { name: /Tasks/ }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText(/Rewound to before "fix"/)).toBeInTheDocument();
    expect(screen.queryByText(/2 passed/, { selector: "strong" })).not.toBeInTheDocument();
    expect((await code.file("src/lib/format.ts")).content).toContain('n + " days"');
  });

  it("shows a streamed reply as it arrives, once", () => {
    let v = reduce(initialView(), { type: "start", text: "go" });
    v = reduce(v, { type: "event", event: { type: "assistant_delta", data: { text: "Fix" } } });
    v = reduce(v, { type: "event", event: { type: "assistant_delta", data: { text: "ed it" } } });
    expect(v.items.at(-1)).toMatchObject({ kind: "text", text: "Fixed it", streaming: true });
    v = reduce(v, { type: "event", event: { type: "assistant_text", data: { text: "Fixed it." } } });
    expect(v.items.filter((i) => i.kind === "text")).toHaveLength(1);
    expect(v.items.at(-1)).toMatchObject({ kind: "text", text: "Fixed it." });
  });

  it("does not glue the next reply onto one that ended in an error or a stop", () => {
    for (const ending of [
      { type: "event" as const, event: { type: "error", data: { message: "model stopped" } } },
      { type: "end" as const },
    ]) {
      let v = reduce(initialView(), { type: "start", text: "go" });
      v = reduce(v, { type: "event", event: { type: "assistant_delta", data: { text: "half a sent" } } });
      v = reduce(v, ending);
      v = reduce(v, { type: "start", text: "again" });
      v = reduce(v, { type: "event", event: { type: "assistant_delta", data: { text: "a new reply" } } });
      const texts = v.items.filter((i) => i.kind === "text").map((i) => (i as { text: string }).text);
      expect(texts).toEqual(["half a sent", "a new reply"]);
    }
  });
});
