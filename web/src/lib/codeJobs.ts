import { useSyncExternalStore } from "react";
import { ApiError, isAbort, type Api, type LocalJobEvent, type LocalJobRequest, type LocalStepName, type TeamAgent } from "../api";

/**
 * Live state of Atlas Fixer code jobs. It lives in memory only: it is never saved to the account chats, and the tab
 * keeps just a one-line summary (see chat.tsx). The chat holds a small item that points here by id.
 */
export type StepState = "waiting" | "running" | "done" | "failed" | "stopped";
export type JobStatus = "starting" | "running" | "awaiting" | "approving" | "done" | "failed" | "stopped" | "discarded";

export interface CodeJob {
  id: string;
  task: string;
  repo: string;
  engine: string;
  /** What "Open pull request" will also do to the task list. */
  updateTask: boolean;
  status: JobStatus;
  steps: Record<LocalStepName, StepState>;
  current: LocalStepName | null;
  /** Who works on it, when the agent says so. */
  team?: TeamAgent[];
  text: string;
  stats: { tokens: number; tokens_per_s: number | null; engine?: string; model?: string | null } | null;
  files: string[];
  /** What the agent did, in order (Read / Edit / Write on a path), newest last. */
  activity: { path: string; action: string }[];
  test: { command: string; passed: boolean; output_tail: string } | null;
  diff: string;
  approval: { branch: string; files: string[]; riskyFiles: string[]; diffTruncated: boolean; back: boolean } | null;
  /** Addresses that were read on the internet. */
  pages?: string[];
  /** The tests ran in a container without internet. */
  boxed?: boolean;
  result: { branch: string; pr_url: string | null; task_updated: boolean; summary: string } | null;
  error: { code: string; message: string } | null;
  /** The event stream dropped and Atlas is reconnecting. */
  reconnecting: boolean;
}

export const STEP_ORDER: LocalStepName[] = ["clone", "plan", "edit", "test", "review"];

const jobs = new Map<string, CodeJob>();
const controllers = new Map<string, AbortController>();
const jobRemote = new Map<string, string>();
const jobApi = new Map<string, Api>();
/** Stop pressed before the agent gave the job an id: cancel it as soon as the id arrives. */
const stopWanted = new Set<string>();
/** How many events of the agent's replayed stream were already applied (the agent replays all events on reconnect). */
const applied = new Map<string, number>();
const settlers = new Map<string, () => void>();

/** Waits in ms; tests change these to run fast. */
export const timing = { backoff: [1000, 2000, 4000, 8000, 8000], pollMs: 2000, pollMax: 90 };
const MAX_RECONNECTS = 5;
const TERMINAL: JobStatus[] = ["done", "failed", "stopped", "discarded"];
const isTerminal = (s: JobStatus) => TERMINAL.includes(s);
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export const useCodeJob = (id: string): CodeJob | undefined =>
  useSyncExternalStore(subscribe, () => jobs.get(id), () => jobs.get(id));

export const getCodeJob = (id: string) => jobs.get(id);

function patch(id: string, f: (j: CodeJob) => CodeJob) {
  const j = jobs.get(id);
  if (!j) return;
  jobs.set(id, f(j));
  emit();
}

const TEXT_MAX = 6000;
const DIFF_MAX = 200_000;

/** A short line for the tab's sessionStorage and the chat list (no code, no output). */
export function jobSummary(j: Pick<CodeJob, "task" | "status" | "result">): string {
  const t = j.task.length > 80 ? j.task.slice(0, 80) + "…" : j.task;
  const s =
    j.status === "done"
      ? j.result?.pr_url
        ? "pull request opened"
        : "finished"
      : j.status === "discarded"
        ? "discarded"
        : j.status === "stopped"
          ? "stopped"
          : j.status === "failed"
            ? "did not finish"
            : "in progress";
  return `Code job: ${t} (${s})`;
}

const endSteps = (steps: CodeJob["steps"], to: StepState) =>
  Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, v === "running" ? to : v])) as CodeJob["steps"];

