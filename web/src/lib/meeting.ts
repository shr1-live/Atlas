import { parseReminder } from "./notebook";

/** "Put a meeting with Raj tomorrow at 4 for 30 minutes in my calendar". It stays in this browser: the person opens the file and saves it. */
export interface Meeting {
  title: string;
  at: number;
  minutes: number;
}
const DAY = "today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const NUM = "half an|an?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|forty five|forty|\\d{1,3}(?:[.,]\\d)?";
const COUNT: Record<string, number> = { "half an": 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, "forty five": 45, forty: 40 };
const VERB = "put|add|schedule|set up|set|create|book me|book|make me|make|plan|organi[sz]e|arrange|fix|new";
const NOUN = "meeting|video call|call|appointment|interview|event|lunch|dinner|catch[- ]?up|stand-?up";
/** What may follow the noun. "Meeting policy", "event budget" and "call quality" are something else. */
const AFTER = `(?=\\s*$|,?\\s+(?:with|to|about|for|on|at|in|into|from|called|next|this|${DAY}|\\d)\\b)`;
const CALENDAR = /\s*\b(?:in|to|into|on) (?:my |the |our )?(?:calendar|diary)\b/gi;
const TIME = new RegExp(`\\b(?:${DAY}|next week|at (?:\\d|noon|ten|nine|eight|seven|six|five|four|three|two|one|eleven|twelve)|\\d{1,2}(?:[:.]\\d\\d)? ?(?:a\\.?m|p\\.?m)|in (?:${NUM}) (?:minutes?|hours?|days?))\\b`, "i");
const FULL = new RegExp(`^(?:(?:${VERB})\\s+)((?:[\\w'’-]+\\s+){0,6}?)(${NOUN})\\b${AFTER}`, "i");
const BARE = new RegExp(`^(?:(?:a|an|the|my)\\s+)?(${NOUN})\\b${AFTER}`, "i");
const OTHER = /\b(?:app|dashboard|polic(?:y|ies)|summary|report|documents?|list|tool|letter|template|tile|tracker|software|page|website|reminder|notes?|budget)\b/i;
const QUESTION = /\?|^(?:what|how|when|which|who|where|why|does|do|did|is|are|was|can|may|should|must)\b|[,:;.]\s*(?:how|what|who|when|where|why|which|does|do i|do we|is|are|can i|may i|should)\b/i;

/** The words of a meeting to make, or null when the sentence is something else. Meetings are private: they never become a question for the server. */
export const meetingWords = (said: string): string | null => {
  let t = said.trim().replace(/[.!]+$/, "").replace(/,? please$/i, "");
  if (QUESTION.test(t)) return null;
  // "Tomorrow at 4 put a meeting with Raj in my calendar"
  const late = new RegExp(`^(.{3,40}?),?\\s+((?:${VERB})\\s.*)$`, "i").exec(t);
  if (late && TIME.test(late[1]) && new RegExp(`^(?:${DAY}|on|at|in|next)\\b`, "i").test(late[1])) t = `${late[2]} ${late[1]}`;
  const cal = CALENDAR.test(t);
  CALENDAR.lastIndex = 0;
  const full = FULL.exec(t);
  if (full && !OTHER.test(full[1]) && !/\b(?:with|about|for|to|of|from)\b/i.test(full[1].replace(CALENDAR, " ")) && (cal || TIME.test(t) || /^(?:meeting|appointment|video call)$/i.test(full[2])) && !(/^(?:fix|new)\b/i.test(t) && !TIME.test(t))) return t.replace(new RegExp(`^(?:${VERB})\\s+`, "i"), "");
  if (cal && new RegExp(`^(?:${VERB})\\s`, "i").test(t)) return t.replace(new RegExp(`^(?:${VERB})\\s+`, "i"), ""); // "add dentist tomorrow at 9 to my calendar"
  return BARE.test(t) && TIME.test(t) ? t : null;
};

