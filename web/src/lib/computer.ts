import type { ComputerAction, ComputerInfo } from "../api";

/** "Open Chrome", "volume up", "find my budget file". Understood here in the browser; nothing of it goes to the server or its AI. */
export interface ComputerWish {
  action: ComputerAction;
  name: string;
  /** Can lose unsaved work: Atlas asks first. */
  ask?: string;
  /** What to do with the file that is found. */
  then?: "open" | "recycle";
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
  [/^(?:take|make|capture) (?:a )?(?:screen ?shot|picture of (?:the|my) screen)$|^screen ?shot$/, "screenshot"],
  [/^(?:show (?:me )?(?:my |the )?desktop|minimi[sz]e (?:everything|all(?: windows)?))$/, "show-desktop"],
  [new RegExp(`^(?:how is ${PC}(?: doing)?|computer (?:health|status)|check ${PC}|how much (?:disk )?(?:space|memory|battery)(?: is(?: there)?)?(?: left| free)?(?: do i have)?(?: left)?|battery(?: level| status)?|disk space)$`), "health"],
  [new RegExp(`^lock ${PC}$|^lock (?:the |my )?screen$`), "lock"],
  [new RegExp(`^(?:cancel|stop) (?:the )?(?:shut ?down|restart)$`), "cancel-shutdown"],
  [new RegExp(`^(?:shut ?down|turn off|switch off|power off)(?: ${PC})$|^shut ?down$`), "shutdown", "Shut down the computer?"],
  [new RegExp(`^(?:restart|reboot)(?: ${PC})$|^(?:restart|reboot)$`), "restart", "Restart the computer?"],
  [new RegExp(`^put ${PC} to sleep$|^sleep ${PC}$`), "sleep", "Put the computer to sleep?"],
];
const simple = (t: string) => t.toLowerCase().replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}'.+#/ -]/gu, " ").replace(/\.(?=\s|$)/g, " ").replace(/\b(?:please|for me|now)\b/g, " ").replace(/\s+/g, " ").trim();

/**
 * `said`: without "hey Atlas". `info`: what this computer offers; a program counts only when it is in its Start menu, so "open the
 * leave policy" stays what it was. null: nothing for the computer.
 */
export function computerWish(said: string, info: ComputerInfo | null): ComputerWish | null {
  const t = simple(said);
  for (const [rx, action, ask] of FIXED) if (rx.test(t)) return { action, name: "", ask };
  let m = /^(?:search|google|look up)(?: (?:the )?(?:web|internet|google|online))? for (.{2,150})$/.exec(t) ?? /^google (.{2,150})$/.exec(t);
  if (m && /web|internet|google|online/.test(t.slice(0, t.length - m[1].length))) return { action: "search-web", name: m[1] };
  m = new RegExp(`^(?:open|show|go to) (?:me )?(?:my |the )?(downloads|documents|desktop|pictures|videos|music) folder${HERE}$`).exec(t);
  if (m) return { action: "open-folder", name: m[1] };
  m = /^(?:find|search for|look for|open|show me|delete|remove)(?: me)? (?:my |the |a )?(?:(?:file|document) (?:called |named )?(.{2,80})|(.{2,80}?) (?:file|sheet|presentation)|((?:excel|word|pdf) .{2,80}))(?: (?:on|in) (?:my|this) (?:computer|laptop|pc))?$/.exec(t);
  if (m && (info?.on || new RegExp("computer|laptop|pc").test(t))) return { action: "find-file", name: (m[1] ?? m[2] ?? m[3]).trim(), then: /^(?:delete|remove)/.test(t) ? "recycle" : /^(?:open|show)/.test(t) ? "open" : undefined };
  m = new RegExp(`^(open|start|launch|run|go to|close|quit|exit)(?: up)? (?:the |my )?(.{2,60}?)(?: (?:app|program|application|website|site))?${HERE}$`).exec(t);
  if (!m) return null;
  const [, verb, name] = m;
  const known = info?.programs.some((p) => p === name || ` ${p} `.includes(` ${name} `)) ?? false;
  if (/^(?:close|quit|exit)$/.test(verb)) return known ? { action: "close-program", name, ask: `Close ${name}? Save your work first.` } : null;
  if (known && verb !== "go to") return { action: "open-program", name };
  const address = name.replace(/ dot /g, ".").replace(/\s+/g, "");
  if (SITES.includes(name) || /^(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[\w./-]*)?$/.test(address)) return { action: "open-site", name: SITES.includes(name) ? name : address };
  return new RegExp("computer|laptop|\\bpc\\b").test(t) ? { action: "open-program", name } : null;
}

/** "The second one", after Atlas read several files. */
export function pick(said: string, n: number): number | null {
  const t = simple(said).replace(/^(?:open |take |delete )?(?:the )?/, "").replace(/ (?:one|file)$/, "");
  const at = [["first", "1", "one", "1st", "number one"], ["second", "2", "two", "2nd", "number two"], ["third", "3", "three", "3rd", "number three"], ["fourth", "4", "four", "4th", "number four"], ["fifth", "5", "five", "5th", "number five"]].findIndex((w) => w.includes(t));
  const i = t === "last" ? n - 1 : at;
  return i >= 0 && i < n ? i : null;
}