function apply(id: string, e: LocalJobEvent) {
  patch(id, (j) => {
    switch (e.type) {
      case "step":
        return {
          ...j,
          status: j.status === "starting" ? "running" : j.status,
          current: e.status === "running" ? e.name : j.current,
          steps: { ...j.steps, [e.name]: e.status },
        };
      case "team":
        return { ...j, team: Array.isArray(e.agents) ? e.agents : j.team };
      case "page":
        return typeof e.url === "string" && e.url.startsWith("https://") && !j.pages?.includes(e.url) ? { ...j, pages: [...(j.pages ?? []), e.url].slice(-20) } : j;
      case "token":
        return { ...j, text: (j.text + e.text).slice(-TEXT_MAX) };
      case "stats":
        return { ...j, stats: { tokens: e.tokens, tokens_per_s: e.tokens_per_s, engine: e.engine, model: e.model } };
      case "file": {
        const last = j.activity[j.activity.length - 1];
        const activity = last && last.path === e.path && last.action === e.action ? j.activity : [...j.activity, { path: e.path, action: e.action }].slice(-60);
        return { ...j, activity, files: e.action !== "write" || j.files.includes(e.path) ? j.files : [...j.files, e.path] };
      }
      case "test":
        return { ...j, test: { command: e.command, passed: e.passed, output_tail: e.output_tail } };
      case "diff":
        return { ...j, diff: e.patch.slice(0, DIFF_MAX) };
      case "awaiting_approval":
        return {
          ...j,
          status: "awaiting",
          error: null,
          approval: {
            branch: e.branch,
            files: e.files,
            riskyFiles: Array.isArray(e.risky_files) ? e.risky_files.filter((f) => typeof f === "string") : [],
            diffTruncated: e.diff_truncated === true,
            back: e.back === true,
          },
          boxed: e.where === "sandbox",
        };
      case "approve_failed":
        // The job stays waiting for approval: show why, and allow another try.
        return {
          ...j,
          status: "awaiting",
          error: { code: typeof e.code === "string" && e.code ? e.code : "approve_failed", message: typeof e.message === "string" && e.message ? e.message : "The pull request could not be opened. You can try again." },
        };
      case "done":
        return { ...j, status: "done", steps: endSteps(j.steps, "done"), reconnecting: false, error: null, result: { branch: e.branch, pr_url: e.pr_url, task_updated: e.task_updated, summary: e.summary } };
      case "error":
        return { ...j, status: "failed", steps: endSteps(j.steps, "failed"), reconnecting: false, error: { code: e.code, message: e.message } };
    }
  });
}

const APPROVE_409: Record<string, string> = {
  risky_files: "Some of these files decide what runs. Tick “I reviewed these files”, then try again.",
  diff_too_large: "This change is too large to review here. Discard it, or split the task.",
};

function problem(err: unknown): { code: string; message: string } {
  if (err instanceof ApiError) {
    if (err.code === "local_unreachable")
      return { code: err.code, message: "Atlas Fixer stopped answering. Check that it is still running on your laptop." };
    if (err.code === "repo_not_trusted")
      return { code: err.code, message: "Atlas Fixer will only run a repository you have said you trust. Tick “I trust this repository” and try again." };
    if (err.code === "local_token")
      return { code: err.code, message: "The agent is running but did not accept the token. Check it in Settings." };
    if (err.status === 409)
      return { code: err.code, message: APPROVE_409[err.code] ?? "The job cannot be approved right now. It may already be finished or stopped." };
    return { code: err.code, message: err.message || "Atlas Fixer could not do that." };
  }
  return { code: "error", message: "Something went wrong with the code job." };
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), resolve()), { once: true });
  });

const ACTIVE: JobStatus[] = ["starting", "running", "awaiting", "approving"];
const active = (key: string) => {
  const s = jobs.get(key)?.status;
  return s !== undefined && ACTIVE.includes(s);
};

/** After "Open pull request": ask the agent for the job until it is done or failed, so the spinner cannot run forever. */
async function pollAfterApprove(key: string, remote: string, ctrl: AbortController) {
  const local = jobApi.get(key)?.local;
  if (!local) return;
  for (let i = 0; i < timing.pollMax; i++) {
    await sleep(timing.pollMs, ctrl.signal);
    if (ctrl.signal.aborted || jobs.get(key)?.status !== "approving") return;
    try {
      const info = await local.getJob(remote, { signal: ctrl.signal });
      if (jobs.get(key)?.status !== "approving") return;
      const st = String(info.status);
      if (st === "done") {
        apply(key, { type: "done", branch: info.branch ?? "", pr_url: info.pr_url ?? null, task_updated: info.task_updated === true, summary: info.summary ?? "The pull request step finished." });
        ctrl.abort();
        return;
      }
      if (st === "error" || st === "failed" || st === "cancelled") {
        apply(key, { type: "error", code: info.error?.code ?? "job_failed", message: info.error?.message ?? "Atlas Fixer could not open the pull request." });
        ctrl.abort();
        return;
      }
      if (st === "awaiting_approval") {
        apply(key, { type: "approve_failed", message: "The pull request could not be opened. You can try again." });
        return;
      }
    } catch (err) {
      if (isAbort(err)) return;
      const p = problem(err);
      if (p.code === "not_found" || p.code === "local_token") {
        apply(key, { type: "error", code: p.code, message: p.code === "not_found" ? "Atlas Fixer no longer has this job. It may have been restarted." : p.message });
        ctrl.abort();
        return;
      }
      // a short network drop: try again on the next round
    }
  }
  if (jobs.get(key)?.status === "approving") {
    apply(key, { type: "error", code: "approve_timeout", message: "Atlas Fixer did not finish opening the pull request. Check GitHub, then try the job again." });
    ctrl.abort();
  }
}

