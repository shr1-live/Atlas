import type { LocalProject } from "../api";

/** Understands "build me a sales dashboard" and "add a filter to the sales dashboard". These rules run in the browser. An AI is asked first when it can be (understand.ts). */
export interface BuildWish {
  title: string;
  /** What was already said about it, or "". */
  what: string;
  /** A .NET server was asked for. Atlas builds none, and the plan says so. */
  server?: boolean;
}
const CLEAR = "software|softwares|app|apps|application|website|web ?site|web ?page|dash ?board|calculator|tracker|analy[sz]er|planner|converter|stopwatch|quiz|game|to ?do list|crm|erp|billing system|portal";
const LOOSE = `${CLEAR}|program|programme|tool|timer|counter|generator|viewer|board|report page|system|form|manager|organi[sz]er|calendar|register|log ?book`;
const GENERIC = /^(?:(?:a|an|the|some|new|small|little|simple|web|computer) ?)*(?:software|softwares|app|apps|application|program|programme|tool|website|web ?site|web ?page|system|something|one)?$/i;
const ARTICLE = "((?: (?:a|an|some|new|one|small|little|simple|another|nice|good)\\b)+)?\\s*(.*)$";
const MAKE = new RegExp(`^(?:build|create|make|develop|generate|design|program|code|write|prepare)\\b(?: me| us)?(?: up)?${ARTICLE}`, "i");
/** "I need a manager" is a question for the documents, "I need a stock app" is not: here only clear words count. */
const NEED = new RegExp(`^(?:(?:i|we) (?:need|want|would like|require)|i'?d like|give me|get me)\\b${ARTICLE}`, "i");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** `said`: the sentence without "hey Atlas" and "please". null: no order to build. */
export function buildWish(said: string): BuildWish | null {
  const t = said
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/^(?:do one thing|one more thing|listen|see)[, ]+(?:please )?/i, "")
    .replace(/^(?:i want you to|you have to|you should) /i, "")
    .replace(/,? (?:for (?:me|us)|please|now|quickly|yaar|na)$/i, "");
  const make = MAKE.exec(t);
  const m = make ?? NEED.exec(t);
  if (!m) return null;
  const rest = m[2].replace(/\bdash board\b/gi, "dashboard");
  const forMe = !!make && /^\w+ (?:me|us)\b/i.test(t);
  const cut = /,? (?:for|that|to|which|where|with|so that|and|of|from|about|on|by|showing|using|based on|tracking) /i.exec(rest.replace(/\bto do list\b/gi, "to_do list"));
  const head = (cut ? rest.slice(0, cut.index) : rest).trim();
  if (/^(?:the|my|our|this|that)\b/i.test(head)) return null; // an app that exists already: see projectWish
  if (!new RegExp(`\\b(?:${make ? LOOSE : CLEAR})$`, "i").test(head) || (!m[1] && !forMe && !new RegExp(`\\b(?:${CLEAR})$`, "i").test(head))) return null;
  if (!make && /^(?:access|help|support)\b/i.test(head)) return null;
  const more = cut ? rest.slice(cut.index).replace(/^,? (?:for|that|to|which|with|and) /i, "").trim() : "";
  if (GENERIC.test(head)) {
    const words = more.replace(/^(?:tracking|track|showing|show|managing|manage|counting|count|about|using|of|on)\s+/i, "").split(" ").slice(0, 4).join(" ");
    return { title: words ? cap(words).slice(0, 60) : "", what: more };
  }
  return { title: cap(head).slice(0, 60), what: more };
}

const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\bdash board\b/g, "dashboard").trim();
export type ProjectWish = { do: "open"; project: LocalProject } | { do: "undo"; project: LocalProject } | { do: "change"; project: LocalProject; change: string };

/** An order about an app that exists: its name must be in the sentence. The longest name wins. */
export function projectWish(said: string, projects: LocalProject[]): ProjectWish | null {
  const t = ` ${key(said)} `;
  const project = [...projects].sort((a, b) => b.title.length - a.title.length).find((p) => key(p.title).length > 2 && t.includes(` ${key(p.title)} `));
  if (!project) return null;
  if (new RegExp(`^ (?:open|show|show me|start|launch|run)(?: the| my)? ${key(project.title)} (?:app )?$`).test(t)) return { do: "open", project };
  const name = key(project.title);
  // The sentence must order something ("add ...") or say where ("..., in the sales dashboard"). "Show me the numbers of March" is a question.
  const orders = /^ (?:change|update|improve|add|remove|delete|take|make|put|fix|repair|use|sort|hide|move|rename)\b/.test(t) || new RegExp(`^ (?:in|on)(?: the| my)? ${name} (?:please )?(?:change|update|improve|add|remove|make|put|fix|use|sort|hide|show|move)\\b`).test(t) || new RegExp(`^ show .* (?:in|on)(?: the| my)? ${name} $`).test(t);
  if (new RegExp(`^ (?:undo|reverse|go back)\\b.* ${name} $`).test(t)) return { do: "undo", project };
  if (!orders) return null;
  if (/^ (?:delete|remove)(?: the| my)? /.test(t) && t.trim().endsWith(name) && t.trim().split(" ").length <= name.split(" ").length + 2) return null; // "delete the sales dashboard": not by voice
  return { do: "change", project, change: said.trim().slice(0, 2000) };
}

