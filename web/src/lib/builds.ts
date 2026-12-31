import { useEffect, useSyncExternalStore } from "react";
import { ApiError, type Api, type BuildRequest, type LocalJobInfo, type LocalProject, type TeamAgent } from "../api";
import { useApp } from "../context";
import { linked, useLinked } from "./linked";
import { staysHere } from "./understand";
import { addNews } from "./news";

/**
 * New apps that Atlas Fixer builds on this computer ("build me a sales dashboard"). The work goes on there also when this page is
 * closed; this store only looks at it, and tells the admin when it is ready.
 */
export interface Building {
  id: string;
  title: string;
  step: string;
  seconds: number;
  /** Empty: one agent does it alone (a local model, or a change). */
  agents: TeamAgent[];
}
interface State {
  projects: LocalProject[] | null;
  folder: string;
  building: Building | null;
  /** The last one that did not work. */
  failed: string;
  /** How the last one ended, by its id: titles repeat ("Leave policy", then "Leave policy 2"). */
  ended: { id: string; project?: string; failed?: string } | null;
  /** How builds ended, by job id: the chat of a build still says it after a reload, or when Atlas Fixer forgot the job. */
  ends: Record<string, BuildEnd>;
}
export type BuildEnd = { title: string; project: string; checks: LocalProject["checks"]; problems: string[] } | { failed: string };
const ENDS = "atlas-build-ends";
function readEnds(): Record<string, BuildEnd> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(ENDS) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, BuildEnd>) : {};
  } catch {
    return {};
  }
}
/** The newest 20 are kept. */
export function recordEnd(id: string, end: BuildEnd) {
  const ends = Object.fromEntries([...Object.entries(state.ends).filter(([k]) => k !== id), [id, end]].slice(-20));
  try {
    localStorage.setItem(ENDS, JSON.stringify(ends));
  } catch {
    /* storage can be blocked: then it is only kept while this page is open */
  }
  set({ ends });
}
export function notBuilt(title: string, message?: string): string {
  const why = message ? ` ${message.charAt(0).toUpperCase()}${message.slice(1)}.` : "";
  return `${title} was not built.${why}`.replace(/\.\.$/, ".");
}
export const STEPS: Record<string, string> = { plan: "Getting ready", edit: "Writing the app", build: "Testing and building it on GitHub", test: "Testing it", review: "Saving it" };
const POLL_MS = 3000;
const KEY = "atlas-build"; // the build that is running, so that its end is told also after a reload
function keep(b: Building | null) {
  try {
    if (b) localStorage.setItem(KEY, JSON.stringify({ id: b.id, title: b.title }));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage can be blocked: then it is only told while this page is open */
  }
}
function kept(): Building | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return typeof v?.id === "string" && typeof v.title === "string" ? { id: v.id, title: v.title, step: "", seconds: 0, agents: [] } : null;
  } catch {
    return null;
  }
}

let state: State = { projects: null, folder: "", building: null, failed: "", ended: null, ends: readEnds() };
const listeners = new Set<() => void>();
const set = (s: Partial<State>) => {
  if ("building" in s && s.building?.id !== state.building?.id) keep(s.building ?? null);
  state = { ...state, ...s };
  listeners.forEach((l) => l());
};
export const buildsNow = () => state;
export function useBuilds(): State {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => void listeners.delete(l)),
    () => state,
    () => state,
  );
}

const fromJob = (id: string, j: LocalJobInfo): Building => ({ id, title: j.title ?? "app", step: j.step ?? "", seconds: j.seconds ?? 0, agents: j.agents ?? [] });

/** Reads the list of apps, and finds a build that is still running (after a reload of the page). */
export async function refreshProjects(api: Api): Promise<void> {
  const local = api.local;
  if (!local?.projects) return;
  const r = await local.projects();
  set({ projects: r.projects, folder: r.folder });
  if (r.running && state.building?.id !== r.running) set({ building: fromJob(r.running, await local.getJob(r.running)) });
}

/** The model the person chose writes the app too: a local choice must not send their words or their document to Claude. */
function chosenEngine(): { engine?: "ollama" } {
  // Ollama is the only model on this computer that Atlas Fixer can use. Otherwise Fixer tries Claude first by itself.
  return staysHere() ? { engine: "ollama" } : {};
}

