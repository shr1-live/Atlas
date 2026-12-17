import { ApiError } from "../api";
import type {
  CodeClient,
  CodeEvent,
  CodeInfo,
  FileEntry,
  Mode,
  PermissionDecision,
  Project,
  SessionState,
  Todo,
  Usage,
} from "./types";

/**
 * A scripted Atlas Code demo that runs in the browser (mock mode, tests, screenshots).
 * It walks the same loop the real harness runs: plan, tools, observe, fix, verify.
 * Synthetic files only.
 */
const FILES: Record<string, string> = {
  "README.md": "# atlas-demo\n\nA small synthetic project for the Atlas Code demo.\n\n- `npm test` runs the tests\n",
  "ATLAS.md": "# Notes for Atlas Code\n\n- Run `npm test` before saying work is done.\n- Never push.\n",
  "package.json": '{\n  "name": "atlas-demo",\n  "scripts": { "test": "vitest run" }\n}\n',
  "src/lib/format.ts":
    "export function formatDays(n: number): string {\n  return n + \" days\";\n}\n\nexport function initials(name: string): string {\n  return name.split(\" \").map((p) => p[0]).join(\"\");\n}\n",
  "src/lib/format.test.ts":
    'import { formatDays } from "./format";\n\ntest("one day is singular", () => {\n  expect(formatDays(1)).toBe("1 day");\n});\n\ntest("many days", () => {\n  expect(formatDays(3)).toBe("3 days");\n});\n',
  "src/App.tsx": 'import { formatDays } from "./lib/format";\n\nexport const App = () => <p>{formatDays(2)}</p>;\n',
};

const FIXED_FORMAT =
  'export function formatDays(n: number): string {\n  return n === 1 ? "1 day" : `${n} days`;\n}\n\nexport function initials(name: string): string {\n  return name.split(" ").map((p) => p[0]).join("");\n}\n';

const DIFF = `--- a/src/lib/format.ts
+++ b/src/lib/format.ts
@@ -1,3 +1,3 @@
 export function formatDays(n: number): string {
-  return n + " days";
+  return n === 1 ? "1 day" : \`\${n} days\`;
 }`;

const OTHER_PROJECTS: Record<string, Record<string, string>> = {
  "docs-site": {
    "README.md": "# docs-site\n\nThe public documentation site (synthetic).\n",
    "package.json": '{\n  "name": "docs-site",\n  "scripts": { "build": "vite build" }\n}\n',
    "pages/index.md": "# Welcome\n\nStart here.\n",
    "pages/setup.md": "# Setup\n\n1. Install Node 22.\n2. Run npm install.\n",
  },
  "api-service": {
    "README.md": "# api-service\n\nA small synthetic HTTP API.\n",
    "app/main.py": "from fastapi import FastAPI\n\napp = FastAPI()\n\n\n@app.get('/health')\ndef health():\n    return {'ok': True}\n",
    "tests/test_health.py": "def test_health(client):\n    assert client.get('/health').json() == {'ok': True}\n",
    "requirements.txt": "fastapi\npytest\n",
  },
};

const COMMANDS = [
  { name: "help", description: "Show the commands", custom: false },
  { name: "clear", description: "Start a fresh conversation", custom: false },
  { name: "compact", description: "Summarise the conversation to free context", custom: false },
  { name: "cost", description: "Tokens and estimated cost for this session", custom: false },
  { name: "todos", description: "Show the current todo list", custom: false },
  { name: "mode", description: "Show or set the permission mode", custom: false },
  { name: "model", description: "Show the provider and model", custom: false },
  { name: "status", description: "Workspace, branch, mode, model and settings files", custom: false },
  { name: "init", description: "Write a starter ATLAS.md with notes for the agent", custom: false },
  { name: "checkpoints", description: "List the requests you can rewind", custom: false },
  { name: "rewind", description: "Undo the last request: files and conversation", custom: false },
  { name: "review", description: "Review the current changes", custom: true },
];

