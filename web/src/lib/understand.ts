/**
 * Free words that no fixed sentence knows ("the login in talent pool is broken, sort it out"): the AI behind Atlas Fixer decides what is
 * wanted. It only chooses. Atlas still says the plan, and nothing starts without a Yes. The words go to Atlas Fixer on this computer and to
 * the AI it uses (Claude over the internet, or a local model), never to the Atlas server.
 */
import { ApiError, type Api, type Work } from "../api";
import { PLAIN_QUESTION, withoutHello } from "./buildOrder";
import { linked, viaServer } from "./linked";
import { lastRepo, readProvider } from "./localAgent";
import { pilotNow } from "./pilot";

const FIX_IT = /^do (?:the|this|that|my) (?:[\w-]+ ){0,3}(?:ticket|task|issue|story)\b|\b(?:fix|repair|solve|correct|sort out|change|update|remove|hide) (?:it|this|that|them)\b|\bsort (?:it|this|that|them) out\b|\bget rid of (?:it|this|that|them)\b/i;
/** The sentence begins with an order to change something. */
const ACTS = /^(?:fix|repair|debug|refactor|implement|deploy|add|remove|rename|replace|improve|change(?! of\b)|update(?! me\b)|make(?! (?:me |us )?an? (?:\w+ )?(?:summary|list|overview|table|comparison)\b)|move(?! to\b)|speed up|convert|connect|turn|handle|let|hide)\b/i;
/** Orders for the computer itself: understood in the browser, never given to an AI. */
const FOR_PC = /^(?:open|close|start|launch|lock|mute|unmute|volume|play|shut|restart)\b/i;
/** "Can you fix the login?" is an order, also with a question mark. */
const POLITE = /^(?:\W*\w+\W+){0,3}?(?:can|could|would|will) you\b/i;
/** Words of software work. Only used to choose what to say when no AI can be asked, and for documents about rules. */
const CODE = /\b(?:fix|debug|refactor|implement|deploy|code(?! of\b)|coding|bugs?|unit tests?|component|endpoint|repo(?:sitory)?|code ?base|script|login page|pull request|css|html|typescript|javascript|python|sql)\b/i;
const RULES = /\b(?:documents?|policy|policies|handbook|guidelines?|pdf)\b/i;

/** Without an AI: is this surely an order for software work? Then the person hears why it cannot be done, and no document is searched for it. */
export function soundsLikeCode(said: string): boolean {
  const t = withoutHello(said);
  if (FIX_IT.test(t)) return true;
  if (PLAIN_QUESTION.test(t)) return false;
  return ACTS.test(t) || (CODE.test(t) && !RULES.test(t)); // "python coding guidelines" is a document
}

/** Is it worth asking the AI? Not for a plain question: that goes to the documents at once, as before. */
export function mayBeWork(said: string): boolean {
  const t = withoutHello(said);
  if (t.split(/\s+/).filter(Boolean).length < 3) return false;
  if (FIX_IT.test(t)) return true;
  if (FOR_PC.test(t) && !CODE.test(t)) return false;
  if (/^(?:find|have|do)\b(?! (?:i|we|you)\b)/i.test(t) && CODE.test(t)) return true; // "find and fix the bug", "do a code review"
  if (PLAIN_QUESTION.test(t) || (/\?\s*$/.test(t) && !POLITE.test(said))) return false;
  return !RULES.test(t) || soundsLikeCode(t);
}

/** The person chose a model on this computer, or no model: then the words do not go to Claude either. */
export const staysHere = () => ["ollama", "laptop", "extractive"].includes(readProvider());

/** A clear order for a new app that is perhaps none: it is for a project that exists, or for something that is no page in a browser. */
export const askFirst = (said: string) => namesProject(said) || /\b(?:python|java|php|android|iphone|ios|command line|node ?js|server|script)\b/i.test(said);

const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
/** "... in the talent pool project": a project that exists, so it is no order for a new app. */
export function namesProject(said: string): boolean {
  if (/\b(?:in|to|for|of) (?:the |my |our )?(?:[\w-]+ ){0,3}(?:project|repo|repository|code ?base)\b/i.test(said)) return true;
  const t = key(said);
  return [lastRepo(), ...(pilotNow()?.projects ?? []).map((p) => p.repo)].map((r) => key(r.split("/").pop() ?? "")).some((n) => n.length > 3 && t.includes(n));
}

/** Atlas Fixer of this computer is connected. From the phone no code is written. */
export const canUnderstand = (api: Api) => linked() && !viaServer() && !!api.local?.understand;

export type Understood = Work | { no: string; code: string };
let last: { said: string; here: boolean; at: number; work: Work } | null = null; // the box asks first, then Talk: one call for both
export const forgetUnderstood = () => {
  last = null;
};
const FIXER = "Atlas Fixer, the program on your computer that writes code,";

export async function understand(api: Api, said: string): Promise<Understood> {
  const here = staysHere();
  if (last?.said === said && last.here === here && Date.now() - last.at < 60_000) return last.work;
  if (viaServer()) return { no: "Code is only written at the computer. Say it there.", code: "phone" };
  if (!linked()) return { no: `${FIXER} is not connected. Open the Code page and connect it first.`, code: "off" };
  if (!api.local?.understand) return { no: `${FIXER} is not set up here.`, code: "off" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const work = await api.local.understand(said, lastRepo() || null, { signal: ctrl.signal, here });
    last = { said, here, at: Date.now(), work };
    return work;
  } catch (e) {
    if (!(e instanceof ApiError)) return { no: "That took too long. Say it again, or in other words.", code: "slow" };
    if (e.status === 404) return { no: "Your Atlas Fixer is too old for this. Update it, then start it again.", code: "old" };
    if (e.code === "local_not_configured") return { no: `${FIXER} is not connected. Open the Code page and connect it first.`, code: "off" };
    if (e.code === "local_unreachable") return { no: `${FIXER} does not answer. Start it: open a terminal in the fixer folder and run python -m atlas_fixer.`, code: "off" };
    return { no: e.message || "I could not work out what you want. Say it in other words.", code: e.code };
  } finally {
    clearTimeout(t);
  }
}

/** For the box on the Ask page: is this for Atlas itself, and not for the documents? */
export async function isWork(api: Api, said: string): Promise<boolean> {
  const u = await understand(api, said);
  return "no" in u ? u.code === "secret" || soundsLikeCode(said) : u.do !== "ask";
}
