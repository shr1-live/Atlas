import type { HubTab } from "./pilot";
import { meetingWords } from "./meeting";
import type { AiStats, AskResponse } from "../api";
import type { BuildWish } from "./buildTalk";
import { readOrder } from "./buildOrder";
import { KEY_REFUSED, REFUSALS } from "./refusals";
import { cleanForSpeech } from "./speech";

const MAX_SPOKEN = 420;

function sources(resp: AskResponse): string[] {
  return [...new Set(resp.sources.map((s) => (s.page != null ? `${s.title}, page ${s.page}` : s.title)))];
}

/** The first sentences, as much as is good to hear at once. */
function opening(full: string): string {
  let said = "";
  for (const s of full.match(/[^.!?]+(?:[.!?](?!\s|$)[^.!?]*)*[.!?]?\s*/g) ?? [full]) {
    if (said && said.length + s.length > MAX_SPOKEN) break;
    said += s;
  }
  if (said.length > MAX_SPOKEN * 1.5) said = said.slice(0, MAX_SPOKEN).replace(/\s+\S*$/, "") + ".";
  return said.trim();
}
/** The part of a long answer that was not spoken. */
export function restOfAnswer(resp: AskResponse): string {
  if (resp.refused || !resp.answer) return "";
  const full = cleanForSpeech(resp.answer);
  const said = opening(full);
  return said.length < full.length ? full.slice(full.startsWith(said) ? said.length : said.length - 1).trim() : "";
}