interface MockSession {
  state: SessionState;
  pending: Map<string, (d: PermissionDecision) => void>;
  stop: boolean;
  allowRules: Set<string>;
  turns: { turn: number; prompt: string; snaps: Record<string, string | null>; transcriptLen: number }[];
}

export function createMockCodeClient(opts: { delayMs?: number } = {}): CodeClient {
  const delay = opts.delayMs ?? 450;
  const stores: Record<string, Record<string, string>> = {
    "atlas-demo": { ...FILES },
    "docs-site": { ...OTHER_PROJECTS["docs-site"] },
    "api-service": { ...OTHER_PROJECTS["api-service"] },
  };
  const now = Date.now() / 1000;
  const projects: Project[] = [
    { id: "atlas-demo", name: "atlas-demo", path: "~/projects/atlas-demo", pinned: true, last_opened: now, exists: true, branch: "wave/atlas-code", default: true },
    { id: "docs-site", name: "docs-site", path: "~/projects/docs-site", pinned: false, last_opened: now - 3600, exists: true, branch: "main" },
    { id: "api-service", name: "api-service", path: "~/work/api-service", pinned: false, last_opened: now - 86400, exists: true, branch: "develop" },
  ];
  const filesOf = (project?: string) => stores[project && stores[project] ? project : "atlas-demo"];
  let files: Record<string, string> = stores["atlas-demo"];
  const sessions = new Map<string, MockSession>();
  let n = 0;
  const changed = new Set<string>();

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const usage = (): Usage => ({ input_tokens: 0, output_tokens: 0, cost_usd: 0, model_calls: 0 });

  function get(id: string): MockSession {
    const s = sessions.get(id);
    if (!s) throw new Error("No such session");
    return s;
  }

  async function run(s: MockSession, text: string, emit: (e: CodeEvent) => void) {
    const st = s.state;
    let tid = 0;
    const ev = (type: string, data: Record<string, unknown> = {}) => emit({ type, data, ts: Date.now() / 1000 });
    const step = async (ms = delay) => {
      await sleep(ms);
      if (s.stop) throw new Error("interrupted");
    };
    const bump = (i: number, o: number) => {
      st.usage.input_tokens += i;
      st.usage.output_tokens += o;
      st.usage.model_calls += 1;
      st.usage.cost_usd += i * 3e-6 + o * 15e-6;
      st.context_tokens += i / 6;
      ev("usage", { ...st.usage, context_tokens: Math.round(st.context_tokens) });
    };
    const todos = (items: [string, Todo["status"]][]) => {
      st.todos = items.map(([content, status], i) => ({ id: String(i + 1), content, status, activeForm: content }));
      ev("todos", { todos: st.todos });
    };
    const tool = async (
      name: string,
      input: Record<string, unknown>,
      summary: string,
      result: { content: string; is_error?: boolean; meta?: Record<string, unknown> },
      needs?: "edit" | "bash",
    ): Promise<boolean> => {
      const id = `tu_${++tid}`;
      ev("tool_use", { id, name, input, summary });
      const mustAsk =
        needs !== undefined &&
        st.mode !== "auto" &&
        !(needs === "edit" && st.mode === "acceptEdits") &&
        !s.allowRules.has(needs === "edit" ? name : `Bash(${summary.split(" ").slice(0, 2).join(" ")}:*)`);
      if (needs && st.mode === "plan") {
        ev("tool_result", { id, name, content: "Permission denied: plan mode: the agent only reads and plans.", is_error: true, meta: { denied: true } });
        return false;
      }
      if (mustAsk) {
        const rid = `perm_${id}`;
        const always = needs === "edit" ? name : `Bash(${summary.split(" ").slice(0, 2).join(" ")}:*)`;
        st.pending = [rid];
        ev("permission_request", { request_id: rid, tool_use_id: id, tool: name, input, key: summary, summary, reason: "needs your approval", always_rule: always });
        const decision = await new Promise<PermissionDecision>((resolve) => s.pending.set(rid, resolve));
        s.pending.delete(rid);
        st.pending = [];
        ev("permission_decision", { request_id: rid, decision });
        if (decision === "always") s.allowRules.add(always);
        if (decision === "deny") {
          ev("tool_result", { id, name, content: "The user denied this tool call.", is_error: true, meta: { denied: true } });
          return false;
        }
      }
      await step(delay / 2);
      ev("tool_result", { id, name, content: result.content, is_error: !!result.is_error, meta: result.meta ?? {} });
      return true;
    };

    const say = async (text: string) => {
      // Stream the reply word by word, like a real model, then send the whole text.
      const words = text.split(" ");
      for (let i = 0; i < words.length; i += 3) {
        ev("assistant_delta", { text: words.slice(i, i + 3).join(" ") + (i + 3 < words.length ? " " : "") });
        await sleep(Math.min(40, delay / 10));
      }
      ev("assistant_text", { text });
    };
    const turn = { turn: s.turns.length + 1, prompt: text.slice(0, 200), snaps: {} as Record<string, string | null>, transcriptLen: st.transcript.length };
    s.turns.push(turn);
    files = filesOf(st.project);
    ev("session", { id: st.id, mode: st.mode, model: st.model, provider: st.provider });
    ev("user_message", { text });
    st.transcript.push({ role: "user", text, tool_uses: [], tool_results: [] });
    await step();
    bump(2400, 60);

    if (/^(hi|hello|hey)\b/i.test(text.trim())) {
      await say(`Hi! I'm Atlas Code. Tell me what to build or fix in **${st.project ?? "atlas-demo"}**, and I'll plan it, change the code, run the tests and report back.`);
      return;
    }
    if (st.project && st.project !== "atlas-demo") {
      // Other demo projects: a read-only tour, with the reads running side by side.
      ev("assistant_text", { text: "I'll look at how this project is laid out." });
      const names = Object.keys(files);
      await Promise.all([
        tool("LS", { path: "." }, ".", { content: [...new Set(names.map((n) => (n.includes("/") ? n.split("/")[0] + "/" : n)))].join("\n") }),
        tool("Read", { file_path: "README.md" }, "README.md", { content: files["README.md"].split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n") }),
      ]);
      await step();
      bump(3000, 120);
      await say(`**${st.project}** has ${names.length} files. ${files["README.md"].split("\n")[2] ?? ""} The main code is in \`${names.find((n) => n.includes("/")) ?? names[0]}\`. Tell me what to change and I'll do it.`);
      return;
    }
    const plan = st.mode === "plan";
    ev("assistant_text", { text: plan ? "I'll read the code and come back with a plan. Nothing will be changed." : "I'll start by running the tests to see what fails." });
    todos([
      ["Run the tests and find the failure", "in_progress"],
      ["Read the code behind it", "pending"],
      ["Fix the cause", "pending"],
      ["Run the tests again", "pending"],
    ]);
    await step();
    bump(3100, 80);
    if (!plan) {
      await tool("Bash", { command: "npm test" }, "npm test", {
        content: "FAIL src/lib/format.test.ts > one day is singular\n  Expected: \"1 day\"\n  Received: \"1 days\"\n\nTests  1 failed | 1 passed (2)\n\nExit code 1",
        is_error: true,
        meta: { exit_code: 1, duration_ms: 1840 },
      }, "bash");
      await step();
      bump(3600, 70);
    }
    todos([
      ["Run the tests and find the failure", "completed"],
      ["Read the code behind it", "in_progress"],
      ["Fix the cause", "pending"],
      ["Run the tests again", "pending"],
    ]);
    await tool("Grep", { pattern: "formatDays", output_mode: "files_with_matches" }, "formatDays", {
      content: "src/lib/format.ts\nsrc/lib/format.test.ts\nsrc/App.tsx",
      meta: { matches: 4 },
    });
    await step();
    bump(3900, 40);
    await tool("Read", { file_path: "src/lib/format.ts" }, "src/lib/format.ts", {
      content: files["src/lib/format.ts"].split("\n").map((l, i) => `${i + 1}\t${l}`).join("\n"),
      meta: { path: "src/lib/format.ts", lines: 8 },
    });
    await step();
    bump(4300, 120);
    if (plan) {
      ev("assistant_text", {
        text: "**Plan**\n\n1. In `src/lib/format.ts:2`, return `\"1 day\"` when `n === 1`, else `\"<n> days\"`.\n2. Run `npm test` and expect 2 passed.\n3. No other callers need changes (`src/App.tsx:3` passes 2).\n\nSwitch the mode to **Accept edits** or **Ask first** and say \"go\" to apply it.",
      });
      st.todos = st.todos.map((t) => ({ ...t, status: t.status === "in_progress" ? "completed" : t.status }));
      ev("todos", { todos: st.todos });
      return;
    }
    ev("assistant_text", { text: "`formatDays` always adds \"days\", so 1 gives \"1 days\". I'll make the singular case explicit." });
    todos([
      ["Run the tests and find the failure", "completed"],
      ["Read the code behind it", "completed"],
      ["Fix the cause", "in_progress"],
      ["Run the tests again", "pending"],
    ]);
    const edited = await tool(
      "Edit",
      { file_path: "src/lib/format.ts", old_string: '  return n + " days";', new_string: '  return n === 1 ? "1 day" : `${n} days`;' },
      "src/lib/format.ts",
      { content: "Edited src/lib/format.ts", meta: { path: "src/lib/format.ts", diff: DIFF, added: 1, removed: 1 } },
      "edit",
    );
    if (!edited) {
      await step();
      bump(4500, 40);
      ev("assistant_text", { text: "Okay, I left the file as it was. Tell me how you'd like it fixed instead." });
      return;
    }
    if (!("src/lib/format.ts" in turn.snaps)) turn.snaps["src/lib/format.ts"] = files["src/lib/format.ts"];
    files["src/lib/format.ts"] = FIXED_FORMAT;
    changed.add("src/lib/format.ts");
    await step();
    bump(4800, 60);
    todos([
      ["Run the tests and find the failure", "completed"],
      ["Read the code behind it", "completed"],
      ["Fix the cause", "completed"],
      ["Run the tests again", "in_progress"],
    ]);
    const ran = await tool("Bash", { command: "npm test" }, "npm test", {
      content: "✓ src/lib/format.test.ts (2 tests) 4ms\n\nTest Files  1 passed (1)\n     Tests  2 passed (2)",
      meta: { exit_code: 0, duration_ms: 1710 },
    }, "bash");
    await step();
    bump(5200, 140);
    todos([
      ["Run the tests and find the failure", "completed"],
      ["Read the code behind it", "completed"],
      ["Fix the cause", "completed"],
      ["Run the tests again", ran ? "completed" : "pending"],
    ]);
    if (ran) ev("verify", { command: "npm test", ok: true, output: "Tests  2 passed (2)", attempt: 1 });
    await say(
      ran
        ? "Fixed. `formatDays(1)` now returns \"1 day\" (`src/lib/format.ts:2`).\n\nChecked with `npm test`: **2 passed**, 0 failed. Nothing else needed changing."
        : "The fix is in `src/lib/format.ts:2`, but I did not run the tests because you declined. Run `npm test` to check it.",
    );
  }

  const client: CodeClient = {
    kind: "mock",
    baseUrl: "mock",
    hasToken: () => true,
    setToken: () => undefined,
    forget: () => undefined,
    async info(): Promise<CodeInfo> {
      return {
        workspace: "atlas-demo",
        workspace_path: "~/projects/atlas-demo",
        provider: "demo",
        model: "scripted demo",
        modes: ["default", "acceptEdits", "plan", "auto"],
        branch: "wave/atlas-code",
        neural_tts: false,
        commands: COMMANDS,
        verify_command: "npm test",
        default_project: "atlas-demo",
        projects: [...projects],
        can_add_projects: true,
        roots: ["~/projects"],
      };
    },
    async createSession(o) {
      const id = `demo-${++n}`;
      const project = o?.project && stores[o.project] ? o.project : "atlas-demo";
      const state: SessionState = {
        id,
        mode: o?.mode ?? "default",
        running: false,
        todos: [],
        usage: usage(),
        context_tokens: 2100,
        transcript: [],
        provider: "demo",
        model: "scripted demo",
        pending: [],
        project,
        checkpoints: [],
        shells: [],
      };
      if (o?.resume) {
        state.transcript = [
          { role: "user", text: "Add a dark mode toggle to settings", tool_uses: [], tool_results: [] },
          { role: "assistant", text: "Added the toggle in `src/Settings.tsx` and a test. `npm test`: 14 passed.", tool_uses: [], tool_results: [] },
        ];
      }
      sessions.set(id, { state, pending: new Map(), stop: false, allowRules: new Set(), turns: [] });
      return state;
    },
    async sessions(project) {
      if (project && project !== "atlas-demo") return { saved: [] };
      return {
        saved: [
          { id: "20261214-091500-a1b2c3", title: "Add a dark mode toggle to settings", messages: 24, updated: Date.now() / 1000 - 86400 },
          { id: "20261213-160200-d4e5f6", title: "Why does the calendar test fail on Mondays?", messages: 11, updated: Date.now() / 1000 - 2 * 86400 },
        ],
      };
    },
    async projects() {
      return { default: "atlas-demo", projects: [...projects] };
    },
    async addProject(path, name) {
      const clean = path.trim().replace(/[\\/]+$/, "");
      const base = clean.split(/[\\/]/).pop() || "project";
      const id = base.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      if (!clean.startsWith("~/projects/")) throw new ApiError({ status: 403, code: "outside_roots", message: "This folder is outside the folders the server allows (ATLAS_CODE_ROOTS)." });
      const p: Project = { id, name: name || base, path: clean, pinned: false, last_opened: Date.now() / 1000, exists: true, branch: "main" };
      stores[id] = { "README.md": `# ${p.name}\n\nA new synthetic project.\n` };
      projects.push(p);
      return p;
    },
    async updateProject(id, patch) {
      const p = projects.find((x) => x.id === id);
      if (!p) throw new Error("No such project");
      Object.assign(p, patch);
      return p;
    },
    async removeProject(id) {
      const i = projects.findIndex((x) => x.id === id);
      if (i >= 0 && !projects[i].default) projects.splice(i, 1);
    },
    async rewind(id, o) {
      const s = get(id);
      const turns = Math.max(1, Math.min(o.turns ?? 1, s.turns.length));
      if (!s.turns.length) throw new Error("Nothing to rewind yet");
      const gone = s.turns.splice(s.turns.length - turns, turns);
      const fileStore = filesOf(s.state.project);
      const restored: string[] = [];
      if (o.code !== false)
        for (const t of [...gone].reverse())
          for (const [path, content] of Object.entries(t.snaps)) {
            if (content === null) delete fileStore[path];
            else fileStore[path] = content;
            changed.delete(path);
            if (!restored.includes(path)) restored.push(path);
          }
      if (o.conversation !== false) s.state.transcript = s.state.transcript.slice(0, gone[0].transcriptLen);
      s.state.checkpoints = s.turns.map((t) => ({ turn: t.turn, prompt: t.prompt, files: Object.keys(t.snaps) }));
      return { rewound: { turns, files: restored, prompt: gone[0].prompt }, state: s.state };
    },
    async send(id, text, onEvent, signal) {
      const s = get(id);
      s.stop = false;
      s.state.running = true;
      signal?.addEventListener("abort", () => (s.stop = true));
      const started = { ...s.state.usage };
      try {
        await run(s, text, onEvent);
        onEvent({ type: "done", data: { stop_reason: "end_turn", turns: 6, usage: started, total_usage: s.state.usage } });
      } catch {
        onEvent({ type: "status", data: { text: "Interrupted. Tell Atlas what to do instead." } });
        onEvent({ type: "done", data: { stop_reason: "interrupted", total_usage: s.state.usage } });
      } finally {
        s.state.running = false;
        s.state.pending = [];
        s.state.checkpoints = s.turns.map((t) => ({ turn: t.turn, prompt: t.prompt, files: Object.keys(t.snaps) }));
      }
    },
    async getSession(id) {
      return get(id).state;
    },
    async answer(id, rid, decision) {
      get(id).pending.get(rid)?.(decision);
    },
    async interrupt(id) {
      const s = get(id);
      s.stop = true;
      for (const r of s.pending.values()) r("deny");
    },
    async setMode(id, mode: Mode) {
      const s = get(id);
      s.state.mode = mode;
      return s.state;
    },
    async command(id, line) {
      const s = get(id);
      const [name, ...rest] = line.slice(1).split(" ");
      const arg = rest.join(" ").trim();
      let text = `Unknown command /${name}. Type /help.`;
      let prompt: string | null = null;
      let cleared = false;
      if (name === "help") text = COMMANDS.map((c) => `/${c.name.padEnd(10)} ${c.description}`).join("\n");
      else if (name === "clear") {
        s.state.todos = [];
        s.state.transcript = [];
        s.state.context_tokens = 2100;
        cleared = true;
        text = "Started a fresh conversation.";
      } else if (name === "cost") {
        const u = s.state.usage;
        text = `Model calls: ${u.model_calls}\nInput tokens: ${u.input_tokens}\nOutput tokens: ${u.output_tokens}\nEstimated cost: $${u.cost_usd.toFixed(4)} (estimate only)`;
      } else if (name === "todos") text = s.state.todos.length ? s.state.todos.map((t) => `[${t.status === "completed" ? "x" : t.status === "in_progress" ? ">" : " "}] ${t.content}`).join("\n") : "No todos yet.";
      else if (name === "mode") {
        if (arg && ["default", "acceptEdits", "plan", "auto"].includes(arg)) {
          s.state.mode = arg as Mode;
          text = `Mode: ${arg}.`;
        } else text = `Mode: ${s.state.mode}. Choose one of: default, acceptEdits, plan, auto`;
      } else if (name === "model") text = "Provider: demo\nModel: scripted demo";
      else if (name === "status") text = `Workspace: ~/projects/atlas-demo\nBranch: wave/atlas-code\nSession: ${id}\nMode: ${s.state.mode}`;
      else if (name === "compact") {
        s.state.context_tokens = 2400;
        text = "Compacted the conversation.";
      } else if (name === "init") text = "ATLAS.md already exists. Edit it, or ask the agent to update it.";
      else if (name === "review") {
        text = "Running /review";
        prompt = `Review the current changes${arg ? `: ${arg}` : ""}.`;
      }
      return { text, prompt, cleared, state: s.state };
    },
    async files(path = ".", project) {
      const files = filesOf(project);
      const prefix = path === "." ? "" : path.replace(/\/$/, "") + "/";
      const seen = new Map<string, FileEntry>();
      for (const f of Object.keys(files)) {
        if (!f.startsWith(prefix)) continue;
        const rest = f.slice(prefix.length);
        const [head, ...tail] = rest.split("/");
        const full = prefix + head;
        if (!seen.has(head)) seen.set(head, { name: head, path: full, dir: tail.length > 0, size: tail.length ? null : files[f].length });
      }
      const entries = [...seen.values()].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
      return { path, entries };
    },
    async file(path, project) {
      const files = filesOf(project);
      if (!(path in files)) throw new Error("No such file");
      return { path, content: files[path], binary: false };
    },
    async git(project) {
      if (project && project !== "atlas-demo") return { branch: projects.find((p) => p.id === project)?.branch ?? "main", changes: [], stat: "" };
      return {
        branch: "wave/atlas-code",
        changes: [...changed].map((p) => ({ status: "M", path: p })),
        stat: changed.size ? " src/lib/format.ts | 2 +-\n 1 file changed, 1 insertion(+), 1 deletion(-)" : "",
      };
    },
    async tts() {
      return null;
    },
  };
  return client;
}
