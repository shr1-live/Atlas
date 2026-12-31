import type { ComputerAction, ComputerInfo } from "../api";

/** "Open Chrome", "volume up", "find my budget file". Understood here in the browser; nothing of it goes to the server or its AI. */
export interface ComputerWish {
  action: ComputerAction;
  name: string;
  /** Can lose unsaved work: Atlas asks first. */
  ask?: string;
  /** What to do with the file that is found. */
  then?: "open" | "recycle";
  /** Only a guess from the first word: no program of that name is known. An AI, when there is one, decides instead. */
  guess?: true;
}
const SITES = ["google", "youtube", "gmail", "github", "whatsapp", "linkedin", "outlook", "teams", "google drive", "google maps", "maps", "chatgpt", "claude", "supabase", "vercel", "render", "facebook", "instagram", "amazon", "wikipedia"];
const HERE = "(?: (?:on|of|in) (?:my|this|the) (?:computer|laptop|pc|system|machine))?";
const PC = "(?:(?:my|this|the) )?(?:computer|laptop|pc|system|machine)";
const FIXED: [RegExp, ComputerAction, string?][] = [
  [/^(?:turn (?:the )?volume up|volume up|(?:make it )?louder|increase (?:the )?volume|turn (?:it|the sound) up)$/, "volume-up"],
  [/^(?:turn (?:the )?volume down|volume down|(?:make it )?quieter|(?:decrease|reduce|lower) (?:the )?volume|turn (?:it|the sound) down)$/, "volume-down"],
  [/^(?:mute (?:the )?(?:sound|volume|computer|speakers?)|unmute(?: the)?(?: sound| volume| computer| speakers?)?|sound off|sound on)$/, "mute"],
  [/^(?:play|play (?:the )?(?:music|song|video)|(?:pause|stop|resume) (?:the )?(?:music|song|video))$/, "play-pause"],
  [/^(?:play )?(?:the )?next (?:song|track|video)$/, "next-track"],
  [/^(?:play )?(?:the )?(?:previous|last) (?:song|track|video)$/, "previous-track"],
  [/^(?:take|make|capture) (?:a |one |the )?(?:screen ?shot|picture of (?:the|my) screen)$|^screen ?shot$/, "screenshot"],
  [/^(?:show (?:me )?(?:my |the )?desktop|minimi[sz]e (?:everything|all(?: windows)?))$/, "show-desktop"],
  [new RegExp(`^(?:how is ${PC}(?: doing)?|computer (?:health|status)|check ${PC}|how much (?:disk )?(?:space|memory|battery)(?: is(?: there)?)?(?: left| free)?(?: do i have)?(?: left)?|battery(?: level| status)?|disk space)$`), "health"],
  [new RegExp(`^lock ${PC}$|^lock (?:the |my )?screen$`), "lock"],
  [new RegExp(`^(?:(?:cancel|stop|abort) (?:the )?(?:shut ?down|restart)|(?:don't|do not) (?:shut ?down|restart|turn off)(?: ${PC})?)$`), "cancel-shutdown"],
  [new RegExp(`^(?:shut ?down|turn off|switch off|power off)(?: ${PC})$|^shut ?down$`), "shutdown", "Shut down the computer? Save your work first."],
  [new RegExp(`^(?:restart|reboot)(?: ${PC})$|^(?:restart|reboot)$`), "restart", "Restart the computer? Save your work first."],
  [new RegExp(`^put ${PC} to sleep$|^sleep ${PC}$`), "sleep", "Put the computer to sleep?"],
];
const simple = (t: string) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'.+#/ -]/gu, " ").replace(/\.(?=\s|$)/g, " ").replace(/\b(?:please|for me|now|yaar)\b/g, " ").replace(/ (?:na|a bit|a little|once)\s*$/, " ").replace(/\s+/g, " ").trim();

/** These words belong to Atlas itself: "find my leave balance" is no file. */
export const ATLAS = /\b(?:leave|request|requests|policy|policies|balance|manager|report|reports|approval|documents?)\b/;

/**
 * `said`: without "hey Atlas". `info`: what this computer offers; a program counts only when it is in its Start menu, so "open the
 * leave policy" stays what it was. null: nothing for the computer.
 */
