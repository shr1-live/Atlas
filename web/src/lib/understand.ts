/**
 * What does the person want? An AI decides, for every sentence that is no fixed command: first the AI of the Atlas server
 * (POST /v1/assistant/understand), and when it cannot, the AI behind Atlas Fixer on this computer. It only chooses. Atlas still says the
 * plan, and nothing starts without a Yes. The word rules in this file and in buildOrder.ts are only the reserve for when no AI answers.
 * Somebody who chose a model on this computer keeps the words here: then the server is not asked.
 */
import { ApiError, type Api, type Work } from "../api";
import { PLAIN_QUESTION, withoutHello } from "./buildOrder";
import { linked, viaServer } from "./linked";
import { buildsNow } from "./builds";
import { lastRepo, readProvider } from "./localAgent";
import { pilotNow } from "./pilot";

const FIX_IT = /^do (?:the|this|that|my) (?:[\w-]+ ){0,3}(?:ticket|task|issue|story)\b|\b(?:fix|repair|solve|correct|sort out|change|update|remove|hide) (?:it|this|that|them)\b|\bsort (?:it|this|that|them) out\b|\bget rid of (?:it|this|that|them)\b/i;
/** The sentence begins with an order to change something. */
const ACTS = /^(?:fix|repair|debug|refactor|implement|deploy|add|remove|rename|replace|improve|change(?! of\b)|update(?! me\b)|make(?! (?:me |us )?an? (?:\w+ )?(?:summary|list|overview|table|comparison)\b)|move(?! to\b)|speed up|convert|connect|turn|handle|let|hide)\b/i;
/** Orders for the computer itself: understood in the browser, never given to an AI. */
const FOR_PC = /^(?:open|close|start|launch|lock|mute|unmute|volume|play|shut|restart)\b/i;
/** "Can you fix the login?" is an order, also with a question mark. */
const POLITE = /^(?:\W*\w+\W+){0,3}?(?:can|could|would|will) (?:you|u)\b/i;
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
  // Everything else is for the AI to decide, also when it speaks of a document: "work on a dashboard, the document I attached"
  return !(PLAIN_QUESTION.test(t) || (/\?\s*$/.test(t) && !POLITE.test(said)));
}

/** The person chose a model on this computer, or no model: then the words do not go to Claude either. */
export const staysHere = () => ["ollama", "llamacpp", "laptop", "extractive"].includes(readProvider());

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
const fixerCan = (api: Api) => linked() && !viaServer() && !!api.local?.understand;
/** The server said that its AI cannot be used: not asked again until then, so nobody waits for it each time. */
let downUntil = 0;
const DOWN_MS: Record<string, number> = { no_model: 600_000, key_rejected: 600_000, quota: 600_000, old: 600_000, model_error: 30_000, slow: 30_000 };
export const serverCan = (api: Api) => !staysHere() && !!api.ai?.understand && Date.now() >= downUntil;
export const canUnderstand = (api: Api) => serverCan(api) || fixerCan(api);
/** Chinese, Japanese and Thai are written without spaces: some characters are a sentence. */
const NO_SPACES = /[\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF]{3}/;
/** Should an AI decide about this sentence? The server's AI reads all of them. Atlas Fixer needs some seconds, so not for a plain question. */
export const worthAsking = (api: Api, said: string) => (serverCan(api) ? said.trim().split(/\s+/).length > 1 || NO_SPACES.test(said) : mayBeWork(said) && (fixerCan(api) || soundsLikeCode(said)));

