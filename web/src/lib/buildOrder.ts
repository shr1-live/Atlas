/**
 * Is this sentence an order to build something? Also when speech recognition misheard the start, or cut the end off.
 * "sure": Atlas says the plan and waits for a Yes. Not sure: Atlas first asks one short question. null: a question for the documents.
 * All of it runs in the browser: the words are not sent to the server or its AI.
 */
import type { DocumentRecord } from "../api";
import { buildWish, SIMPLE, type BuildWish } from "./buildTalk";

export interface Order {
  wish: BuildWish;
  sure: boolean;
  /** The words that name a document: "my leave document". null: no document was named. */
  from: string | null;
  /** What it should be made with: "Angular", "React", or one that Atlas cannot build ("Vue"). "": nothing was said. */
  tech: string;
}
/** These are built on GitHub's machine (fixer/atlas_fixer/frameworks.py). Everything else becomes a simple page, and the plan says so. */
export const STACKS: Record<string, "angular" | "react"> = { Angular: "angular", React: "react" };
const TECH = "(?:react(?! ?native)|angular|vue|svelte|next(?=[ .]?js))(?:[ .]?js)?";
const NAMES: Record<string, string> = { react: "React", angular: "Angular", vue: "Vue", svelte: "Svelte", next: "Next.js" };
/** The framework a sentence names, or "". */
export const techOf = (said: string) => NAMES[(new RegExp(`\\b${TECH}\\b`, "i").exec(said)?.[0] ?? "").toLowerCase().replace(/[ .]?js$/, "")] ?? "";

const CHOSEN = new RegExp(`(?:^(?:(?:no|and|also|but|yes|please|make it|use)[, ]+)*|\\b(?:in|using|use|with|as an?|real) )${TECH}\\b(?: (?:app|please|instead))*`, "i");
/** An answer or a correction: "in Angular", "a simple page, with a team filter". `had`: the framework until now. `rest`: what else was said; nothing of it is lost. */
export function correctTech(said: string, had: string): { tech: string; rest: string } {
  const simple = had ? SIMPLE.exec(said) : null;
  const left = simple ? said.replace(simple[0], " ") : said;
  const named = CHOSEN.exec(left);
  if (!simple && !named) return { tech: had, rest: said };
  const rest = tidy(named ? left.replace(named[0], " ") : left).replace(/^(?:(?:and|but|also|please|instead|no|jarvis|atlas)\b[\s,.]*)+/i, "");
  return { tech: named ? techOf(named[0]) : "", rest };
}
/** The framework in words with a question of Atlas between them: the last answer counts, the question does not. */
export const techInTalk = (talk: string) =>
  talk
    .split("\n")
    .filter((l) => !l.startsWith("You asked me: "))
    .reverse()
    .map(techOf)
    .find(Boolean) ?? "";

const LEAD = /^\s*(?:(?:hey|hi|hello|ok|okay)[\s,]+)?(?:(?:atlas|altas|atlus|at last|jarvis)\b[\s,.!?]*)?(?:(?:please|pls|kindly|now|and|so|also|just|okay|ok|yes|read|proceed|go ahead|can you|could you|would you|will you|i want you to|i need you to|i'd like you to|i would like you to|i want to|i need to|let's|help me|do one thing)\b[\s,.:]+)*/i;
const QUESTION = /^(?:what|how|why|when|who|whom|whose|where|which|is|are|am|was|were|does|do|did|can|may|should|shall|must|could|would|will|has|have|if|explain|tell me|summari[sz]e|find|search)\b/i;
/** For understand.ts: the sentence without "hey Atlas, can you please", and does it begin like a question? */
export const withoutHello = (said: string) => said.replace(/[’‘]/g, "'").replace(LEAD, "").trim();
export const PLAIN_QUESTION = QUESTION;
const VERB = "(?:build|create|make|develop|generate|design|program|code|write|prepare)";
const NOUN = "(?:dash ?board|app|application|web ?page|web ?site|page|report|tracker|tool|chart|screen|portal|calculator|planner|ui)";
/** What may follow the noun. Anything else ("make the dashboard blue", "the dashboard policy") is something else. */
const AFTER = "(?=$|[,;:]| (?:for|of|from|in|which|that|showing|shows?|with|to show|where|based|using|about|on my)\\b)";
const ABOUT_RULES = new RegExp(`\\b${NOUN}s? (?:\\w+ )?(?:policy|policies|guidelines?|rules?|standards?|access|documented)\\b`, "i");
const DOCWORD = /\b(?:documents?|docs?|policy|policies|handbook|pdf|uploaded|upload)\b/i;
const OWNFILE = /\b(?:excel|csv|xlsx|spreadsheet|sheet)\b/i;
const FROM = /[\s,]*\b(?:based (?:up ?on|on|off)(?: of)?|from|form(?= (?:the|my)\b)|using|out of|as per|according to|with (?:the )?data (?:of|from|in))\s+((?:(?!\b(?:which|that|and|showing|shows?|to show|where|with|then|create|make|build|design|generate)\b)[^,.!?;])+)/i;
/** "read my leave document and create ..." */
const READ_FIRST = /^(?:open|take|use|check|see)?\s*((?:the|my|this|that) [^,.]*?\b(?:document|policy|handbook|pdf)\b)\s*(?:and|then|,)\s*(?:then )?/i;
const GENERIC_TITLE = /^(?:dashboard|app|application|page|web ?page|report|report page|tool|tracker|software|website)?$/i;

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const tidy = (t: string) => t.replace(/\s+/g, " ").replace(/^[\s,]+|[\s,.!?]+$/g, "");

