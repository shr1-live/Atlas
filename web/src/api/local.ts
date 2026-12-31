import { ApiError, isAbort } from "./errors";
import { readSse } from "./http";
import { readLocalConfig, normalizeLocalUrl } from "../lib/localAgent";
import type { AccountRead, BackupView, BudgetView, BuildPlace, DatabaseAnswer, Estimate, LogRow, Work, WorkSettings, FixerReport, MemoryLine, Pilot, DayPlan, ComputerInfo, FoundFile, GithubStatus, LocalAgentApi, LocalCallOptions, LocalGenEvent, LocalHealth, LocalJobEvent, LocalJobInfo, LocalProject, LocalSite, OllamaStartResult, OpenPrs, RealVoiceInfo } from "./types";

const EVENTS = new Set(["step", "team", "page", "token", "stats", "file", "test", "diff", "awaiting_approval", "approve_failed", "done", "error"]);

/** Client for Atlas Fixer on this laptop. The token goes only in X-Atlas-Local-Token, only to 127.0.0.1 or localhost. */
export function createLocalAgent(fetchImpl?: typeof fetch): LocalAgentApi {
  const target = (o?: LocalCallOptions) => {
    const cfg = readLocalConfig();
    const url = o?.url !== undefined ? normalizeLocalUrl(o.url) : (cfg?.url ?? null);
    const token = o?.token ?? cfg?.token ?? "";
    if (!url) throw new ApiError({ status: 0, code: "local_not_configured", message: "Atlas Fixer is not set up. Add its address and token in Settings." });
    return { url, token };
  };
  async function call(method: string, path: string, o?: LocalCallOptions, body?: unknown, accept = "application/json"): Promise<Response> {
    const { url, token } = target(o);
    const headers: Record<string, string> = { Accept: accept, "X-Atlas-Local-Token": token };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await (fetchImpl ?? fetch)(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: o?.signal });
    } catch (e) {
      if (isAbort(e)) throw e;
      throw new ApiError({ status: 0, code: "local_unreachable", message: "Atlas Fixer did not answer." });
    }
    if (!res.ok) {
      let message = "";
      let code = "http_" + res.status;
      try {
        const b = (await res.json()) as { error?: { code?: unknown; message?: unknown }; detail?: unknown };
        if (typeof b.error?.message === "string") message = b.error.message;
        if (typeof b.error?.code === "string") code = b.error.code;
        const d = b.detail as { code?: unknown; message?: unknown } | string | undefined; // the agent may also answer { detail: ... }
        if (d && typeof d === "object") {
          if (typeof d.code === "string") code = d.code;
          if (typeof d.message === "string" && !message) message = d.message;
        } else if (typeof d === "string" && !message) message = d;
      } catch {
        /* not JSON */
      }
      if (res.status === 401 || (res.status === 403 && code !== "computer_off")) {
        code = "local_token";
        message = "Atlas Fixer refused the token. Check it in Settings.";
      }
      throw new ApiError({ status: res.status, code, message });
    }
    return res;
  }
  const lines = async (r: Response) => ((await r.json()) as { lines: MemoryLine[] }).lines;
  const GEN = new Set(["token", "stats", "done", "error"]);
  return {
    generate: async (body, onEvent, o) => {
      const res = await call("POST", "/v1/generate", o, body, "text/event-stream");
      if (!res.body) return;
      await readSse(res.body, ({ event, data }) => {
        if (!GEN.has(event) || typeof data !== "object" || data === null) return;
        onEvent({ ...(data as object), type: event } as LocalGenEvent);
      });
    },
    ollamaStart: async (o) => (await (await call("POST", "/v1/ollama/start", o, {})).json()) as OllamaStartResult,
    apps: async (o) => ((await (await call("GET", "/v1/apps", o)).json()) as { apps: string[] }).apps,
    openPrs: async (o) => (await (await call("GET", "/v1/github/prs", o)).json()) as OpenPrs,
    openApp: async (name, o) => void (await call("POST", "/v1/apps/open", o, { name })),
    health: async (o) => (await (await call("GET", "/health", o)).json()) as LocalHealth,
    computer: async (o) => (await (await call("GET", "/v1/computer", o)).json()) as ComputerInfo,
    computerDo: async (action, name, yes, o) => (await (await call("POST", "/v1/computer", o, { action, name, yes })).json()) as { say: string; files?: FoundFile[] },
    sites: async (o) => ((await (await call("GET", "/v1/sites", o)).json()) as { sites: LocalSite[] }).sites,
    addSite: async (name, url, o) => ((await (await call("POST", "/v1/sites", o, { name, url })).json()) as { sites: LocalSite[] }).sites,
    removeSite: async (name, o) => ((await (await call("POST", "/v1/sites/remove", o, { name })).json()) as { sites: LocalSite[] }).sites,
    checkSites: async (name, o) => ((await (await call("POST", "/v1/sites/check", o, { name: name ?? null })).json()) as { sites: LocalSite[] }).sites,
    voice: async (o) => (await (await call("GET", "/v1/voice", o)).json()) as RealVoiceInfo,
    voiceSay: async (text, voice, speed, o) => (await call("POST", "/v1/voice", o, { text, voice, speed }, "audio/mpeg")).arrayBuffer(),
    day: async (tomorrow, o) => (await (await call("GET", tomorrow ? "/v1/day/tomorrow" : "/v1/day", o)).json()) as DayPlan,
    askScreen: async (question, yes, o) => ((await (await call("POST", "/v1/screen", o, { question, yes })).json()) as { say: string }).say,
    typeText: async (text, where, yes, o) => ((await (await call("POST", "/v1/type", o, { text, where, yes })).json()) as { say: string }).say,
    draftMail: async (what, o) => (await (await call("POST", "/v1/draft", o, { what })).json()) as { subject: string; text: string },
    fileColumns: async (id, o) => ((await (await call("POST", "/v1/files/columns", o, { file: id })).json()) as { columns: string[] }).columns,
    projects: async (o) => (await (await call("GET", "/v1/projects", o)).json()) as { folder: string; running: string | null; projects: LocalProject[] },
    startBuild: async (body, o) => (await (await call("POST", "/v1/builds", o, body)).json()) as { id: string; document?: boolean },
    buildPlace: async (o) => (await (await call("GET", "/v1/builds/place", o)).json()) as BuildPlace,
    openProject: async (name, folder = false, o) => void (await call("POST", "/v1/projects/open", o, { name, folder })),
    undoProject: async (name, o) => void (await call("POST", "/v1/projects/undo", o, { name })),
    projectPicture: async (name, o) => ((await (await call("GET", `/v1/projects/${encodeURIComponent(name)}/picture`, o)).json()) as { png: string | null }).png,
    startJob: async (body, o) => (await (await call("POST", "/v1/jobs", o, body)).json()) as { id: string },
    streamEvents: async (id, onEvent, o) => {
      const res = await call("GET", `/v1/jobs/${encodeURIComponent(id)}/events`, o, undefined, "text/event-stream");
      if (!res.body) return;
      await readSse(res.body, ({ event, data }) => {
        if (!EVENTS.has(event) || typeof data !== "object" || data === null) return; // unknown events are ignored
        onEvent({ ...(data as object), type: event } as LocalJobEvent);
      });
    },
    pilot: async (o) => (await (await call("GET", "/v1/autopilot", o)).json()) as Pilot,
    savePilot: async (s, o) => (await (await call("POST", "/v1/autopilot", o, s)).json()) as Pilot,
    lookPilot: async (o) => (await (await call("POST", "/v1/autopilot/look", o, {})).json()) as Pilot,
    report: async (o) => (await (await call("GET", "/v1/doctor", o)).json()) as FixerReport,
    heal: async (o) => (await (await call("POST", "/v1/doctor/heal", o, {})).json()) as FixerReport,
    memory: async (o) => lines(await call("GET", "/v1/memory", o)),
    addMemory: async (text, scope, o) => lines(await call("POST", "/v1/memory", o, { text, scope })),
    changeMemory: async (id, text, o) => lines(await call("POST", "/v1/memory/change", o, { id, text })),
    removeMemory: async (id, o) => lines(await call("POST", "/v1/memory/remove", o, { id })),
    budget: async (o) => (await (await call("GET", "/v1/budget", o)).json()) as BudgetView,
    setBudget: async (limit, route, o) => (await (await call("POST", "/v1/budget", o, { limit, route })).json()) as BudgetView,
    estimate: async (task, build = false, o) => (await (await call("POST", "/v1/estimate", o, { task, build })).json()) as Estimate,
    jobBack: async (id, o) => ((await (await call("POST", `/v1/jobs/${encodeURIComponent(id)}/back`, o, {})).json()) as { name: string }).name,
    undoPr: async (pr, o) => (await (await call("POST", "/v1/undo", o, { pr })).json()) as { say: string; url: string | null },
    lookup: async (question, o) => (await (await call("POST", "/v1/lookup", o, { question })).json()) as { say: string; pages: string[] },
    understand: async (said, repo, o) => (await (await call("POST", "/v1/understand", o, { said, repo, local: !!o?.here })).json()) as Work,
    log: async (o) => ((await (await call("GET", "/v1/log", o)).json()) as { rows: LogRow[] }).rows,
    work: async (o) => (await (await call("GET", "/v1/work", o)).json()) as WorkSettings,
    setWork: async (web, sandbox, o) => (await (await call("POST", "/v1/work", o, { web, sandbox })).json()) as WorkSettings,
    accounts: async (o) => ((await (await call("GET", "/v1/connections", o)).json()) as { accounts: { id: string; name: string; on: boolean }[] }).accounts,
    readAccount: async (id, o) => (await (await call("POST", "/v1/connections/read", o, { id })).json()) as AccountRead,
    askDatabase: async (question, o) => (await (await call("POST", "/v1/database", o, { question })).json()) as DatabaseAnswer,
    backups: async (o) => (await (await call("GET", "/v1/backups", o)).json()) as BackupView,
    setBackups: async (on, o) => (await (await call("POST", "/v1/backups", o, { on })).json()) as BackupView,
    backupNow: async (o) => (await (await call("POST", "/v1/backups/now", o, {})).json()) as BackupView,
    openEditor: async (id, o) => void (await call("POST", `/v1/jobs/${encodeURIComponent(id)}/vscode`, o, {})),
    getJob: async (id, o) => (await (await call("GET", `/v1/jobs/${encodeURIComponent(id)}`, o)).json()) as LocalJobInfo,
    approve: async (id, body, o) => void (await call("POST", `/v1/jobs/${encodeURIComponent(id)}/approve`, o, body)),
    githubStatus: async (repo, o) => (await (await call("GET", `/v1/github/status?repo=${encodeURIComponent(repo)}`, o)).json()) as GithubStatus,
    githubSwitch: async (login, o) => void (await call("POST", "/v1/github/switch", o, { login })),
    cancel: async (id, o) => void (await call("POST", `/v1/jobs/${encodeURIComponent(id)}/cancel`, o, {})),
  };
}
