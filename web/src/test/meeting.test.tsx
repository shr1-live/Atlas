import { changeMeeting, icsOf, meetingWords, parseMeeting } from "../lib/meeting";
import { talkCommand } from "../lib/talk";

const NOW = new Date(2026, 11, 24, 13, 0);
const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();

it.each([
  ["put a meeting with Raj tomorrow at 4 in my calendar", "Meeting with Raj", at(25, 16), 60],
  ["schedule a call with the bank on Monday at 10 am for 30 minutes", "Call with the bank", at(28, 10), 30],
  ["Add an appointment tomorrow at 9:30 am for an hour", "Appointment", at(25, 9, 30), 60],
  ["book a meeting about the budget tomorrow at 3 pm for half an hour", "Meeting about the budget", at(25, 15), 30],
  ["set up a team meeting to my calendar at 5 pm", "Team meeting", at(24, 17), 60],
  ["Schedule a 30 minute meeting with Raj tomorrow at 4", "Meeting with Raj", at(25, 16), 30],
  ["Schedule a one hour call with Raj on Friday at 11 am", "Call with Raj", at(25, 11), 60],
  ["Schedule a client meeting with Raj tomorrow at 4 pm", "Client meeting with Raj", at(25, 16), 60],
  ["Schedule a doctor's appointment tomorrow at 4", "Doctor's appointment", at(25, 16), 60],
  ["Book me a meeting with Raj tomorrow at 4", "Meeting with Raj", at(25, 16), 60],
  ["Organise a meeting with Raj tomorrow from 4 to 5", "Meeting with Raj", at(25, 16), 60],
  ["Add to my calendar a meeting with Raj tomorrow at 4", "Meeting with Raj", at(25, 16), 60],
  ["Tomorrow at 4 put a meeting with Raj in my calendar", "Meeting with Raj", at(25, 16), 60],
  ["Meeting with Raj tomorrow at 4", "Meeting with Raj", at(25, 16), 60],
  ["Set a meeting with Raj tomorrow from 2 pm to 3:30 pm", "Meeting with Raj", at(25, 14), 90],
  ["Make a dentist appointment for Friday at 9 am", "Dentist appointment", at(25, 9), 60],
  ["Put a lunch with Raj tomorrow at 1 pm in my calendar", "Lunch with Raj", at(25, 13), 60],
  ["schedule a call to Raj tomorrow at 4 for an hour and a half", "Call to Raj", at(25, 16), 90],
  ["schedule a meeting to discuss the budget tomorrow at 4 pm for 1.5 hours", "Meeting to discuss the budget", at(25, 16), 90],
  ["schedule a meeting for tomorrow at 4 with Raj for 1 hour 30 minutes", "Meeting with Raj", at(25, 16), 90],
  ["put a meeting with Raj tomorrow from 11 to 1 pm in the calendar please", "Meeting with Raj", at(25, 11), 120],
  ["add dentist tomorrow at 9 am to my calendar", "Dentist", at(25, 9), 60],
])("%s", (said, title, when, minutes) => {
  const words = meetingWords(said);
  expect(words).not.toBeNull();
  expect(parseMeeting(words!, NOW)).toMatchObject({ title, at: when, minutes });
  expect(talkCommand(said)?.do).toBe("meeting");
});
it.each(["how do I book a meeting room", "book a meeting room", "create a meeting notes app", "what is the meeting policy", "make a meeting summary", "my meetings tomorrow",
  "Plan event budget approval process", "Create event budget summary", "Create an appointment letter for Raj", "Create an event checklist from the handbook", "New interview questions", "New meeting attendance policy", "Fix call quality issues",
  "Book event tickets, does the company pay?", "Plan an event: what approvals do I need?", "Set up a meeting with HR, how do I do that?", "Create an event management app", "Create an appointment booking app", "Make an interview scorecard dashboard", "Add a meeting tile to the sales dashboard",
  "What is the call rate for tomorrow", "Create a policy summary for the meeting on Friday", "remind me tomorrow at 4 about the meeting with Raj", "remember that the meeting with Raj is tomorrow at 4", "write a mail to Raj about the meeting tomorrow"])("is no meeting: %s", (said) => expect(talkCommand(said)?.do).not.toBe("meeting"));
it("asks again without a time, and never sends the words as a question", () => {
  expect(talkCommand("put a meeting with my doctor in my calendar")).toEqual({ do: "meeting", text: "a meeting with my doctor in my calendar" });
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
it("changes a meeting before it is made", () => {
  const m = { title: "Meeting with Raj", at: at(25, 16), minutes: 30 };
  expect(changeMeeting(m, "make it 5 pm", NOW)).toMatchObject({ title: "Meeting with Raj", at: at(25, 17), minutes: 30 });
  expect(changeMeeting(m, "at 5", NOW)).toMatchObject({ at: at(25, 17) });
  expect(changeMeeting(m, "with Priya at 5 pm", NOW)).toMatchObject({ title: "Meeting with Priya", at: at(25, 17) });
  expect(changeMeeting(m, "with Priya", NOW)).toMatchObject({ title: "Meeting with Priya", at: at(25, 16) });
  expect(changeMeeting(m, "on Monday", NOW)).toMatchObject({ title: "Meeting with Raj", at: at(28, 16) });
  expect(changeMeeting(m, "bananas are nice", NOW)).toBeNull();
});