const clock = (h: string, half: string | undefined) => {
  const [a, b = "0"] = h.split(/[:.]/);
  return (Number(a) % 12) * 60 + Number(b) + (/^p/i.test(half ?? "") ? 720 : 0) + (Number(a) > 12 ? 720 : 0);
};
type Parsed = Meeting & { guessed?: "am" | "pm" };
export function parseMeeting(words: string, now = new Date()): Parsed | null {
  let minutes = 60;
  let text = ` ${words.replace(/,? please$/i, "").replace(CALENDAR, " ")} `;
  // "from 4 to 5 pm"
  text = text.replace(/\bfrom (\d{1,2}(?:[:.]\d\d)?)\s*([ap]\.?m\.?)?\s*(?:to|until|till|-)\s*(\d{1,2}(?:[:.]\d\d)?)\s*([ap]\.?m\b\.?)?/i, (_, a: string, h1: string | undefined, b: string, h2: string | undefined) => {
    let first = h1 ?? h2;
    if (!h1 && h2 && clock(a, h2) >= clock(b, h2)) first = /^p/i.test(h2) ? "am" : "pm"; // "from 11 to 1 pm"
    minutes = (clock(b, h2 ?? first) - clock(a, first) + 1440) % (h2 ? 1440 : 720) || 60;
    return `at ${a}${first ? ` ${first}` : ""}`;
  });
  // "for an hour and a half", "a 30 minute meeting"; "in 30 minutes" is when, not how long
  text = text.replace(new RegExp(`(\\bin (?:about )?)?(?:\\bfor )?\\b(${NUM})[ -]*(hours?|hrs?|minutes?|mins?)\\b( and a half| (?:and )?(${NUM}) (?:minutes?|mins?))?(?! (?:before|after)\\b)`, "gi"), (all: string, when: string | undefined, n: string, unit: string, more: string | undefined, extra: string | undefined) => {
    if (when) return all;
    const num = (x: string) => COUNT[x.toLowerCase()] ?? Number(x.replace(",", "."));
    minutes = Math.round(num(n) * (/^h/i.test(unit) ? 60 : 1) + (extra ? num(extra) : more ? 30 : 0));
    return " ";
  });
  text = text.replace(new RegExp(`\\bfor (?=(?:${DAY}|next|at \\d|on)\\b)`, "gi"), "").replace(/\s+/g, " ").trim().replace(/^(?:(?:a|an|the|my|me|new|another|short|quick)\s+)+/i, "");
  const noun = new RegExp(`^((?:[\\w'’-]+\\s+){0,5}?(?:${NOUN}))\\b${AFTER}`, "i").exec(text);
  const kind = noun && !TIME.test(noun[1]) ? noun[1] : "";
  const rest = text.slice(kind.length).trim();
  const r = parseReminder(`remind me ${rest}`, now);
  if (!r || minutes < 5 || minutes > 720) return null;
  const what = r.what === "your reminder" ? "" : r.what;
  // the small word in front of it was taken away as if it were a reminder: "call to Raj"
  const at = what ? rest.indexOf(what) : -1;
  const link = at > 0 ? (/\b(to|about|that|of)\s+$/i.exec(rest.slice(0, at))?.[1] ?? "") : "";
  const title = [kind, link, what].filter(Boolean).join(" ") || "Meeting";
  return { title: title.charAt(0).toUpperCase() + title.slice(1), at: r.at, minutes, guessed: r.guessed };
}

/** "Make it 5 pm", "no, with Priya": the same meeting, changed. null: not understood. */
export function changeMeeting(old: Meeting, words: string, now = new Date()): Parsed | null {
  const said = words.trim().replace(/^(?:(?:no|make it|change it(?: to)?|move it(?: to)?|better|rather|i mean|it is|set it to)[, ]+)+/i, "").replace(/[.!]+$/, "");
  const whole = meetingWords(said);
  if (whole) return parseMeeting(whole, now);
  if (QUESTION.test(said)) return null;
  const who = /^(?:with|about)\s+(?!\d)\S/i.test(said);
  const day = new RegExp(`\\b(?:${DAY}|next|in (?:${NUM}))\\b`, "i").test(said);
  const base = day ? now : new Date(new Date(old.at).setHours(0, 0, 0, 0) - 60_000);
  const text = /^\d/.test(said) ? `at ${said}` : said;
  const m = parseMeeting(`meeting ${text}`, base);
  if (!m) return who && !TIME.test(said) ? { ...old, title: `Meeting ${said}` } : null;
  let at = m.at;
  if (day && !/\bat\b|\d/.test(said)) at = new Date(m.at).setHours(new Date(old.at).getHours(), new Date(old.at).getMinutes(), 0, 0); // "tomorrow": the same hour
  if (!day && m.guessed) {
    const h = new Date(at).getHours();
    if (h >= 1 && h <= 6) at += 12 * 3_600_000; // "at 5": nobody meets at five in the morning
  }
  return at > now.getTime() && (who || m.title === "Meeting") ? { title: who ? m.title : old.title, at, minutes: /\b(?:minutes?|hours?|from)\b/i.test(said) ? m.minutes : old.minutes } : null;
}

const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
/** One event in the form every calendar program reads (RFC 5545). */
export function icsOf(m: Meeting, now = Date.now()): string {
  const text = m.title.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/([\\;,])/g, "\\$1");
  // a line has at most 75 bytes; longer ones go on after a space
  const fold = (l: string) => {
    const out: string[] = [];
    let now = "";
    for (const ch of l) {
      if (new TextEncoder().encode(now + ch).length > 73) {
        out.push(now);
        now = "";
      }
      now += ch;
    }
    return [...out, now].join("\r\n ");
  };
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Atlas//Meeting//EN", "BEGIN:VEVENT", `UID:${now}-${m.at}@atlas`, `DTSTAMP:${utc(now)}`, `DTSTART:${utc(m.at)}`, `DTEND:${utc(m.at + m.minutes * 60_000)}`, fold(`SUMMARY:${text}`), "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
}
export function saveMeeting(m: Meeting) {
  const url = URL.createObjectURL(new Blob([icsOf(m)], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "meeting.ics";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