/** The questions Jarvis asks before it builds. */
export interface Draft {
  title: string;
  what: string;
  data: string;
  extra: string;
  next: "title" | "what" | "data" | "extra" | "yes";
  /** The person's own file, when it was found just before. */
  file?: { id: string; name: string; columns?: string[] };
  /** The document it is made from. `part`: only its beginning fits. */
  document?: { title: string; text: string; part: boolean };
  /** What it should be made with: "Angular", "React", "Vue". */
  tech?: string;
  /** A .NET server was asked for: see BuildWish. */
  server?: boolean;
}
/** Said to the plan of an Angular or React app: then nothing goes to GitHub. */
export const SIMPLE = /^(?:(?:hey|jarvis|atlas|no|yes|just|only|make|build|use|keep|i want|as|it|me|please|a|an|rather)[, ]+)*(?:simple|plain|normal) (?:web ?)?page\b(?! for\b)|\b(?:without|not?|don'?t use|no need (?:of|for)) (?:(?:on|in|to|use|using) )?(?:git ?hub|angular|react)\b|\b(?:keep|stay|only) (?:it )?(?:on|in) (?:this|my) (?:computer|laptop|pc)\b/i;
export const QUESTIONS: Record<Exclude<Draft["next"], "yes">, string> = {
  title: "What should I build? For example: a sales dashboard.",
  what: "What should it show or do? For example: total sales, sales by month, and best customers.",
  data: "Which data should it use? Say: my own file, I type it in, or example data.",
  extra: "Anything else? If not, say: that's all.",
};
const OPEN = /^(?:you decide|you choose|your choice|up to you|anything|whatever|i don'?t know|no idea|skip|next|surprise me)$/i;
const NOTHING = /^(?:no|nope|nothing|nothing else|no thanks|no thank you|that'?s all|that is all|that'?s it|done|finished|just that)$/i;

/** "from it", "with that file": the file that was found just before. */
export const meansFile = (what: string) => /^(?:(?:from|with|using|out of|of|on|based on) )?(?:it|that|this|(?:that|this|the) (?:file|sheet|data))$/i.test(what.trim());
export function newDraft(w: BuildWish, file?: Draft["file"], document?: Draft["document"]): Draft {
  // With a document there is enough to make a plan at once. What should be different is said to the plan.
  if (document) return { title: w.title, what: w.what || "What is most useful in the document. Choose it yourself", data: "", extra: "", document, next: w.title ? "yes" : "title" };
  const what = file && meansFile(w.what) ? "" : w.what;
  return { title: w.title, what, data: "", extra: "", file, next: !w.title ? "title" : !what ? "what" : file ? "extra" : "data" };
}

export function answer(d: Draft, said: string): Draft {
  const t = said.trim().replace(/[.!?]+$/, "");
  const free = OPEN.test(t);
  switch (d.next) {
    case "title": {
      const w = buildWish(/^(?:build|make|create)\b/i.test(t) ? t : `build me ${t}`);
      const title = cap((w?.title || t.replace(/^(?:a|an|the)\s+/i, "")).slice(0, 60));
      if (d.document) return free ? { ...d, title: "Dashboard", next: "yes" } : { ...d, title, next: "yes" };
      return free ? d : { ...d, title, what: d.what || w?.what || "", next: d.what || w?.what ? (d.file ? "extra" : "data") : "what" };
    }
    case "what":
      return { ...d, what: free || NOTHING.test(t) ? `What is useful for a good ${d.title.toLowerCase()}. Choose it yourself.` : t, next: d.file ? "extra" : "data" };
    case "data":
      return { ...d, data: free || NOTHING.test(t) ? "" : /example/i.test(t) && t.length < 40 ? "example data" : t, next: "extra" };
    default:
      return { ...d, extra: free || NOTHING.test(t) ? "" : t, next: "yes" };
  }
}

const YES = /^(?:(?:yes|yeah|yep|ya|haan|sure|go ahead|do it|build it|make it|change it|start it|start|confirm)(?:[, ]+(?:yes|please|sure|i do|you can|you may|of course|exactly|that'?s right|right|correct|go ahead|do it|do that|build it|make it|change it|start it|start|confirm|thanks|thank you))*|(?:that'?s |that is )?(?:right|correct|fine|perfect)|(?:ok|okay)(?:[, ]+(?:yes|sure|please|go ahead|do it|build it|make it|change it|start(?: it)?))*)$/i;
/** For the computer only a clear yes counts: "okay thanks" or "right" is what people say to each other. */
const CLEAR_YES = /^(?:yes|yeah|haan|confirm|go ahead|do it)(?:[, ]+(?:yes|please|sure|go ahead|do it|confirm|close it|close them|move it|(?:shut (?:it )?down|restart|sleep)(?: (?:it|the computer|my computer))?))*$/i;
const NO = /^(?:(?:no|nope|don'?t|do not|cancel|stop|never mind|leave it|forget it|no thanks)(?:[, ]+(?:no|please|thanks|don'?t|do not|stop|cancel|leave it))*(?:[, ]*(?:build|do|change|make|start|close|delete|shut down)?(?: (?:it|that|this|down))?)?)$/i;
export const clearYes = (said: string) => CLEAR_YES.test(said.trim().replace(/^(?:(?:hey )?(?:atlas|jarvis)[, ]+)/i, "").replace(/[.!?]+$/, ""));
/** What a sentence means while Atlas waits for a yes. A correction is kept word for word. */
export function verdict(said: string): "yes" | "no" | { more: string } {
  const t = said.trim().replace(/^(?:(?:hey )?(?:atlas|jarvis)[, ]+)/i, "").replace(/[.!?]+$/, "");
  if (YES.test(t)) return "yes";
  if (NO.test(t)) return "no";
  return { more: t.replace(/^(?:(?:no|yes|yeah|but|and|also|okay|ok)[, ]+)+/i, "") };
}