/**
 * Follow a job's events. When the stream ends while the job is still active (laptop sleep, agent restart), reconnect:
 * the agent replays every event from the start, so events already applied are skipped.
 */
async function follow(key: string, remote: string, ctrl: AbortController) {
  const local = jobApi.get(key)?.local;
  if (!local) return;
  let tries = 0;
  for (;;) {
    let seen = 0;
    const before = applied.get(key) ?? 0;
    try {
      await local.streamEvents(
        remote,
        (e) => {
          seen++;
          if (seen <= (applied.get(key) ?? 0)) return;
          applied.set(key, seen);
          apply(key, e);
        },
        { signal: ctrl.signal },
      );
    } catch (err) {
      if (isAbort(err) || ctrl.signal.aborted) return;
      const p = problem(err);
      if (p.code === "local_token" || p.code === "not_found" || p.code === "local_not_configured") {
        apply(key, { type: "error", code: p.code, message: p.code === "not_found" ? "Atlas Fixer no longer has this job. It may have been restarted." : p.message });
        return;
      }
    }
    if (ctrl.signal.aborted || !active(key)) return;
    if ((applied.get(key) ?? 0) > before) tries = 0; // it made progress: start counting again
    if (tries >= MAX_RECONNECTS) {
      apply(key, { type: "error", code: "stream_lost", message: "Atlas Fixer stopped sending updates. Check that it is still running on your laptop, then try again." });
      return;
    }
    patch(key, (j) => ({ ...j, reconnecting: true }));
    await sleep(timing.backoff[Math.min(tries, timing.backoff.length - 1)] ?? 1000, ctrl.signal);
    tries++;
    if (ctrl.signal.aborted || !active(key)) return;
    patch(key, (j) => ({ ...j, reconnecting: false }));
  }
}

function finish(key: string) {
  const j = jobs.get(key);
  if (j && isTerminal(j.status)) {
    controllers.delete(key);
    stopWanted.delete(key);
    // A lost stream can be retried: keep what Retry needs until it is used (or the jobs are reset).
    if (!(j.status === "failed" && j.error?.code === "stream_lost")) {
      jobRemote.delete(key);
      jobApi.delete(key);
      applied.delete(key);
    }
    const settle = settlers.get(key);
    settlers.delete(key);
    settle?.();
  }
}

/** Start a job and follow its events. Returns the job id used by the chat item. `onSettled` runs once when it ends. */
export function startCodeJob(
  api: Api,
  req: LocalJobRequest,
  /** onBegun: once, with null when Atlas Fixer took the job, else with the reason why not. */
  opts: { updateTask: boolean; onSettled: (j: CodeJob) => void; onBegun?: (problem: string | null) => void },
): string {
  const local = api.local;
  const key = "job-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
  const steps = Object.fromEntries(STEP_ORDER.map((s) => [s, "waiting"])) as Record<LocalStepName, StepState>;
  jobs.set(key, {
    id: key,
    task: req.task,
    repo: req.repo,
    engine: req.engine,
    updateTask: opts.updateTask,
    status: "starting",
    steps,
    current: null,
    text: "",
    stats: null,
    files: [],
    activity: [],
    test: null,
    diff: "",
    approval: null,
    result: null,
    error: null,
    reconnecting: false,
  });
  emit();
  const ctrl = new AbortController();
  controllers.set(key, ctrl);
  jobApi.set(key, api);
  settlers.set(key, () => {
    const j = jobs.get(key);
    if (j) opts.onSettled(j);
  });
  void (async () => {
    try {
      if (!local) throw new ApiError({ status: 0, code: "local_not_configured", message: "Atlas Fixer is not available here." });
      const remote = (await local.startJob(req, { signal: ctrl.signal })).id;
      if (!jobs.has(key) || stopWanted.has(key) || !active(key)) {
        // Stopped (or the person signed out) before the agent gave the job an id: do not leave it running on the laptop.
        try {
          await local.cancel(remote);
        } catch {
          /* the agent may be gone */
        }
        return;
      }
      jobRemote.set(key, remote);
      opts.onBegun?.(null);
      await follow(key, remote, ctrl);
      const j = jobs.get(key);
      // A stream that ended cleanly with the job finished needs nothing; anything else was handled in follow().
      if (j && j.status === "starting") apply(key, { type: "error", code: "stream_ended", message: "Atlas Fixer stopped sending updates before the job finished." });
    } catch (err) {
      if (!isAbort(err) && jobs.has(key) && !isTerminal(jobs.get(key)!.status)) {
        const p = problem(err);
        apply(key, { type: "error", code: p.code, message: p.message });
        opts.onBegun?.(p.message);
      }
    } finally {
      opts.onBegun?.("The job was stopped before it began."); // counts only when nothing was told before
      finish(key);
    }
  })();
  return key;
}