/** Gives the id of the job, for its chat. */
export async function startBuild(api: Api, body: BuildRequest, title: string): Promise<string> {
  const { id, document } = await api.local!.startBuild!({ ...body, ...chosenEngine() });
  if ("document" in body && body.document && !document) {
    // An older Atlas Fixer would build something that has nothing to do with the document
    await api.local!.cancel(id).catch(() => {});
    throw new ApiError({ status: 409, code: "fixer_old", message: "Your Atlas Fixer is too old to use a document, so I stopped the build. Update it, start it again, and say it again." });
  }
  set({ building: { id, title, step: "", seconds: 0, agents: [] }, failed: "", ended: null });
  return id;
}
/** Asks for a stop, then looks what became of it: the computer only takes note of the wish, and a build can be finished first. */
export async function stopBuild(api: Api, ms = 6000): Promise<"stopped" | "finished" | "asked"> {
  const b = state.building;
  if (!b) return "finished";
  // A computer that takes the call and never replies must not hold this up for ever
  const inTime = <T,>(p: Promise<T>, left: number): Promise<T> => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("late")), left))]);
  await inTime(api.local!.cancel(b.id), ms);
  for (const end = Date.now() + ms; ; ) {
    const j = await inTime(api.local!.getJob(b.id), Math.max(end - Date.now(), 500)).catch(() => null);
    if (j?.status === "cancelled") {
      recordEnd(b.id, { failed: `${b.title} was stopped.` });
      if (state.building?.id === b.id) set({ building: null, ended: { id: b.id } });
      return "stopped";
    }
    if (j?.status === "done" || j?.status === "error") return "finished";
    if (Date.now() >= end) return "asked";
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** "The designer and the tester are working." Empty without a team. */
export function teamLine(agents: TeamAgent[]): string {
  const now = agents.filter((a) => a.state === "working").map((a) => a.name);
  if (!now.length) return "";
  return now.length === 1 ? `The ${now[0]} is working.` : `${now.length} agents are working at the same time: ${now.slice(0, -1).join(", ")} and ${now[now.length - 1]}.`;
}

/** What was really checked. Nothing is claimed that this computer could not test. */
export function checkedLine(c: LocalProject["checks"], problems: string[]): string {
  if (problems.length) return `${problems.length === 1 ? "One check" : `${problems.length} checks`} did not pass, so something in it may not work.`;
  const n = c.tests ? `${c.tests} tests passed` : "";
  if (c.browser) return n ? `${n}, and it opened in a browser without errors.` : "It opened in a browser without errors.";
  return n ? `${n}. It was not opened in a browser.` : "It was not tested: this computer has no browser or Node that Atlas can use for that.";
}

async function look(api: Api): Promise<void> {
  const b = state.building;
  if (!b || !api.local) return;
  const broke = (failed: string) => {
    recordEnd(b.id, { failed });
    set({ building: null, failed, ended: { id: b.id, failed } });
  };
  let j: LocalJobInfo;
  try {
    j = await api.local.getJob(b.id);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) broke(`Atlas Fixer was restarted, so ${b.title} was not finished.`);
    return; // not reachable for a moment: look again
  }
  if (state.building?.id !== b.id) return;
  if (j.status === "done" && j.result) {
    const r = j.result;
    recordEnd(b.id, { title: r.title, project: r.project, checks: r.checks, problems: r.problems });
    set({ building: null, ended: { id: b.id, project: r.project } });
    addNews({ id: `build-${b.id}`, text: `the app ${r.title} is ready. ${checkedLine(r.checks, r.problems)}`, alert: false, project: r.project });
    await refreshProjects(api).catch(() => {});
  } else if (j.status === "error" || j.status === "done") {
    const failed = notBuilt(b.title, j.error?.message);
    broke(failed);
    addNews({ id: `build-${b.id}`, text: failed, alert: false });
  } else if (j.status === "cancelled") {
    recordEnd(b.id, { failed: `${b.title} was stopped.` });
    set({ building: null, ended: { id: b.id } });
  } else set({ building: { ...fromJob(b.id, j), title: j.title ?? b.title } });
}

/** Runs once for a signed-in admin, on every page. Without Atlas Fixer in the settings it does nothing. */
export function useBuildWatch(enabled: boolean) {
  const { api } = useApp();
  const isLinked = useLinked(); // starts again when the computer comes within reach
  useEffect(() => {
    if (!enabled || !api.local?.projects) return;
    if (linked()) {
      const b = kept();
      if (b) set({ building: b });
      void refreshProjects(api).catch(() => {});
    }
    let busy = false;
    const t = window.setInterval(() => {
      if (busy || !state.building) return;
      busy = true;
      void look(api).finally(() => (busy = false));
    }, POLL_MS);
    return () => {
      window.clearInterval(t);
      state = { projects: null, folder: "", building: null, failed: "", ended: null, ends: readEnds() }; // signed out; the build goes on, and is remembered
    };
  }, [enabled, api, isLinked]);
}

/** Why nothing can be built right now, or "" when it can. */
export async function whyNotBuild(api: Api): Promise<string> {
  const local = api.local;
  if (!local?.startBuild) return "Atlas Fixer is not set up on this computer.";
  try {
    await refreshProjects(api);
    if (state.building) return `I am still building ${state.building.title}. One at a time.`;
    const h = await local.health();
    if (!h.engines.some((e) => e.available)) return "There is no AI on this computer that can build. Install Claude Code or a local model first.";
    // Said before the plan, not after the Yes
    if (staysHere() && !h.engines.some((e) => e.id === "ollama" && e.available)) return "You chose a model on this computer, and Ollama is not running. Start Ollama, or choose another model.";
    return "";
  } catch (e) {
    if (e instanceof ApiError && (e.code === "not_you" || e.code === "phone_off")) return e.message;
    if (e instanceof ApiError && e.code === "local_not_configured") return "Atlas Fixer, the program on your computer that builds, is not connected. Open the Code page and connect it first.";
    if (e instanceof ApiError && e.status === 404) return "Your Atlas Fixer is too old for this. Update it, then start it again.";
    return e instanceof ApiError && e.code === "local_token" ? e.message : "Atlas Fixer, the program on your computer that builds, does not answer. Start it: open a terminal in the fixer folder and run python -m atlas_fixer.";
  }
}
