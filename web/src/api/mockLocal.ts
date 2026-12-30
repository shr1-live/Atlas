// Mock Atlas Fixer for `vite --mode mock` and tests: a scripted job, no network, nothing real is touched.
import { ApiError } from "./errors";
import { readLocalConfig } from "../lib/localAgent";
import type { BackupView, LogRow, WorkSettings, BudgetView, FixerReport, MemoryLine, Pilot, LocalAgentApi, LocalProject, LocalSite, LocalJobEvent, LocalJobRequest } from "./types";

const PATCH = [
  "--- a/src/greeting.ts",
  "+++ b/src/greeting.ts",
  "@@ -1,3 +1,3 @@",
  " export function greet(name: string) {",
  "-  return 'Hello ' + name;",
  "+  return `Hello, ${name}!`;",
  " }",
].join("\n");

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException("Aborted", "AbortError"));
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true },
    );
  });

interface MockJob {
  req: LocalJobRequest;
  decision: Promise<Decision | null>;
  decide: (d: Decision | null) => void;
  risky: string[];
  truncated: boolean;
  status: string;
}
interface Decision {
  open_pr: boolean;
  update_task: boolean;
  confirm_risky?: boolean;
}

/**
 * Task wording picks the script: "fail" makes the tests fail, "slow" waits (so Stop can be tried), "risky" lists
 * package.json as a risky file (approval needs confirm_risky), "huge" marks the diff too large to approve, "pushrefused"
 * makes the first approval fail with an approve_failed event. "offline" is not special.
 * Everything else runs to the approval step. Mock tokens say "mock": this is not a real model.
 */
