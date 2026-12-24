import type { LocalProject } from "../api";

/** Understands "build me a sales dashboard" and "add a filter to the sales dashboard". It runs in the browser: these words are not sent to the server or its AI. */
export interface BuildWish {
  title: string;
  /** What was already said about it, or "". */
  what: string;
}
const THING = "software|softwares|app|apps|application|program|programme|tool|website|web ?site|web ?page|dash ?board|calculator|tracker|analy[sz]er|planner|converter|timer|stopwatch|quiz|game|counter|generator|viewer|board|to ?do list|report page|system|form";
const GENERIC = /^(?:(?:a|an|the|some|new|small|little|simple|web|computer) ?)*(?:software|softwares|app|apps|application|program|programme|tool|website|web ?site|web ?page|system|something|one)?$/i;
const START = new RegExp(`^(?:build|create|make|develop|generate|design|program|code|write)\\b(?: me| us)?(?: up)?((?: (?:a|an|some|new|one|small|little|simple|another)\\b)+)?\\s*(.*)$`, "i");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** `said`: the sentence without "hey Atlas" and "please". null: no order to build. */
export function buildWish(said: string): BuildWish | null {
  const t = said.replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().replace(/[.!?]+$/, "");
  const m = START.exec(t);
  if (!m) return null;
  const rest = m[2].replace(/\bdash board\b/gi, "dashboard");
  const forMe = /^\w+ (?:me|us)\b/i.test(t);
  // "make a request for leave" is no software: without "me" the thing must be named, and the sentence must say "a" or name it at once
  const cut = /\s+(?:for|that|to|which|where|with|so that|and)\s+/i.exec(rest);
  const head = (cut ? rest.slice(0, cut.index) : rest).trim();
  if (!new RegExp(`\\b(?:${THING})$`, "i").test(head) || (!m[1] && !forMe && !/^(?:software|softwares|apps?)$/i.test(head))) return null;
  if (/^(?:the|my|our|this|that)\b/i.test(head)) return null; // an app that exists already: see changeWish
  const more = cut ? rest.slice(cut.index + cut[0].length).trim() : "";
  if (GENERIC.test(head)) {
    const words = more.replace(/^(?:tracking|track|showing|show|managing|manage|counting|count)\s+/i, "").split(" ").slice(0, 4).join(" ");
    return { title: words ? cap(words).slice(0, 60) : "", what: more };
  }
  return { title: cap(head).slice(0, 60), what: more };
}

const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\bdash board\b/g, "dashboard").trim();
export type ProjectWish = { do: "open"; project: LocalProject } | { do: "change"; project: LocalProject; change: string };

/** An order about an app that exists: its name must be in the sentence. The longest name wins. */
export function projectWish(said: string, projects: LocalProject[]): ProjectWish | null {
  const t = ` ${key(said)} `;
  const project = [...projects].sort((a, b) => b.title.length - a.title.length).find((p) => key(p.title).length > 2 && t.includes(` ${key(p.title)} `));
  if (!project) return null;
  if (new RegExp(`^ (?:open|show|show me|start|launch|run)(?: the| my)? ${key(project.title)} (?:app )?$`).test(t)) return { do: "open", project };
  if (!/^ (?:change|update|improve|add|remove|delete|take|make|put|fix|repair|use|sort|show|hide|move|rename|in|on|the|i want|i need|let)\b/.test(t)) return null;
  if (/^ (?:delete|remove)(?: the| my)? /.test(t) && t.trim().endsWith(key(project.title)) && t.trim().split(" ").length <= key(project.title).split(" ").length + 2) return null; // "delete the sales dashboard": not by voice
  return { do: "change", project, change: said.trim().slice(0, 2000) };
}

/** The questions Jarvis asks before it builds. */
export interface Draft {
  title: string;
  what: string;
  data: string;
  extra: string;
  next: "title" | "what" | "data" | "extra" | "yes";
}
export const QUESTIONS: Record<Exclude<Draft["next"], "yes">, string> = {
  title: "What should I build? For example: a sales dashboard.",
  what: "What should it show or do? For example: total sales, sales by month, and best customers.",
  data: "Which data should it use? Say: my own file, I type it in, or example data.",
  extra: "Anything else? If not, say: that's all.",
};
const OPEN = /^(?:you decide|you choose|your choice|up to you|anything|whatever|i don'?t know|no idea|skip|next|surprise me)$/i;
const NOTHING = /^(?:no|nope|nothing|nothing else|no thanks|no thank you|that'?s all|that is all|that'?s it|done|finished|just that)$/i;

export const newDraft = (w: BuildWish): Draft => ({ title: w.title, what: w.what, data: "", extra: "", next: !w.title ? "title" : !w.what ? "what" : "data" });

export function answer(d: Draft, said: string): Draft {
  const t = said.trim().replace(/[.!?]+$/, "");
  const free = OPEN.test(t);
  switch (d.next) {
    case "title": {
      const w = buildWish(/^(?:build|make|create)\b/i.test(t) ? t : `build me ${t}`);
      const title = cap((w?.title || t.replace(/^(?:a|an|the)\s+/i, "")).slice(0, 60));
      return free ? d : { ...d, title, what: d.what || w?.what || "", next: d.what || w?.what ? "data" : "what" };
    }
    case "what":
      return { ...d, what: free || NOTHING.test(t) ? `What is useful for a good ${d.title.toLowerCase()}. Choose it yourself.` : t, next: "data" };
    case "data":
      return { ...d, data: free || NOTHING.test(t) ? "" : /example/i.test(t) && t.length < 30 ? "example data" : t, next: "extra" };
    default:
      return { ...d, extra: free || NOTHING.test(t) ? "" : t, next: "yes" };
  }
}
