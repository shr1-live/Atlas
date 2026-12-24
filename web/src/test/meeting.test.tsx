import { icsOf, meetingWords, parseMeeting } from "../lib/meeting";
import { talkCommand } from "../lib/talk";

const NOW = new Date(2026, 11, 24, 13, 0);
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

it.each([
  ["put a meeting with Raj tomorrow at 4 in my calendar", "Meeting with Raj", at(25, 16), 60],
  ["schedule a call with the bank on Monday at 10 am for 30 minutes", "Call with the bank", at(28, 10), 30],
  ["Add an appointment tomorrow at 9:30 am for an hour", "Appointment", at(25, 9, 30), 60],
  ["book a meeting about the budget tomorrow at 3 pm for half an hour", "Meeting about the budget", at(25, 15), 30],
  ["set up a team meeting to my calendar at 5 pm", "Meeting", at(24, 17), 60],
])("%s", (said, title, when, minutes) => {
  const words = meetingWords(said);
  expect(words).not.toBeNull();
  expect(parseMeeting(words!, NOW)).toMatchObject({ title, at: when, minutes });
  expect(talkCommand(said)?.do).toBe("meeting");
});
it.each(["how do I book a meeting room", "book a meeting room", "create a meeting notes app", "what is the meeting policy", "make a meeting summary", "my meetings tomorrow"])("is no meeting: %s", (said) => expect(talkCommand(said)?.do).not.toBe("meeting"));
it("asks again without a time, and never sends the words as a question", () => {
  expect(talkCommand("put a meeting with my doctor in my calendar")).toEqual({ do: "meeting", text: "meeting with my doctor in my calendar" });
  expect(parseMeeting("meeting with my doctor in my calendar", NOW)).toBeNull();
});
it("writes a file that calendar programs can read, and no line can be smuggled in", () => {
  const f = icsOf({ title: "Call; Raj, budget\nATTENDEE:evil " + "ü".repeat(60), at: Date.UTC(2026, 11, 25, 10, 30), minutes: 45 }, Date.UTC(2026, 0, 1));
  expect(f).toContain("DTSTART:20261225T103000Z\r\nDTEND:20261225T111500Z");
  expect(f).toContain("SUMMARY:Call\\; Raj\\, budget ATTENDEE:evil");
  const lines = f.split("\r\n");
  expect(lines.some((l) => l.startsWith("ATTENDEE"))).toBe(false);
  expect(Math.max(...lines.map((l) => new TextEncoder().encode(l).length))).toBeLessThanOrEqual(75);
});
