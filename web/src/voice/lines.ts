import { addressOf, courtesy, greet, waitLine } from "../lib/butler";
import { prepare } from "./atlasVoice";
import { readPrefs } from "./prefs";

/** The short sentences that Atlas says most are made ahead, so that they come at once. */
export function prepareLines(name: string) {
  const p = readPrefs();
  prepare([`${greet(addressOf(p.callMe, name))}.`, waitLine(p.callMe), courtesy("Yes?", p.callMe)], p.atlasVoice, p.rate);
}