export function createMockLocalAgent(delayMs = 350): LocalAgentApi {
  const jobs = new Map<string, MockJob>();
  let seq = 0;
  const pause = (signal?: AbortSignal) => sleep(delayMs > 0 ? 40 : 0, signal);
  let ollamaStarted = false;
  const demo = delayMs > 0;
  const ago = (min: number) => Date.now() / 1000 - min * 60;
  const pilot: Pilot = {
    on: demo, trust: demo, per_day: 5, projects: demo ? [{ repo: "you/shop", branch: "main", site: null, checks: true, issues: true, reviews: true }] : [], tasks: demo ? [{ repo: "you/shop", words: "Look for old packages and tell me", days: [0], at: "09:00" }] : [],
    doing: "", paused: 0, used_today: demo ? 1 : 0, done: demo ? 3 : 0, trouble: {},
    prs: demo ? [{ repo: "you/shop", url: "https://github.com/you/shop/pull/12", title: "Repair the check tests", repairs: 0 }] : [],
    history: demo ? [
      { id: "h2", at: ago(12), repo: "you/shop", kind: "pr", text: "Repair the check tests: a pull request is ready. The tests passed here.", url: "https://github.com/you/shop/pull/12" },
      { id: "h1", at: ago(21), repo: "you/shop", kind: "work", text: "I work on it: Repair the check tests.", url: "" },
    ] : [],
  };
  const item = (id: string, name: string, ok: boolean | null, say: string, fix: "" | "setup" = "") => ({ id, name, ok, say, fix });
  const work: WorkSettings = { web: true, sandbox: "auto", docker: false };
  const copies: BackupView = { on: false, trouble: "", folder: "Atlas Backups", busy: false, keep: 14, connected: demo, files: demo ? [{ name: "atlas-20261223-091200.dump", size: 479000, at: ago(1500) }] : [] };
  const log: LogRow[] = demo ? [{ at: ago(4), what: "Computer", detail: "open-program chrome", by: "you", ok: true }, { at: ago(50), what: "Pull request opened", detail: "you/shop: Repair the check tests", by: "self-repair", ok: true, url: "https://github.com/you/shop/pull/12" }, { at: ago(75), what: "Looked something up", detail: "", by: "you", ok: true }, { at: ago(1500), what: "Backup of the database", detail: "atlas-20261223-091200.dump", by: "Atlas", ok: true }] : [];
  const row = (what: string, detail = "") => void log.unshift({ at: Date.now() / 1000, what, detail, by: "you", ok: true });
  const report: FixerReport = { healed: [], items: [item("git", "Git", true, "Ready."), item("github", "GitHub", true, "Signed in as you."), item("claude", "Claude Code", true, "Ready."), item("disk", "Free disk space", true, "120 GB free."), item("computer", "Control of this computer", true, "On."), item("voice", "Real voice", null, "No ElevenLabs key yet.", "setup"), item("calendar", "Your calendar", demo ? true : null, demo ? "Connected." : "Not connected yet.", demo ? "" : "setup"), item("accounts", "Your other accounts", demo ? true : null, demo ? "Connected: Jira, Database, Render." : "None is connected yet.", "setup"), item("chat", "Teams, Slack and phone", null, "Not set up yet.", "setup")] };
  const memory: MemoryLine[] = demo ? [{ id: "m1", scope: "all", kind: "rule", text: "Show money in rupees", from: "you", at: ago(3000) }, { id: "m2", scope: "you/shop", kind: "fact", text: "The tests run with: npm test", from: "earlier work", at: ago(200) }] : [];
  const none = { jobs: 0, tokens: 0, cost: 0 };
  const budget: BudgetView = { limit: null, route: true, today: demo ? { jobs: 2, tokens: 48200, cost: 0.31 } : none, days: Array.from({ length: 14 }, (_, i) => ({ day: new Date(Date.now() - (13 - i) * 86_400_000).toISOString().slice(0, 10), ...(demo ? { jobs: i % 4, tokens: (i % 4) * 21000, cost: (i % 4) * 0.14 } : none) })), models: demo ? [{ model: "claude-sonnet", jobs: 9, tokens: 260000, cost: 1.7 }, { model: "claude-haiku", jobs: 6, tokens: 90000, cost: 0.1 }] : [], guess: { small: null, code: demo ? { jobs: 9, tokens: 24000, cost: 0.15, s: 190 } : null, build: null } };
  // Mock builds: nothing is written; the steps go by in a few seconds
  const apps: LocalProject[] = [{ name: "leave-tracker", title: "Leave tracker", at: "2026-12-20T09:00:00Z", checks: { tests: 6, browser: true }, problems: [], summary: "Shows who is away this month. You type the names in." }];
  const watched: LocalSite[] = delayMs <= 0 ? [] : [
    { name: "Atlas", url: "https://atlas.example.com/", up: true, why: "", status: 200, ms: 310, at: Date.now() / 1000 - 90, since: Date.now() / 1000 - 9000, was_down_s: null },
    { name: "Talent Pool", url: "https://talentpool.example.com/", up: false, why: "it answers with error 503", status: 503, ms: null, at: Date.now() / 1000 - 60, since: Date.now() / 1000 - 700, was_down_s: null },
  ];
  let build: { id: string; title: string; t0: number; off: boolean; done: boolean } | null = null;
  return {
    generate: async (body, onEvent, o) => {
      const s = o?.signal;
      if (body.prompt.toLowerCase().includes("slow")) await sleep(60_000, s); // lets Stop be tried
      const t0 = Date.now();
      const words = ["The", "documents", "say", "so", "[1]."];
      let text = "";
      for (const w of words) {
        await pause(s);
        const piece = (text ? " " : "") + w;
        text += piece;
        onEvent({ type: "token", text: piece });
      }
      onEvent({ type: "stats", tokens: words.length, tokens_per_s: 41.6, model: "qwen2.5:7b-instruct" });
      onEvent({ type: "done", text, tokens_out: words.length, tokens_per_s: 41.6, model: "qwen2.5:7b-instruct", seconds: Math.max(0.1, (Date.now() - t0) / 1000) });
    },
    // The first call "starts" Ollama; later calls find it running. Mock only: nothing real is started.
    ollamaStart: async () => {
      const started = !ollamaStarted;
      ollamaStarted = true;
      return { available: true, models: ["qwen2.5:7b-instruct"], started, hint: null };
    },
    openPrs: async () => ({ open: 2, items: [] }),
    apps: async () => ["notepad", "reports"],
    openApp: async (name) => {
      if (!["notepad", "reports"].includes(name.toLowerCase())) throw new ApiError({ status: 404, code: "not_allowed", message: "That name is not in your apps.json." });
    },
    health: async (o) => ({
      ok: true,
      version: "mock-0.1",
      offline: false,
      token_ok: !!o?.token || !!readLocalConfig()?.token,
      engines: [
        { id: "ollama", available: true, installed: true, models: ["qwen2.5-coder:7b"], model: "qwen2.5-coder:7b" },
        { id: "claude", available: false },
      ],
    }),
    computer: async () => ({ on: true, works: true, programs: ["google chrome", "notepad", "excel", "word"] }),
    computerDo: async (action, name) =>
      action === "find-file" ? { say: "", files: [{ id: "a", name: "Budget 2026.xlsx", folder: "Documents" }, { id: "b", name: "budget old.xlsx", folder: "Downloads" }] } : { say: action === "health" ? "120.0 of 500 gigabytes are free on the main disk." : `Demo only: ${action} ${name}`.trim() + "." },
    sites: async () => [...watched],
    addSite: async (name, url) => {
      watched.push({ name, url: url.includes("://") ? url : `https://${url}/`, up: null, why: "", status: null, ms: null, at: null, since: null, was_down_s: null });
      return [...watched];
    },
    removeSite: async (name) => {
      watched.splice(watched.findIndex((x) => x.name === name), 1);
      return [...watched];
    },
    checkSites: async () => {
      await sleep(400);
      for (const x of watched) if (x.up === null) Object.assign(x, { up: true, status: 200, ms: 240, at: Date.now() / 1000, since: Date.now() / 1000 });
      return [...watched];
    },
    day: async (tomorrow) => {
      const at = (h: number, m = 0) => Math.floor(new Date().setHours(h, m, 0, 0) / 1000) + (tomorrow ? 86400 : 0);
      return { on: delayMs > 0, events: delayMs > 0 ? [{ what: "Stand-up", where: "Room 2", all_day: false, start: at(10), end: at(10, 15) }, { what: "Review with Raj", where: "", all_day: false, start: at(16), end: at(17) }] : [], missed: 0 };
    },
    askScreen: async () => "Demo only: no picture was taken.",
    typeText: async (text, where) => `Demo only: “${text}” in ${where}.`,
    draftMail: async (what) => ({ subject: "Demo", text: `Hi,\n\n${what.trim()}\n\nBest regards` }),
    fileColumns: async () => ["Date", "Region", "Amount"],
    projects: async () => ({ folder: "C:\\Users\\you\\Atlas Projects", running: build && !build.done && !build.off ? build.id : null, projects: [...apps] }),
    startBuild: async (body) => {
      build = { id: "mock-build-" + ++seq, title: "title" in body ? body.title : (apps.find((a) => a.name === body.project)?.title ?? ""), t0: Date.now(), off: false, done: false };
      return { id: build.id, document: "document" in body && !!body.document };
    },
    buildPlace: async () => ({ ready: true, repo: "you/atlas-apps", why: "" }),
    openProject: async () => {},
    undoProject: async () => {},
    projectPicture: async () => null,
    startJob: async (req) => {
      if (!/^https:\/\/github\.com\/[^/]+\/[^/]+$/.test(req.repo))
        throw new ApiError({ status: 422, code: "bad_repo", message: "The repository address is not valid." });
      if (!req.trust_repo) throw new ApiError({ status: 400, code: "repo_not_trusted", message: "Confirm that you trust this repository." });
      const id = "mock-job-" + ++seq;
      let decide!: MockJob["decide"];
      const decision = new Promise<Decision | null>((r) => (decide = r));
      const t = req.task.toLowerCase();
      jobs.set(id, { req, decision, decide, risky: t.includes("risky") ? ["package.json"] : [], truncated: t.includes("huge"), status: "running" });
      return { id };
    },
    streamEvents: async (id, onEvent, o) => {
      const job = jobs.get(id);
      if (!job) throw new ApiError({ status: 404, code: "not_found", message: "Job not found." });
      const s = o?.signal;
      const emit = async (e: LocalJobEvent) => {
        onEvent(e);
        await pause(s);
      };
      const task = job.req.task.toLowerCase();
      try {
        await emit({ type: "step", name: "clone", status: "running" });
        await emit({ type: "step", name: "clone", status: "done" });
        await emit({ type: "step", name: "plan", status: "running" });
        await emit({ type: "team", agents: [{ id: "lead", name: "Task manager", state: "done", note: "small enough for one", seconds: 3 }] });
        if (task.includes("slow")) await sleep(60_000, s);
        await emit({ type: "token", text: "Mock plan: change the greeting " });
        await emit({ type: "stats", tokens: 12, tokens_per_s: 42, engine: "ollama", model: "qwen2.5-coder:7b" });
        await emit({ type: "token", text: "in src/greeting.ts." });
        await emit({ type: "stats", tokens: 20, tokens_per_s: 41.6, engine: "ollama", model: "qwen2.5-coder:7b" });
        await emit({ type: "step", name: "plan", status: "done" });
        await emit({ type: "step", name: "edit", status: "running" });
        await emit({ type: "file", path: "src/greeting.ts", action: "modified" });
        await emit({ type: "diff", patch: PATCH });
        await emit({ type: "step", name: "edit", status: "done" });
        await emit({ type: "step", name: "test", status: "running" });
        if (task.includes("fail")) {
          await emit({ type: "test", command: "npm test", passed: false, output_tail: "FAIL src/greeting.test.ts\n  expected 'Hello, Sam!' but got 'Hello Sam'" });
          await emit({ type: "step", name: "test", status: "failed" });
          onEvent({ type: "error", code: "tests_failed", message: "The tests failed, so nothing was pushed." });
          return;
        }
        await emit({ type: "test", command: "npm test", passed: true, output_tail: "Tests  3 passed (3)" });
        await emit({ type: "step", name: "test", status: "done" });
        await emit({ type: "step", name: "review", status: "running" });
        await emit({ type: "step", name: "review", status: "done" });
        job.status = "awaiting_approval";
        await emit({ type: "awaiting_approval", branch: "atlas-fixer/greeting", files: ["src/greeting.ts", ...job.risky], risky_files: job.risky, diff_truncated: job.truncated });
        let d: Decision | null = null;
        for (let failed = false; ; ) {
          d = await Promise.race([
            job.decision,
            new Promise<null>((r) => s?.addEventListener("abort", () => r(null), { once: true })),
          ]);
          if (!d) return; // discarded or stopped
          if (task.includes("nowrite") && !failed) {
            failed = true;
            job.decision = new Promise<Decision | null>((r) => (job.decide = r));
            onEvent({ type: "approve_failed", code: "no_write_access", message: "GitHub is signed in as you, which cannot push to this repository." });
            continue;
          }
          if (task.includes("pushrefused") && !failed) {
            failed = true;
            job.decision = new Promise<Decision | null>((r) => (job.decide = r));
            onEvent({ type: "approve_failed", message: "GitHub refused the push. Check your access, then try again." });
            continue;
          }
          break;
        }
        job.status = "done";
        onEvent({
          type: "done",
          branch: "atlas-fixer/greeting",
          pr_url: d.open_pr ? "https://github.com/example/demo/pull/7" : null,
          task_updated: d.update_task,
          summary: "Changed the greeting to include a comma and an exclamation mark.",
        });
      } catch (e) {
        if ((e as { name?: string }).name === "AbortError") return;
        throw e;
      }
    },
    githubStatus: async (repo) => ({ active: "you", accounts: ["you"], repo, owner: "you", permission: "ADMIN", can_push: true }),
    githubSwitch: async () => undefined,
    approve: async (id, body) => {
      const j = jobs.get(id);
      if (!j) throw new ApiError({ status: 404, code: "not_found", message: "Job not found." });
      if (j.truncated) throw new ApiError({ status: 409, code: "diff_too_large", message: "The change is too large to review." });
      if (j.risky.length && !body.confirm_risky) throw new ApiError({ status: 409, code: "risky_files", message: "Confirm the risky files." });
      j.decide(body);
    },
    pilot: async () => structuredClone(pilot),
    savePilot: async (s) => {
      if (s.on && !s.projects.length) throw new ApiError({ status: 400, code: "no_project", message: "Add a project first." });
      Object.assign(pilot, structuredClone(s));
      return structuredClone(pilot);
    },
    lookPilot: async () => structuredClone(pilot),
    report: async () => structuredClone(report),
    heal: async () => structuredClone(report),
    memory: async () => [...memory],
    addMemory: async (text, scope) => (memory.unshift({ id: String(++seq), scope, kind: "rule", text, from: "you", at: Date.now() / 1000 }), [...memory]),
    changeMemory: async (id, text) => (memory.forEach((m) => m.id === id && Object.assign(m, { text, from: "you" })), [...memory]),
    removeMemory: async (id) => (memory.splice(memory.findIndex((m) => m.id === id), 1), [...memory]),
    estimate: async (task) => ({ kind: /typo|text/.test(task) ? "small" : "code", small_first: /typo|text/.test(task), known: demo, jobs: demo ? 9 : 0, left: null, ...(demo ? { low: 0.06, usual: 0.15, high: 0.42, tokens: 24000, s: 190 } : {}) }),
    undoPr: async (url) => (row("Took a pull request back", url), { say: "I closed the pull request. Nothing was merged.", url }),
    lookup: async (q) => ({ say: `Demo only: here would be what the internet says about ${q}.`, pages: [] }),
    understand: async () => {
      throw new ApiError({ status: 503, code: "no_ai", message: "This demo has no AI for free words. Say, for example: build me a sales dashboard." });
    },
    log: async () => [...log],
    work: async () => ({ ...work }),
    setWork: async (web, sandbox) => (Object.assign(work, { web, sandbox }), { ...work }),
    accounts: async () => ["Gmail", "Jira", "Figma", "Database", "Render", "Vercel"].map((name) => ({ id: name.toLowerCase(), name, on: demo && ["Jira", "Database", "Render"].includes(name) })),
    readAccount: async (id) => {
      if (id === "jira") return { say: "2 open tasks for you in Jira.", rows: [{ title: "SHOP-12: The cart loses items", note: "To do", url: "https://example.atlassian.net/browse/SHOP-12" }, { title: "SHOP-9: Add a filter", note: "In progress", url: "https://example.atlassian.net/browse/SHOP-9" }] };
      if (id === "render") return { say: "Render: 1 project, no failed deploy.", rows: [{ title: "atlas-api", note: "Live, 2026-12-24 10:12", url: "", bad: false }] };
      if (id === "database") return { say: "2 tables in the database.", rows: [{ title: "public.orders", note: "about 1,204 rows", url: "" }, { title: "public.customers", note: "about 310 rows", url: "" }] };
      throw new ApiError({ status: 409, code: "not_connected", message: "That account is not connected yet." });
    },
    askDatabase: async () => ({ say: "2 rows.", sql: "SELECT city, count(*) FROM public.orders GROUP BY city", columns: ["city", "count"], table: [["Pune", "31"], ["Goa", "12"]] }),
    backups: async () => structuredClone(copies),
    setBackups: async (on) => (Object.assign(copies, { on }), structuredClone(copies)),
    backupNow: async () => (copies.files.unshift({ name: "atlas-20261224-101500.dump", size: 482000, at: Date.now() / 1000 }), structuredClone(copies)),
    budget: async () => structuredClone(budget),
    setBudget: async (limit, route) => (Object.assign(budget, { limit, route }), structuredClone(budget)),
    openEditor: async () => undefined,
    getJob: async (id) => {
      if (build?.id === id) {
        const s = (Date.now() - build.t0) / 1000;
        const agent = (id: string, name: string, from: number, to: number) => ({ id, name, note: id === "qa" && s > to ? "2 findings" : "", state: s < from ? ("waiting" as const) : s < to ? ("working" as const) : ("done" as const), seconds: Math.max(0, Math.round(Math.min(s, to) - from)) });
        const team = [
          agent("lead", "Task manager", 0, 1), agent("architect", "Architect", 1, 2.2), agent("ui-ux-designer", "UI/UX designer", 2.2, 5), agent("frontend-dev", "Frontend developer", 2.2, 5.4),
          agent("calculations", "Developer, calculations", 2.2, 4.4), agent("data-engineer", "Data engineer", 2.2, 4), agent("qa-engineer", "QA engineer", 2.2, 5), agent("docs-writer", "Docs writer", 2.2, 3.6),
          ...(s < 5.4 ? [] : [agent("review-code", "Code reviewer", 5.4, 7), agent("qa", "QA reviewer", 5.4, 7), agent("review-ux", "UX designer", 5.4, 7.6), agent("review-security", "Security reviewer", 5.4, 7)]),
        ];
        const base = { title: build.title, seconds: Math.round(s), agents: team };
        if (build.off) return { ...base, status: "cancelled" };
        if (s < 9) return { ...base, status: "running", step: s < 1 ? "plan" : s < 5 ? "edit" : s < 8 ? "test" : "review" };
        const name = build.title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
        const checks = { tests: 7, browser: true };
        if (!build.done) {
          build.done = true;
          const old = apps.findIndex((a) => a.title === build!.title);
          if (old >= 0) apps.splice(old, 1);
          apps.unshift({ name, title: build.title, at: new Date().toISOString(), checks, problems: [], summary: "Demo only: nothing was really built." });
        }
        return { ...base, status: "done", result: { project: name, title: build.title, checks, problems: [] } };
      }
      const j = jobs.get(id);
      if (!j) throw new ApiError({ status: 404, code: "not_found", message: "Job not found." });
      return { status: j.status };
    },
    cancel: async (id) => {
      if (build?.id === id) build.off = true;
      jobs.get(id)?.decide(null);
    },
  };
}