/** Stop a running job (or throw away one waiting for approval). Nothing is pushed. Does nothing to a finished job. */
export async function stopCodeJob(api: Api, key: string, status: "stopped" | "discarded" = "stopped") {
  const j = jobs.get(key);
  if (!j || isTerminal(j.status)) return;
  patch(key, (x) => ({ ...x, status, reconnecting: false, steps: endSteps(x.steps, "stopped") }));
  const remote = jobRemote.get(key);
  if (!remote) {
    // No id yet: the runner cancels the job the moment the id arrives. Do not abort the start request (it may be sent).
    stopWanted.add(key);
    return;
  }
  try {
    await (jobApi.get(key) ?? api).local?.cancel(remote);
  } catch {
    /* the agent may already be gone; the job is shown as stopped either way */
  }
  controllers.get(key)?.abort();
  finish(key);
}

export async function approveCodeJob(api: Api, key: string, openPr: boolean, confirmRisky = false, allowFork = false) {
  const j = jobs.get(key);
  const remote = jobRemote.get(key);
  if (!j || !remote || j.status !== "awaiting") return;
  patch(key, (x) => ({ ...x, status: "approving", error: null }));
  try {
    await api.local?.approve(remote, { open_pr: openPr, update_task: j.updateTask, ...(confirmRisky ? { confirm_risky: true } : {}), ...(allowFork ? { allow_fork: true } : {}) });
  } catch (err) {
    const p = problem(err);
    patch(key, (x) => ({ ...x, status: "awaiting", error: p }));
    return;
  }
  const ctrl = controllers.get(key);
  if (ctrl) void pollAfterApprove(key, remote, ctrl);
}

/** One step back: the agent shows the earlier change through the same events. */
export async function backCodeJob(key: string): Promise<string> {
  const remote = jobRemote.get(key);
  const local = jobApi.get(key)?.local;
  if (!remote || !local?.jobBack || jobs.get(key)?.status !== "awaiting") throw new Error("There is no earlier step.");
  return local.jobBack(remote);
}

/** Try again after "stopped sending updates": follow the same job from the start of its events. */
export function retryCodeJob(api: Api, key: string) {
  const j = jobs.get(key);
  const remote = jobRemote.get(key);
  if (!j || !remote || j.status !== "failed" || j.error?.code !== "stream_lost") return;
  const ctrl = new AbortController();
  controllers.set(key, ctrl);
  jobApi.set(key, api);
  applied.set(key, 0);
  patch(key, (x) => ({
    ...x,
    status: "running",
    error: null,
    steps: Object.fromEntries(STEP_ORDER.map((s) => [s, "waiting"])) as Record<LocalStepName, StepState>,
    current: null,
    text: "",
    files: [],
    activity: [],
    test: null,
    diff: "",
    approval: null,
  }));
  void follow(key, remote, ctrl).finally(() => finish(key));
}

/** Forget every job (sign-out, a different person, tests): stop the streams and cancel jobs still running on the laptop. */
export function resetCodeJobs() {
  for (const [key, j] of jobs) {
    if (isTerminal(j.status)) continue;
    const remote = jobRemote.get(key);
    const local = jobApi.get(key)?.local;
    if (remote && local) void local.cancel(remote).catch(() => {});
    // A job with no id yet is cancelled by its runner when the id arrives (it finds the job gone).
    if (remote) controllers.get(key)?.abort();
  }
  jobs.clear();
  jobRemote.clear();
  jobApi.clear();
  applied.clear();
  settlers.clear();
  stopWanted.clear();
  controllers.clear();
  emit();
}