/** What Atlas says aloud: the start of the answer, where it comes from, and when to look at the screen instead. */
export function spokenAnswer(resp: AskResponse): string {
  const joined = resp.standalone_question ? "Taken together with your last question. " : "";
  // An empty answer is no proof that the documents say nothing
  if (!resp.refused && !cleanForSpeech(resp.answer ?? "")) return "The answer came back empty, so I have nothing to tell you. Please ask again.";
  if (resp.refused || !resp.answer) {
    const why = REFUSALS[resp.reason ?? ""] ?? REFUSALS.no_evidence;
    const key = resp.fallback_reason === "key_rejected" ? ` ${KEY_REFUSED}` : "";
    return `${joined}${why.lead ?? "I will not guess."} ${why.line}${key}`;
  }
  const full = cleanForSpeech(resp.answer);
  const said = opening(full);
  const from = sources(resp).slice(0, 2);
  return [
    joined + said,
    said.length < full.length ? "The rest is on the screen." : "",
    from.length ? `That is from ${from.join(" and ")}.` : "",
    resp.generator === "general" ? "That is general knowledge, not from your documents." : "",
    resp.second?.verdict === "doubts" ? "I am not sure: a second model does not agree. Please read the source." : "",
    resp.sources.some((s) => s.review === "overdue") ? "Careful, a document behind this is past its review day." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function spokenSources(resp: AskResponse | null): string {
  const from = resp ? sources(resp) : [];
  return from.length ? `The last answer is from ${from.join(", and ")}.` : "The last answer had no source.";
}

export function spokenStats(s: AiStats): string {
  if (!s.totals.ask) return `Nobody asked a question in the last ${s.days} days.`;
  return `In the last ${s.days} days people asked ${s.totals.ask} questions. Atlas answered ${s.answered} and refused ${s.refused}.${s.errors ? ` ${s.errors} failed with an error.` : " No errors."}`;
}

export type TalkCommand =
  | { do: "stop" | "pause" | "briefing" | "repeat" | "full" | "sources" | "stats" | "documents" | "help" | "new-chat" | "slower" | "faster" | "british" | "time" | "date" | "search-all" | "wake-on" | "wake-off" | "security" | "show" | "block" | "notes" | "forget" | "no" | "remember-or-ask" | "full-screen" | "small" | "go-on" | "projects" | "build-status" | "build-stop" | "about" | "routines" | "today" | "repairs" }
  | { do: "hub"; tab: HubTab }
  | ({ do: "build"; from?: string; tech?: string } & BuildWish)
  | { do: "call-me"; as: "sir" | "ma'am" | "name" | "none" }
  | { do: "go"; to: string; label: string }
  | { do: "theme"; theme: "light" | "dark" }
  | { do: "search-in"; name: string }
  | { do: "open-app"; name: string }
  /** An app that exists or is being made (only the AI says this one). `name`: "" when none was named. */
  | { do: "my-app"; name: string }
  /** The person's own to-do list (only the AI says this one). `text`: the whole sentence. */
  | { do: "tasks"; text: string }
  | { do: "remind" | "remember" | "prefer" | "drop-routine" | "unwatch"; text: string }
  | { do: "watch"; url: string; name: string }
  | { do: "look" | "mail" | "meeting"; text: string }
  | { do: "lookup" | "database" | "account"; text: string }
  | { do: "tomorrow" | "backup" }
  | { do: "type"; text: string; where: string };

const plain = (t: string) =>
  t
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}' ]/gu, " ")
    .replace(/\b(please|okay|ok|now|(?:could|can) (?:you|u))\b/g, " ")
    .replace(/^\s*(hey |hello |hi )?atlas\b/, " ")
    .replace(/\batlas\s*$/, " ")
    .replace(/\s+/g, " ")
    .trim();

const ABLE = /^(?:(?:hey |ok |okay |so+ |and |please )*(?:atlas[, ]+)?)*(?:what (?:all |else )?can (?:you|u|atlas) (?:all )?do(?: for (?:me|now|us))*(?: now)?|(?:show|tell)(?: me)? (?:everything|all|what) (?:that )?(?:you|u|atlas) can do|everything (?:you|u|atlas) can do|(?:what are|show me|open|list) (?:all )?(?:your|atlas) (?:features|abilities|capabilities)|what are (?:the )?(?:features|capabilities) of atlas)$/i;
const FIXED: [RegExp, TalkCommand][] = [
  [/^(stop|stop talking|goodbye|good bye|bye|that's all|that is all|close|exit|quit|end|cancel)$/, { do: "stop" }],
  [/^(pause|go to sleep|sleep|stop listening|microphone off|mute)$/, { do: "pause" }],
  [/^(what's new|whats new|what is new|briefing|my briefing|(give|read) me (my|the) briefing|good (morning|afternoon|evening)|what needs my attention)$/, { do: "briefing" }],
  [/^(security|security report|any (attacks|attackers|alerts)|are we under attack|are we safe|is (someone|anyone) attacking us)$/, { do: "security" }],
  [/^(show me|show it|show me that|open it)$/, { do: "show" }],
  [/^(block (it|them|that|that address|this address|the attacker|him))$/, { do: "block" }],
  [/^(go on|continue|carry on|keep going|finish that)$/, { do: "go-on" }],
  [/^(full screen|go full screen|big screen|show the big screen)$/, { do: "full-screen" }],
  [/^(small screen|exit full screen|leave full screen|close full screen|make it small)$/, { do: "small" }],
  [/^((show me |what are |list |open )?my (apps|projects|software)|what (have|did) you (built|build))$/, { do: "projects" }],
  [/^(is it (ready|done|finished)( yet)?|how is the (build|app|dashboard|software) (going|coming along)|(is the )?(build|app|dashboard|software) (ready|done|finished)|build status|who is working|what is the team doing|what are the agents doing)$/, { do: "build-status" }],
  [/^(what (did|have) (you|u) (repair|fix|repaired|fixed)( today| so far)?|(is )?self repair status|is self repair (on|off)|how is (the )?self repair|what are (you|u) (repairing|fixing))$/, { do: "repairs" }],
  [/^((open|show|show me|set up|start|stop|turn on|turn off|switch on|switch off|pause) (the )?self repair|self repair( on| off)?|(turn|switch) (the )?self repair (on|off)|(repair|fix|heal) my projects)$/, { do: "hub", tab: "repair" }],
  [/^(open|show|show me) (your |atlas )?memory$|^(open|show|show me) what (you|u) remember$/, { do: "hub", tab: "memory" }],
  [/^(open|show|show me) your (costs?|budget)$|^how much (did|do) (you|u) (cost|use)( today)?$/, { do: "hub", tab: "cost" }],
  [/^(open|show|show me) (the |your )?log$|^what (did|have) (you|u) (do|done)( today| so far)?$|^(open|show|show me) what (you|u) did$/, { do: "hub", tab: "log" }],
  [/^(open|show|show me|connect) (my )?(other )?accounts$/, { do: "hub", tab: "accounts" }],
  [/^((do i have |any |show me |read |check )(my )?(new |unread )?(e ?mails?|mails?)|(my )?unread (e ?mails?|mails?)|(check|read|show me) my (inbox|gmail)|what is in my inbox)$/, { do: "account", text: "gmail" }],
  [/^((what are |show me |list |read |check )?my (open )?(jira )?(tickets|jira tasks|jira issues|jira tickets|jira)|what do i have in jira)$/, { do: "account", text: "jira" }],
  [/^((is|are) (the |my )?(last )?(deploys?|deployments?) (done|ready|finished|live|okay|fine)|(check|show me|how are|how is) (the |my )?(last )?(deploys?|deployments?)|did the (last )?(deploy|deployment) (work|fail)|(deploy|deployment) status)$/, { do: "account", text: "deploys" }],
  [/^((make|create|start|do|take) (a |the )?(backup( of (the|my|our) database)?|(database )?(backup|copy) (of|from) (the|my|our) database|database backup|copy of (the|my|our) database)( now)?|back ?up (the|my|our) database( now)?)$/, { do: "backup" }],
  [/^(are (you|u) (healthy|all right|fine)|check yourself|(repair|heal|fix) yourself|(open|show|show me) your health)$/, { do: "hub", tab: "health" }],
  [/^(stop|cancel) (the )?(build|building)$/, { do: "build-stop" }],
  [/^call me sir$/, { do: "call-me", as: "sir" }],
  [/^call me (ma'?am|madam)$/, { do: "call-me", as: "ma'am" }],
  [/^call me by my (first )?name$/, { do: "call-me", as: "name" }],
  [/^(don't|do not|stop) call(ing)? me (sir|ma'?am|madam|anything)$/, { do: "call-me", as: "none" }],
  [/^(no|never mind|don't|do not|no thanks)$/, { do: "no" }],
  [/^(what do you remember|what did i note( down)?( about .{2,40})?|what did i (ask|tell) you to remember|((what|show|read|tell|list|open|give) .{0,20})?my (notes|reminders))$/, { do: "notes" }],
  [/^(forget (everything|it all|all my notes))$/, { do: "forget" }],
  [/^(what do you know about me|my preferences|what (do|are) (i|my) (like|preferences|prefer))$/, { do: "about" }],
  [/^((what are |list |show me |tell me )?my routines|what routines do i have|routines)$/, { do: "routines" }],
  [/^((what are )?my (meetings|calendar|appointments|schedule|plans?)( for)?( today)?|what meetings do i have( today)?|do i have (an?y? )?(meetings?|appointments?)( with .{2,30}?)?( today)?|(what is|what's|when is) my next (meeting|appointment)|how is my day|what does my day look like)$/, { do: "today" }],
  [/^((what are )?my (meetings|calendar|appointments|schedule|plans?|day)( for)? tomorrow|what (is|do i have)( on)? tomorrow|what's on tomorrow|do i have (any )?(meetings|appointments) tomorrow)$/, { do: "tomorrow" }],
  [/^((what are )?(my|the) reminders (for )?today|what (is on|do i have( on)?) today|what's on today|my day)$/, { do: "today" }],
  [/^(repeat|repeat that|say (that|it) again|again)$/, { do: "repeat" }],
  [/^(read (it|that) all|read (me )?(the )?(full|whole) answer|read everything)$/, { do: "full" }],
  [/^(where is that from|where does that come from|what (is|are) the sources?|which document is that|sources?)$/, { do: "sources" }],
  [/^(how is it going|how are we doing|status|status report|how many questions did people ask|show me the numbers)$/, { do: "stats" }],
  [/^(how many documents (do we have|are there)|how many documents)$/, { do: "documents" }],
  [/^(help|what can i say|what can you do|commands)$/, { do: "help" }],
  [/^(start (a )?)?new chat$/, { do: "new-chat" }],
  [/^(speak |talk )?(slower|more slowly)$/, { do: "slower" }],
  [/^(speak |talk )?faster$/, { do: "faster" }],
  [/^(use (a |the )?)?british voice$/, { do: "british" }],
  [/^what time is it$|^what's the time$/, { do: "time" }],
  [/^(what's the date|what is the date|what day is it|what's today's date)( today)?$/, { do: "date" }],
  [/^(search (in )?(everywhere|all documents|everything))$/, { do: "search-all" }],
  [/^(wait for (hey )?atlas|wait for me|stand by|standby)$/, { do: "wake-on" }],
  [/^(stop waiting|don't wait|do not wait)$/, { do: "wake-off" }],
];

/** Taste, said as a sentence about oneself. "Remember that I like tea" stays a private note. */
const LIKE = /^(?:i (?:always|never|usually|generally) (?:want|like|use|prefer)|i (?:prefer|like|love|hate|don'?t like|do not like)|always (?:use|show|make|write|give)|never (?:use|show|make|write)|from now on|my favou?rite) .{3,}/i;
/** Only when the screen itself is meant. "What does this policy mean" is a question for the documents. */
const LOOK = /\b(?:on|at|read) (?:my|this) screen\b|^what(?:'s| is| does) this (?:error|warning|error message|pop ?up|message box)(?: (?:mean|say|about|here))?\W*$|^(?:explain|read) this (?:error|warning|error message|pop ?up)\W*$/i;
const NO_LOOK = /\b(?:policy|policies|allowed|hours|rules?|handbook)\b/i;
const TYPE = /^(type|write|dictate) (.{1,1500}?) (?:in|into|to|on) (?:the |my )?(microsoft word|word|excel|notepad|outlook|teams|powerpoint|onenote|slack|whatsapp|wordpad)(?: (?:window|app|document|file|chat))?(?: please)?$/i;
/** "Write a summary of the travel policy in Word" wants new words from the documents, not this text. */
const NEW_WORDS = /^(?:a|an|the|my) (?:\w+ ){1,3}(?:of|about|for|on)\b/i;
const NO_MAIL = /^\s*(?:fields?|inputs?|columns?|buttons?|links?|forms?|validation|policy|policies|rules?|address(?:es)?|retention|server|security|guidelines?|templates?|tracker|app)\b/i;
/** Every sentence that sounds like a mail or like typing is private: it is done here, or Atlas asks again. It is never sent as a question. */
function mailWords(t: string): string | null {
  const m = /^(?:send|write|draft|compose|prepare|make)\s+((?:[\w'’-]+\s+){0,5}?)(?:e-?mail|mail|reply)\b(.*)$/i.exec(t);
  if (m) return NO_MAIL.test(m[2]) || /\b(?:summary|report|list|policy|dashboard|tracker)\b/i.test(m[1]) ? null : /^(?:(?:me|a|an|the|short|quick|new|polite)\s+)*$/i.test(m[1]) && !m[2].trim() ? "" : t;
  return /^(?:e-?mail|mail)\s+(?!policy|rules|address)[\w'’.@+-]+(?: \w+)?\s+(?:that|about|and|to|saying)\b/i.test(t) || /^(?:write|reply)(?: back)? to (?!the documents)[\w'’.@+-]+(?: \w+)?\s+(?:that|about|and|saying)\b/i.test(t) ? t : null;
}
/** Words of the company: such a sentence is a question for the documents. */
const HOUSE = /\b(?:polic(?:y|ies)|handbook|guidelines?|rules?|documents?|we|our|us|my|i|allowed|must|leave|expenses?|salar(?:y|ies)|payslips?|vacation|holidays?|sick|notice|dress code|approv\w+|limits?|benefits?|submit|retention|procedures?|contracts?)\b/i;
const OURS = /\b(?:polic(?:y|ies)|handbook|guidelines?|rules|our|we|my)\b/i;
/** For the internet: "look up ...", or a question that names the internet. When it sounds like the company, the documents answer. */
function lookupWords(t: string): string | null {
  const said = t.replace(/\?+$/, "").trim();
  const order = /^(?:look up|look for|search for|search|find out|find|check)\s+(.{3,470}?)\s+(?:(?:on|from|in) the (?:internet|web)|online)$/i.exec(said);
  if (order) return OURS.test(order[1]) ? null : order[1];
  const asks = /^((?:what|which|who|when|how|where|is|are|does|do|did)\b.{3,470}?)\s+on the (?:internet|web)$/i.exec(said);
  if (asks) return HOUSE.test(asks[1]) ? null : asks[1];
  const up = /^look up (?!(?:the )?(?:web|internet|google|online)\b)(.{3,480})$/i.exec(said);
  return up && !HOUSE.test(up[1]) ? up[1] : null;
}
/** Rows of the person's own database: never a question for the server. */
function databaseWords(t: string): string | null {
  if (/\b(?:polic(?:y|ies)|rules?|handbook|guidelines?|procedures?)\b/i.test(t)) return null;
  const said = t.replace(/\?+$/, "").trim();
  const ask = /^(ask|query|search|check|look in)\s+(?:(my|our)|the)?\s*(?:database|db)\b[\s,:]*(?:(for|about|if|whether)\s+)?(.{3,480})$/i.exec(said);
  if (ask && (ask[2] || ask[3] || /^ask$/i.test(ask[1]))) return ask[4];
  const end = /^(.{3,480}?)\s+(?:in|from)\s+(?:my|our)\s+(?:database|db)$/i.exec(said) ?? /^((?:how many|count|list|show)\b.{3,470}?)\s+(?:in|from)\s+the\s+(?:database|db)$/i.exec(said);
  return end ? end[1] : null;
}
/** Anything that asks for one's own mails. Atlas reads only who wrote and the subject of the unread ones. */
const MY_MAIL = /^(?:(?:check|read|show(?: me)?|open|see|search)\s+(?:my|the last|the latest)\b.*\b(?:e-?mails?|mails?|inbox|gmail)\b.*|(?:do i have|have i got|did i get|are there|is there|any)\b.*\b(?:e-?mails?|mails?)\b(?:\s+(?:from|about|today|yesterday|for me)\b.*)?|what(?:'s| is) in my inbox)$/i;
const LEAD = /^\s*(?:(?:hey|hi|hello|ok|okay)[\s,]+)?(?:(?:atlas|atlus|at last)\b[\s,.!?]*)?(?:(?:please|pls|kindly|now|and|so|also|just|okay|ok|yes|yeah|well|um+|uh+|(?:can|could|would|will) (?:you|u)|i (?:want|need|would like) (?:you|u) to|i'd like (?:you|u) to|i want to|i need to|i have to|i must|let me(?! know)|let's|help me)[\s,]+)*/i;
const REMIND = /\bremind me\b|^reminder(?=\s*[:,]|\s+(?:to|for|at|in|on|about|that|tomorrow)\b)|^(?:(?:create|add|make|schedule|put|set|give|i need|i want|i'd like|new|another)\b.{0,20}\breminder\b(?! (?:policy|policies|letters?|e?mails?|template)))/i;
const TELL = /^(?:wake me(?: up)?|(?:let me know|tell me|alert me|ping me|notify me)(?= (?:in (?:about )?(?:\d+|an?|half an?|one|two|three|four|five|ten|fifteen|twenty|thirty) (?:sec|min|hour|day|week)|at \d|tomorrow|tonight)))\b/i;
const NOTE = /^(?:i (?:must|should) not forget|i mustn't forget|not forget|do ?n[o']?t forget|don't let me forget|remember|(?:(?:make|take|write|add|save|create|new|another|a|an|this|that|me|quick|short|personal|private)\s+){0,4}note(?! (?:field|column|box|button|section)\b)|save (?:this|that|it)|(?:write|jot|put) (?:this |that |it )?down|keep in mind)\b[\s:,.]*(?:(?:down|of|this|that|as a note)\b[\s:,]*)*/i;
const INSIDE = /\b(?:remember that|note that|note down|write down|don't forget)\b/i;
const ASKS = /^(?:what|how|when|which|who|where|why|does|do|did|is|are|was|should|must|may)\b/i;
/**
 * Notes and reminders are private: every sentence that sounds like one is handled here, in the browser. It never goes to the
 * server or the AI, also when Atlas does not understand it. The person's own words are kept as they are.
 */
function privateWords(heard: string): TalkCommand | null {
  const t = heard.replace(/[’‘]/g, "'").replace(LEAD, "").trim();
  if (REMIND.test(t)) return { do: "remind", text: /\bremind me\b/i.test(t) ? t : t.replace(/^.*?\breminder\b[\s:,]*/i, "remind me ").replace(/^remind me\s+for\s+/i, "remind me ") };
  if (TELL.test(t)) return { do: "remind", text: t.replace(/^wake me(?: up)?/i, "remind me to wake up").replace(TELL, "remind me") };
  const note = NOTE.exec(t);
  if (note) {
    const text = t.slice(note[0].length).trim();
    // "Remember when we changed the travel policy?" can be a question. It is neither saved nor sent: Atlas asks.
    return /^(?:remember|note)\b/i.test(t) && ASKS.test(text) ? { do: "remember-or-ask" } : { do: "remember", text };
  }
  return !ASKS.test(t) && INSIDE.test(t) ? { do: "remember", text: t } : null;
}

/** The sentence without "hey Atlas, can you please". */
export const withoutLead = (heard: string) => heard.replace(LEAD, "");

/** Only a whole sentence counts, so "how do I stop my pension" stays a question. No command deletes, sends or approves anything. */
export function talkCommand(heard: string, pages: { to: string; label: string }[] = []): TalkCommand | null {
  const t = plain(heard);
  if (ABLE.test(heard.trim().replace(/[?.!]+$/, ""))) return { do: "hub", tab: "all" }; // before "can you" is taken away as politeness
  for (const [rx, cmd] of FIXED) if (rx.test(t)) return cmd;
  const theme = /^(?:switch to |turn on |use )?(?:the )?(dark|light) (?:mode|theme)$/.exec(t);
  if (theme) return { do: "theme", theme: theme[1] as "light" | "dark" };
  const only = /^(?:search|look) only in (?:the )?(.{3,80})$/.exec(t);
  if (only) return { do: "search-in", name: only[1] };
  const order = readOrder(heard);
  const wish = order?.sure ? { ...order.wish, ...(order.from ? { from: order.from } : {}), ...(order.tech ? { tech: order.tech } : {}) } : null;
  // "create a reminder app" is an app, "create a reminder to call Raj" is a reminder
  if (wish && /\b(?:reminders?|notes?|note[- ]taking) \w+$/i.test(wish.title)) return { do: "build", ...wish };
  const raw = withoutLead(heard).trim().replace(/[.!]+$/, "");
  if (LOOK.test(raw) && !NO_LOOK.test(raw) && raw.split(/\s+/).length <= 25) return { do: "look", text: raw };
  const typing = TYPE.exec(raw);
  if (typing && !(/^write$/i.test(typing[1]) && NEW_WORDS.test(typing[2]))) return { do: "type", text: typing[2].replace(/^["“](.*)["”]$/, "$1"), where: typing[3].toLowerCase() };
  if (/^(?:type|dictate) (?!of\b)\S/i.test(raw)) return { do: "type", text: raw.replace(/^\S+ /, ""), where: "" };
  const meeting = meetingWords(raw);
  if (meeting !== null) return { do: "meeting", text: meeting };
  const mail = mailWords(raw);
  if (mail !== null) return { do: "mail", text: mail };
  // "watch my-shop.vercel.app", "watch the shop at https://...", "watch https://... as My shop"
  const eye = /^\s*(?:watch|monitor|keep an eye on)\s+(.*?)\s*((?:https?:\/\/)?(?:[a-z0-9-]+(?:\.| dot ))+[a-z]{2,}(?:\/\S*)?)\s*(?:(?:as|called|named)\s+(.{2,40}))?$/i.exec(withoutLead(heard).trim().replace(/[.!?]+$/, ""));
  if (eye) {
    const url = eye[2].replace(/ dot /gi, ".");
    const name = (eye[3] ?? eye[1].replace(/^(?:the|my|our)\s+/i, "").replace(/\s*\b(?:web ?site|site)?\s*(?:at|on|,|:)?\s*$/i, "")).trim();
    const host = url.replace(/^https?:\/\//i, "").split(/[./]/)[0].replace(/-/g, " ");
    return { do: "watch", url, name: name.length > 1 ? name : host.charAt(0).toUpperCase() + host.slice(1) };
  }
  const off = /^(?:stop watching|do not watch|don't watch) (?:the |my )?(.{2,40})$/.exec(t);
  if (off) return { do: "unwatch", text: off[1] };
  const drop = /^(?:delete|remove|forget) (?:my |the )?(?:routine (?:called |named )?(.{3,60})|(.{3,60}?) routine)$/.exec(t);
  if (drop) return { do: "drop-routine", text: drop[1] ?? drop[2] };
  const like = withoutLead(heard).trim().replace(/[.!]+$/, "");
  if (LIKE.test(like) && !/\?$|\b(?:is (?:it|that|this)|can i|may i|should i|am i|do (?:i|we)|does|how|what|who|when|where|why|which|allowed)\b|, (?:do|does|can|is|are|will|may)\b|\bdo they\b|^i (?:(?:don'?t |do not )?like|love|hate) (?:to know|my)\b/i.test(like)) return { do: "prefer", text: like };
  const own = privateWords(heard);
  if (own) return own;
  const db = databaseWords(raw);
  if (db) return { do: "database", text: db };
  if (MY_MAIL.test(raw.replace(/\?+$/, "")) && !NO_LOOK.test(raw) && !/\bretention\b/i.test(raw)) return { do: "account", text: "gmail" };
  const web = lookupWords(raw);
  if (web) return { do: "lookup", text: web };
  if (wish) return { do: "build", ...wish };
  const app = /^(?:(?:open|start|launch) (.{2,40}) on (?:my|this) (?:computer|laptop|pc)|launch (.{2,40}))$/.exec(t);
  if (app) return { do: "open-app", name: app[1] ?? app[2] };
  const go = /^(?:open|go to|show me|show|take me to)(?: the)? (.+?)(?: page)?$/.exec(t);
  if (go) {
    const page = [{ to: "/ask", label: "Ask" }, { to: "/ask", label: "home" }, { to: "/ask", label: "chat" }, ...pages].find((p) => p.label.toLowerCase() === go[1]);
    if (page) return { do: "go", to: page.to, label: page.label };
  }
  return null;
}

/**
 * Could this be a command in free words ("take me to my files")? Only then is the AI asked, so an ordinary question costs nothing extra.
 */
export function maybeCommand(heard: string): boolean {
  return /^(open|show|take|bring|go|turn|switch|change|make|read|give|set|launch|start|close|wake|put|let|call|look|find me|i want|i need|i'd like|i would like|is (someone|anybody|anyone)|are we)\b/.test(plain(heard)) && plain(heard).split(" ").length <= 16;
}

/** The AI's choice as a command, checked again here: only known names, a page that exists. `said`: the person's own sentence. */
export function fromAi(r: { command: string | null; text: string | null }, pages: { to: string; label: string }[], said = ""): TalkCommand | null {
  const text = r.text ?? "";
  switch (r.command) {
    case "tasks":
      return said ? { do: "tasks", text: said } : null; // the whole sentence: "the invoice is done" has more than one word that counts
    case "go": {
      const p = pages.find((x) => x.label.toLowerCase() === text.toLowerCase());
      return p ? { do: "go", to: p.to, label: p.label } : null;
    }
    case "dark":
    case "light":
      return { do: "theme", theme: r.command };
    case "search-in":
    case "open-app":
      return text ? { do: r.command, name: text } : null;
    case "my-app":
      return { do: "my-app", name: text };
    case "briefing": case "security": case "stats": case "documents": case "repeat": case "full": case "sources": case "help":
    case "new-chat": case "slower": case "faster": case "search-all": case "pause": case "stop":
      return { do: r.command };
    default:
      return null;
  }
}

/** What comes after "Hey Atlas". null: Atlas was not called. "" : called, nothing asked yet. */
export function afterWakeWord(heard: string): string | null {
  const m = /^\s*(?:(?:hey|hi|hello|ok|okay)[\s,]+)?(?:atlas|at last|atlus)\b[\s,.!?]*(.*)$/i.exec(heard);
  return m ? m[1].trim() : null;
}
