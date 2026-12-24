import { parseReminder } from "./notebook";

/** "Put a meeting with Raj tomorrow at 4 for 30 minutes in my calendar". It stays in this browser: the person opens the file and saves it. */
export interface Meeting {
  title: string;
  at: number;
  minutes: number;
}
const START = /^(?:(?:put|add|schedule|create|book|set up|make|plan|new|arrange|fix)\s+)(?:(?:a|an|the|my|new|another|short|quick|team)\s+)*(meeting|call|appointment|event|video call|interview)\b(?!\s+(?:rooms?|polic(?:y|ies)|rules?|notes?|minutes|agenda|summary|app|tracker|request|report|template|dashboard|planner|scheduler|center|centre)\b)(.*)$/i;
const COUNT: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty five": 45, "half an": 0.5 };

/** The words after "put a meeting", or null when the sentence is something else. */
export const meetingWords = (said: string): string | null => {
  const m = START.exec(said.trim().replace(/[.!]+$/, ""));
  return m ? `${m[1]}${m[2]}` : null;
};

export function parseMeeting(words: string, now = new Date()): (Meeting & { guessed?: "am" | "pm" }) | null {
  let minutes = 60;
  const text = words
    .replace(/\s*\b(?:in|to|into|on) (?:my |the |our )?(?:calendar|diary)\b/gi, "")
    .replace(/\s*\bfor (half an|an?|one|two|three|ten|fifteen|twenty|thirty|forty five|forty|\d{1,3})[ -]*(minutes?|mins?|hours?)\b/i, (_, n: string, unit: string) => {
      minutes = Math.round((COUNT[n.toLowerCase()] ?? Number(n)) * (/^h/i.test(unit) ? 60 : 1));
      return "";
    })
    .trim();
  const kind = /^(video call|\w+)/i.exec(text)?.[0] ?? "Meeting";
  const r = parseReminder(`remind me ${text.slice(kind.length)}`, now);
  if (!r || minutes < 5 || minutes > 720) return null;
  const about = r.what === "your reminder" ? "" : / (?:to|about|of|for) /i.test(` ${text.slice(kind.length).trim()} `) && !/^(?:with|for)\b/i.test(r.what) ? ` about ${r.what}` : ` ${r.what}`;
  const title = `${kind}${about}`;
  return { title: title.charAt(0).toUpperCase() + title.slice(1), at: r.at, minutes, guessed: r.guessed };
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
