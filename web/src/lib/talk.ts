import type { AskResponse } from "../api";
import { cleanForSpeech } from "./speech";

const MAX_SPOKEN = 420;

/** What Atlas says aloud: the start of the answer, where it comes from, and when to look at the screen instead. */
export function spokenAnswer(resp: AskResponse): string {
  if (resp.refused || !resp.answer) return "I could not find that in the documents you can read, so I will not guess.";
  const full = cleanForSpeech(resp.answer);
  let said = "";
  for (const s of full.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]?\s*/g) ?? [full]) {
    if (said && said.length + s.length > MAX_SPOKEN) break;
    said += s;
  }
  said = said.trim();
  const from = [...new Set(resp.sources.map((s) => s.title))].slice(0, 2);
  return [
    said,
    said.length < full.length ? "The rest is on the screen." : "",
    from.length ? `That is from ${from.join(" and ")}.` : "",
    resp.sources.some((s) => s.review === "overdue") ? "Careful, a document behind this is past its review day." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export type TalkCommand = "stop" | "briefing" | "repeat" | null;

/** Only the whole sentence counts, so "how do I stop my pension" stays a question. */
export function talkCommand(heard: string): TalkCommand {
  const t = heard.toLowerCase().replace(/[^\p{L}\p{N}' ]/gu, " ").replace(/\b(please|atlas|okay|ok|hey)\b/g, " ").replace(/\s+/g, " ").trim();
  if (/^(stop|stop listening|goodbye|good bye|bye|that's all|that is all|thank you|thanks|close|exit)$/.test(t)) return "stop";
  if (/^(what's new|what is new|briefing|my briefing|give me (my|the) briefing|good morning|what needs my attention)$/.test(t)) return "briefing";
  if (/^(repeat|repeat that|say that again|say it again|again)$/.test(t)) return "repeat";
  return null;
}
