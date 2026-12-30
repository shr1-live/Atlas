import { appOrder, heldOrder, readOrder } from "./buildOrder";
import { buildsNow } from "./builds";
import { projectWish } from "./buildTalk";
import { computerWish } from "./computer";
import { routineFor } from "./about";
import { sitesNow, siteWish } from "./sites";
import { routineWish, splitSteps } from "./steps";
import { talkCommand, withoutLead } from "./talk";
import type { ComputerInfo } from "../api";

/** Orders that make sense when they are typed on the home screen. Everything else there is a question for the documents. */
const TYPED = new Set(["build", "projects", "build-status", "build-stop", "remind", "remember", "remember-or-ask", "prefer", "notes", "forget", "about", "routines", "drop-routine", "today", "security", "stats", "briefing", "theme", "go", "open-app", "new-chat", "watch", "unwatch", "look", "mail", "meeting", "repairs", "hub", "lookup", "database", "account", "backup", "help", "type", "tomorrow", "call-me"]);

let pc: ComputerInfo | null = null;
export const setComputer = (x: ComputerInfo | null) => {
  pc = x;
};

/** "Is payroll down?" is only an order when payroll is a site on the list. */
const known = (s: ReturnType<typeof siteWish>) => s === "all" || (!!s && !("unknown" in s));

/** Is this for Atlas itself ("build me ...", "is my shop up"), and not a question about the documents? */
export function isOrder(text: string, pages: { to: string; label: string }[], user: string): boolean {
  const one = (t: string): boolean => {
    const cmd = talkCommand(t, pages);
    if (cmd) return TYPED.has(cmd.do) || (cmd.do === "go-on" && !!heldOrder(user)); // "go on" with the order that waited for Atlas Fixer
    const w = withoutLead(t);
    return !!(computerWish(w, pc) || known(siteWish(w, sitesNow() ?? [])) || projectWish(w, buildsNow().projects ?? []));
  };
  return one(text) || !!readOrder(text) || appOrder(text) || !!routineFor(user, text) || !!routineWish(text, one) || splitSteps(withoutLead(text), one).length > 1;
}