/** The names of the pages in navFor (App.tsx). fromAi() checks the answer against the pages this person really has. */
const PAGES = ["Documents", "Code", "Setup", "Users", "Audit log", "AI quality", "Missing topics", "Security", "Apps"];
const MOST = 2000; // ai/atlas_ai/service/intent.py: MAX_SAID
/** The server's AI. null: it could not decide, so the next one is asked. "code": it is code work, Atlas Fixer knows in which project. */
async function askServer(api: Api, said: string, ms: number, short: boolean): Promise<Understood | "code" | null> {
  const down = (why: string) => {
    downUntil = Date.now() + (DOWN_MS[why] ?? 0);
    return null;
  };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const apps = buildsNow().projects ?? [];
    const r = await api.ai.understand!(said.slice(-MOST), PAGES, apps.slice(0, 50).map((p) => p.title.slice(0, 60)), { signal: ctrl.signal });
    if (r.do === null) return r.reason === "secret" ? { no: "That looks like a password or a key, so I did not pass it on. Say it without that.", code: "secret" } : down(r.reason);
    if (r.do === "change") {
      const app = apps.find((p) => p.title === r.project);
      return app ? { do: "change", project: app.name, what: r.what } : null;
    }
    return r.do === "code" ? "code" : r;
  } catch (e) {
    if (e instanceof ApiError && e.status === 429) return null;
    if (short && ctrl.signal.aborted) return null; // our own short limit says nothing about the server: the next order asks it again
    return down(e instanceof ApiError && (e.status === 404 || e.status === 403) ? "old" : "slow");
  } finally {
    clearTimeout(t);
  }
}
const noFixer = (api: Api) => (viaServer() ? "Code is only written at the computer. Say it there." : !linked() ? `${FIXER} is not connected. Open the Code page and connect it first.` : api.local?.understand ? "" : `${FIXER} is not set up here.`);

/** `sure`: an AI understood it as work, only the program for it is missing. */
export type Understood = Work | { no: string; code: string; sure?: true };
/** The box asks first, then Talk: one call for both. A failure is kept for some seconds only, so that saying it again tries again. */
let last: { said: string; here: boolean; until: number; work: Understood } | null = null;
export const forgetUnderstood = () => {
  last = null;
  downUntil = 0;
};
const FIXER = "Atlas Fixer, the program on your computer that writes code,";

/** `quick`: the word rules know already what it is, so only the server is asked, and not for long. */
export async function understand(api: Api, said: string, quick = false): Promise<Understood> {
  const here = staysHere();
  if (last?.said === said && last.here === here && Date.now() < last.until) return last.work;
  const work = await decide(api, said, here, quick);
  if (!quick || !("no" in work)) last = { said, here, until: Date.now() + ("no" in work ? 3_000 : 60_000), work };
  return work;
}

/** A plain question goes to the documents when no AI has decided after this time: nobody waits 15 seconds for that. */
const QUESTION_MS = 4_000;
async function decide(api: Api, said: string, here: boolean, quick: boolean): Promise<Understood> {
  const asks = serverCan(api);
  const plain = !quick && PLAIN_QUESTION.test(withoutHello(said));
  const u = asks ? await askServer(api, said, quick ? 6_000 : plain ? QUESTION_MS : 15_000, plain) : null;
  if (u && u !== "code") return u;
  const code = u === "code";
  // The server did not decide. A plain question or an order for the computer does not wait for Atlas Fixer after that.
  if (!code && (quick || (asks && !mayBeWork(said)))) return { no: "The AI of Atlas did not answer. Say it again.", code: "undecided" };
  if (!fixerCan(api)) {
    const failed = !code && !here && api.ai?.understand ? "The AI of Atlas did not answer. " : "";
    return { no: failed + noFixer(api), code: viaServer() ? "phone" : "off", ...(code ? { sure: true as const } : {}) };
  }
  const got = await askFixer(api, said, here);
  return code && "no" in got ? { ...got, sure: true } : got;
}

async function askFixer(api: Api, said: string, here: boolean): Promise<Understood> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 90_000);
  try {
    return await api.local!.understand!(said, lastRepo() || null, { signal: ctrl.signal, here });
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
  // The server's AI said that it is code, but Atlas Fixer is not there: Talk says that
  return "no" in u ? u.code === "secret" || u.sure === true || soundsLikeCode(said) : u.do !== "ask";
}
