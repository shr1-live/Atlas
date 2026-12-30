import { ApiError } from "./errors";
import { viaServer } from "../lib/linked";
import type { AiApi, ComputerInfo, DayPlan, LocalAgentApi, LocalHealth, LocalJobInfo, LocalProject, LocalSite, RemoteOp } from "./types";

/** The same calls as on the computer itself, but through the server when this device has no Atlas Fixer of its own (a phone). */
export function withRemote(local: LocalAgentApi, ai: AiApi): LocalAgentApi {
  const order = (op: RemoteOp, body: Record<string, unknown> = {}) => ai.remote!.order(op, body);
  const info = () => order("info") as Promise<{ engines: LocalHealth["engines"]; computer: ComputerInfo; agenda: DayPlan }>;
  const here = <A extends unknown[], R>(f: (...a: A) => Promise<R>, far: (...a: A) => Promise<R>) => (...a: A) => (viaServer() ? far(...a) : f(...a));
  const only = async (): Promise<never> => {
    throw new ApiError({ status: 403, code: "not_from_phone", message: "That works only at the computer." });
  };
  /** Self-repair, memory, cost and keys are ruled at the computer only. */
  const own = Object.fromEntries(
    (["pilot", "savePilot", "lookPilot", "report", "heal", "memory", "addMemory", "changeMemory", "removeMemory", "budget", "setBudget", "openEditor", "understand"] as const).filter((k) => local[k]).map((k) => [k, here(local[k] as (...a: unknown[]) => Promise<unknown>, only)]),
  );
  return {
    ...local,
    ...own,
    health: async (o) => (viaServer() && o?.url === undefined ? { ok: true, version: "", offline: false, token_ok: true, engines: (await info()).engines } : local.health(o)),
    sites: here(local.sites!, async () => (await (order("sites") as Promise<{ sites: LocalSite[] }>)).sites),
    checkSites: here(local.checkSites!, async (name) => (await (order("sites-check", { name: name ?? null }) as Promise<{ sites: LocalSite[] }>)).sites),
    projects: here(local.projects!, () => order("projects") as Promise<{ folder: string; running: string | null; projects: LocalProject[] }>),
    startBuild: here(local.startBuild!, (body) => order("build", { ...body }) as Promise<{ id: string }>),
    buildPlace: async () => (viaServer() ? { ready: false, repo: "", why: "That works only at the computer." } : local.buildPlace!()),
    getJob: here(local.getJob, (id) => order("job", { id }) as Promise<LocalJobInfo>),
    cancel: here(local.cancel, async (id) => void (await order("cancel", { id }))),
    computer: here(local.computer!, async () => (await info()).computer),
    computerDo: here(local.computerDo!, (action) => order("computer", { action }) as Promise<{ say: string }>),
    day: here(local.day!, async (tomorrow) => ((await order("info", { agenda: true, tomorrow: !!tomorrow })) as { agenda: DayPlan }).agenda),
    projectPicture: here(local.projectPicture!, async () => null),
    addSite: here(local.addSite!, only),
    removeSite: here(local.removeSite!, only),
    openProject: here(local.openProject!, only),
    undoProject: here(local.undoProject!, only),
    askScreen: here(local.askScreen!, only),
    typeText: here(local.typeText!, only),
    draftMail: here(local.draftMail!, only),
  };
}