/** The starts that speech recognition gets wrong, only where an app word makes the meaning clear. */
function heard(t: string): string {
  const app = new RegExp(`\\b(?:react|${NOUN.slice(3, -1)})\\b`, "i").test(t);
  if (!app) return t;
  return t
    .replace(/^(?:designer|de ?sign|the sign)\b(?: a\b| an\b)?/i, "design a")
    .replace(/^(?:bill|built|billed)\b(?= (?:me|us|a|an)\b)/i, "build")
    .replace(/^(?:crate|great|creates|created)\b(?= (?:me|us|a|an|the)\b)/i, "create")
    .replace(/^put together\b/i, "make");
}

export function readOrder(said: string): Order | null {
  let t = tidy(said.replace(/[’‘]/g, "'").replace(/\bdash board\b/gi, "dashboard").replace(LEAD, ""));
  if (!t || t.split(" ").length > 40 || QUESTION.test(t) || ABOUT_RULES.test(t)) return null;
  let tech = "";
  t = t.replace(new RegExp(`^(?:e|a|the|d|de) (?=${TECH}\\b)`, "i"), ""); // "create" that was heard as "e", before "react" is taken out
  t = tidy(
    t.replace(new RegExp(`\\s*\\b(?:in|using|with|on) ${TECH}\\b|\\b${TECH}(?: based)?\\b(?=\\s+(?:\\w+\\s+)?(?:dash ?board|app|application|page|tracker|tool|ui|website|report|code))`, "gi"), (m) => {
      tech ||= techOf(m);
      return /^\s/.test(m) ? "" : " ";
    }),
  );
  let from: string | null = null;
  const first = READ_FIRST.exec(t.replace(/^read\s+/i, ""));
  if (first) {
    from = first[1];
    t = t.replace(/^read\s+/i, "").slice(first[0].length);
  }
  const f = FROM.exec(t);
  if (f && DOCWORD.test(f[1]) && !OWNFILE.test(f[1])) {
    from = tidy(f[1].replace(/\bthe the\b/gi, "the"));
    t = tidy(t.slice(0, f.index) + " " + t.slice(f.index + f[0].length));
  }
  t = tidy(heard(tidy(t)).replace(new RegExp(`^(${VERB})((?: me| us)?) (?:the |a |some )?code (?:for|of) (?=(?:a|an|my|our)\\b)`, "i"), "$1$2 "));
  if (QUESTION.test(t)) return null;

  const done = (wish: BuildWish, sure: boolean): Order => {
    let title = wish.title;
    if ((from || tech) && GENERIC_TITLE.test(title)) {
      const noun = (new RegExp(`\\b${NOUN}\\b`, "i").exec(t)?.[0] ?? title).toLowerCase();
      // A name from the person's own words: "my leaves", or the document that was named
      const mine = /\b(?:my|our) ([a-z]{3,})\b/i.exec(t)?.[1] ?? "";
      const topic = mine && !SMALL.has(mine.toLowerCase()) && !new RegExp(`^${NOUN}$`, "i").test(mine) ? mine : (from ?? "").split(" ").filter((w) => !SMALL.has(w.toLowerCase()) && !DOCWORD.test(w) && /^[\w-]+$/.test(w)).slice(0, 3).join(" ");
      title = cap(`${topic} ${noun}`.trim()).slice(0, 60);
    }
    return { wish: { title, what: tidy(wish.what) }, sure, from, tech };
  };

  const wish = buildWish(t);
  if (wish) return done(wish, true);
  // The order is clear but the noun is one of those that can mean a text as well, or an existing thing: ask
  const order = new RegExp(`^(?:${VERB}|(?:i|we) (?:need|want)|i'?d like|give me|get me|show me)(?: me| us)?(?: up)? (?:(?:a|an|the|some|my|new) )?(?:(?!policy|guideline|rule)[\\w-]+ ){0,3}?(${NOUN})${AFTER}`, "i").exec(t);
  if (order) {
    const writes = /^(?:write|prepare)\b/i.test(t) && /report/i.test(order[1]);
    const looks = /^(?:i |we |i'?d |give|get|show)/i.test(t);
    if (!writes && (!looks || from)) {
      const rest = tidy(t.slice(order[0].length).replace(/^[\s,]*(?:(?:create|make|write) the code.*$)/i, "").replace(/^ ?(?:which|that|to|with) /i, ""));
      return done({ title: cap(order[1].toLowerCase()), what: rest }, false);
    }
  }
  // Cut off: "create the code for the", "build me a"
  if (new RegExp(`^${VERB}(?:(?: me| us)(?: (?:a|an|the))?| (?:a|an|the))?(?: code(?: for(?: (?:a|an|the))?)?)?$`, "i").test(t) && /\b(?:me|us|a|an|the|code)\b/i.test(t)) return done({ title: "", what: "" }, false);
  // Only a name: "React dashboard"
  const name = new RegExp(`^(?:(?:a|an|my) )?((?:[\\w-]+ ){0,2}?)(dash ?board|app)${AFTER}(.*)$`, "i").exec(t);
  if (name && !/^(?:open|show|delete|remove|close|start|launch|run|the|our|this|that)\b/i.test(t) && (tech || from || t.split(" ").length <= 3)) return done({ title: cap(tidy(name[1] + name[2]).toLowerCase()), what: tidy(name[3]) }, false);
  return null;
}

/** "Open the leave dashboard", "lock my computer": needs Atlas Fixer. Used to say so when it is not there, instead of searching documents. */
export function appOrder(said: string): boolean {
  const t = tidy(said.replace(LEAD, ""));
  return (
    !ABOUT_RULES.test(t) &&
    (/^(?:open|show|start|launch|run|change|update|improve|fix|undo)\b(?: (?:the|my))?(?: [\w-]+){0,3} (?:dash ?board|app|tracker|calculator|planner)$/i.test(t) ||
      /^(?:lock|mute|unmute|shut ?down|restart|open|close|start|launch)\b.*\b(?:my|this|the) (?:computer|laptop|pc)$/i.test(t))
  );
}

/* ---- the document */
export const MOST_TEXT = 6000;
const SMALL = new Set("a an the my our this that these those document documents doc docs pdf file files uploaded upload i have has me of from based on with and or in to is it for which show shows leave's".split(" "));
const words = (t: string) =>
  t
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((w) => (w.length > 3 ? w.replace(/ies$/, "y").replace(/s$/, "") : w))
    .filter((w) => w && !SMALL.has(w));

/** `one`: the document that is meant. `ask`: more than one could be (or none fits): the person says which. */
export function pickDocument(docs: DocumentRecord[], from: string, sentence: string, chosen: string | null): { one?: DocumentRecord; ask?: DocumentRecord[] } {
  const ready = docs.filter((d) => d.status === "ready");
  const open = ready.find((d) => d.id === chosen);
  if (open && /\b(?:this|that) (?:document|doc|policy|pdf|one)\b/i.test(from)) return { one: open };
  const best = (want: string[]) => {
    const scored = ready.map((d) => ({ d, n: words(d.title).filter((w) => want.includes(w)).length }));
    const top = Math.max(0, ...scored.map((x) => x.n));
    return top ? scored.filter((x) => x.n === top).map((x) => x.d) : [];
  };
  const named = words(from);
  let hits = best(named);
  if (!named.length) hits = open ? [open] : best(words(sentence));
  if (hits.length === 1) return { one: hits[0] };
  if (open && hits.includes(open)) return { one: open };
  if (hits.length) return { ask: hits };
  return ready.length === 1 && !named.length ? { one: ready[0] } : { ask: ready };
}

/** What goes to the builder: the text of the document, without internet addresses (the app may not use any), and not too long. */
export function documentText(passages: { n: number; text: string }[]): { text: string; cut: boolean } {
  const all = passages
    .map((p) => p.text.trim())
    .join("\n\n")
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "[address]");
  return { text: all.slice(0, MOST_TEXT), cut: all.length > MOST_TEXT };
}

/* ---- the order that waits for Atlas Fixer */
export interface Held {
  /** Whose order: somebody else can sign in on the same tab. */
  user: string;
  wish: BuildWish;
  from: string | null;
  tech: string;
}
const KEY = "atlas-order";
/** Kept in this tab, so it is still there after "Connect this laptop" reloaded the page. */
export function holdOrder(h: Held | null) {
  try {
    if (h) sessionStorage.setItem(KEY, JSON.stringify(h));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage can be blocked: then the order is only said again by the person */
  }
}
export function heldOrder(user: string): Held | null {
  try {
    const h = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Held | null;
    return h?.user === user && typeof h.wish?.title === "string" && typeof h.wish.what === "string" ? h : null;
  } catch {
    return null;
  }
}