export function computerWish(said: string, info: ComputerInfo | null): ComputerWish | null {
  const t = simple(said);
  for (const [rx, action, ask] of FIXED) if (rx.test(t)) return { action, name: "", ask };
  let m = /^(?:search|google|look up)(?: (?:the )?(?:web|internet|google|online))? for (.{2,150})$/.exec(t) ?? /^google (.{2,150})$/.exec(t);
  if (m && /web|internet|google|online/.test(t.slice(0, t.length - m[1].length))) return { action: "search-web", name: m[1] };
  m = new RegExp(`^(?:open|show|go to) (?:me )?(?:my |the )?(downloads|documents|desktop|pictures|videos|music)( folder)?${HERE}$`).exec(t);
  if (m && (m[2] || (info?.on && m[1] !== "documents"))) return { action: "open-folder", name: m[1] }; // "open documents" is a page of Atlas
  // A search on this computer needs a sign that it is meant: "my ...", "the file ...", "called ...", "... on my computer". Else it is about the documents in Atlas.
  m = /^(find|search for|look for|open|show me|delete|remove) (.{2,120})$/.exec(t.replace(/ (?:in|from) (?:my |the )?(?:downloads|documents|desktop|pictures|videos|music)(?: folder)?$/, ""));
  if (m) {
    const [, verb, rest] = m;
    const here = / (?:on|in) (?:my|this) (?:computer|laptop|pc)$/.test(rest);
    const what = rest.replace(/ (?:on|in) (?:my|this) (?:computer|laptop|pc)$/, "");
    const file = /^(?:my |the |a )?file (?:called |named )?(.{2,80})$/.exec(what) ?? /^(?:my |the |a )?(?:document|sheet|presentation|picture|photo) (?:called|named) (.{2,80})$/.exec(what) ?? /^my (.{2,80}?) (?:file|sheet|presentation|document|picture|photo)$/.exec(what) ?? /^my ((?:excel|word|pdf) .{2,80})$/.exec(what) ?? (/^find|^look|^search/.test(verb) && !ATLAS.test(what) ? /^(?:the |a |an )?(.{2,60}?) (?:file|sheet)$/.exec(what) : null);
    const then = /^(?:delete|remove)/.test(verb) ? ("recycle" as const) : /^(?:open|show)/.test(verb) ? ("open" as const) : undefined;
    if (file && (here || (info?.on && (/\bfile\b|called|named/.test(what) || !ATLAS.test(what))))) return { action: "find-file", name: file[1].trim(), then };
    if (/^find|^look|^search/.test(verb) && ((here && what.length > 1) || (info?.on && !ATLAS.test(what) && /^my \S+(?: \S+){0,2}$/.test(what)))) return { action: "find-file", name: what.replace(/^(?:my|the) /, ""), then };
  }
  const two = /^(?:open|start|launch) .{2,40} and (?:go to|open) (.{2,60})$/.exec(t);
  if (two) return computerWish(`open ${two[1]}`, info);
  m = new RegExp(`^(open|start|launch|run|go to|close|quit|exit)(?: up)? (?:the |my )?(.{2,60}?)(?: (?:app|program|application|website|site|browser|window))?${HERE}$`).exec(t);
  if (!m) return null;
  const [, verb, name] = m;
  const known = info?.programs.some((p) => p === name || ` ${p} `.includes(` ${name} `)) ?? false;
  const here = /\b(?:computer|laptop|pc)\b/.test(t);
  if (/^(?:close|quit|exit)$/.test(verb)) {
    if (!known && !(info?.on && (here || /\b(?:app|program|window|browser)$/.test(t)))) return null;
    return { action: "close-program", name, ask: /chrome|edge|firefox|brave|opera|browser/.test(name) ? `Close ${name}? If Atlas is open in it, Atlas closes too.` : `Close ${name}? Save your work first.` };
  }
  if (known && verb !== "go to") return { action: "open-program", name };
  const address = name.replace(/ dot /g, ".").replace(/\s+/g, "");
  if (SITES.includes(name)) return { action: "open-site", name };
  if (/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w./-]*)?$/.test(address) && !/\.(?:pdf|docx?|xlsx?|pptx?|txt|csv|zip|png|jpe?g|gif|md|mp[34]|json|html?)$/.test(address) && !(/\./.test(name) && / /.test(name))) return { action: "open-site", name: address };
  // Clearly for the computer, but not known: said here, not sent to the server
  if (here) return { action: "open-program", name };
  return info?.on && verb !== "go to" && !ATLAS.test(name) && (/^(?:start|launch|run)$/.test(verb) || /\b(?:app|program|browser)$/.test(t)) ? { action: "open-program", name, guess: true } : null;
}

/** "Delete the second one", after Atlas read several files. The verb that is said now counts, not the one from before. */
export function pick(said: string, n: number): { at: number; then?: "open" | "recycle" } | null {
  const s = simple(said);
  const then = /^(?:delete|remove)\b/.test(s) ? ("recycle" as const) : /^(?:open|show)\b/.test(s) ? ("open" as const) : undefined;
  const t = s.replace(/^(?:open |take |show me |show |delete |remove )?(?:the )?/, "").replace(/ (?:one|file)$/, "");
  const at = t === "last" ? n - 1 : [["first", "1", "one", "1st", "number one", "number 1"], ["second", "2", "two", "2nd", "number two", "number 2"], ["third", "3", "three", "3rd", "number three", "number 3"], ["fourth", "4", "four", "4th", "number four", "number 4"], ["fifth", "5", "five", "5th", "number five", "number 5"]].findIndex((w) => w.includes(t));
  return at >= 0 && at < n ? { at, then } : null;
}
