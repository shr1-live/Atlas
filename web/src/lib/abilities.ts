import type { HealthItem } from "../api";

/** Everything Atlas can do, in the words of the person. One list: the screen and the search use it, so nothing is hidden in a guide. */
export interface Ability {
  name: string;
  line: string;
  /** What the button does: say it (Atlas does it), write it (the person finishes the sentence), go to a page, or open a part of the window. */
  say?: string;
  write?: string;
  go?: string;
  /** Opens the voice window. */
  talk?: boolean;
  tab?: "repair" | "memory" | "cost" | "health" | "accounts" | "log";
  /** Ids of the health list that must be ready. "fixer": Atlas Fixer is connected. */
  needs?: string[];
}
export interface AbilityGroup {
  title: string;
  items: Ability[];
}
const PC = ["fixer", "computer"];
export const ABILITIES: AbilityGroup[] = [
  {
    title: "Documents",
    items: [
      { name: "Ask your documents", line: "An answer with its sources, or a clear \u201cI do not know\u201d.", write: "What does the policy say about " },
      { name: "Add and check documents", line: "Upload, choose who may read, confirm that they are still right. Scans are read too, when that is switched on.", go: "/documents" },
      { name: "Ask about a picture", line: "Put a photo or a screenshot in the chat box and ask about it. The picture is not kept.", go: "/ask" },
      { name: "Compare offers or people", line: "Each text is checked against what you need, with the sentence that proves it. No score: you decide.", go: "/compare" },
      { name: "Missing topics",line: "What people asked and no document answers.", go: "/admin/gaps" },
    ],
  },
  {
    title: "Software",
    items: [
      { name: "Build an app", line: "Describe it. A team of agents plans, writes and tests it, then opens it for you.", write: "Build me a ", needs: ["fixer", "claude"] },
      { name: "Change an app", line: "Use the name of one of your apps: \u201cAdd a filter to the sales dashboard\u201d. You can undo it.", write: "Add a filter to the ", needs: ["fixer", "claude"] },
      { name: "Change code in a project", line: "Watch each change live, also in VS Code. You approve it before anything is pushed.", go: "/code", needs: ["fixer", "github"] },
      { name: "Review every merge", line: "Atlas reads each merged pull request, tells QA what to test, and follows a defect until QA closes it.", go: "/quality", needs: ["fixer", "github", "claude"] },
      { name: "Take a change back", line: "Before you approve: \u201cOne step back\u201d. After it: \u201cTake it back\u201d in the log, also when it was merged.", tab: "log", needs: ["fixer", "github"] },
      { name: "Self-repair", line: "Red checks, issues with the label \u201catlas\u201d, server errors and your review comments are worked on by themselves.", tab: "repair", needs: ["fixer", "github", "claude"] },
      { name: "Tasks at a fixed time", line: "\u201cEvery Monday at 9, look for old packages.\u201d You hear only what matters.", tab: "repair", needs: ["fixer", "github", "claude"] },
    ],
  },
  {
    title: "Your day",
    items: [
      { name: "What is on today", line: "Meetings and reminders in one answer.", say: "What is on today", needs: ["fixer", "calendar"] },
      { name: "Your to-do list", line: "Say it in your words: \u201cSend the report on Friday, and the invoice is done.\u201d Only you see the list.", go: "/tasks" },
      { name: "Team tasks", line: "Give a task to a colleague and see what is late.", go: "/team" },
      { name: "Plan a meeting", line: "Makes a meeting file that your calendar opens.", write: "Put a meeting with " },
      { name: "Reminders and notes", line: "They stay in this browser.", write: "Remind me in ten minutes to " },
      { name: "Write a mail", line: "It opens in your mail program. You send it.", write: "Write a mail to ", needs: ["fixer", "claude"] },
      { name: "Routines", line: "One sentence starts several things.", write: "When I say good morning, " },
    ],
  },
  {
    title: "This computer",
    items: [
      { name: "Open programs and files", line: "\u201cOpen Chrome\u201d, \u201cFind my budget file\u201d.", write: "Open ", needs: PC },
      { name: "Sound, screen lock, power", line: "Atlas asks before it closes or shuts down something.", say: "How is my computer", needs: PC },
      { name: "Explain my screen", line: "After your yes, one picture goes to Claude and is deleted.", say: "What is this error on my screen", needs: [...PC, "claude"] },
      { name: "Type for me", line: "Into Word, Teams, Excel and others, after your yes.", write: "Type ", needs: PC },
    ],
  },
  {
    title: "Your accounts and the internet",
    items: [
      { name: "Look something up", line: "On the internet, with the address of each page. While it writes code, Atlas reads the current docs too.", write: "Look up ", needs: ["fixer", "claude"] },
      { name: "Mails, Jira, Figma, deploys", line: "Atlas reads them and changes nothing.", tab: "accounts", needs: ["fixer", "accounts"] },
      { name: "Ask your database", line: "\u201cAsk my database how many orders came in this week.\u201d It can only read.", tab: "accounts", needs: ["fixer", "claude", "accounts"] },
      { name: "Backups", line: "A copy of the database every day, on your computer.", tab: "accounts", needs: ["fixer", "accounts"] },
    ],
  },
  {
    title: "Watching",
    items: [
      { name: "Your web sites", line: "Write the address, like my-shop.com. Atlas tells you when it is down and when it is back.", write: "Watch ", needs: ["fixer"] },
      { name: "Are my sites up", line: "Looks at all of them now.", say: "Are my sites up", needs: ["fixer"] },
      { name: "Security", line: "Refused sign-ins, alerts, and a button to block an address.", go: "/admin/security" },
      { name: "Health of Atlas", line: "What works, what is missing, and what Atlas repaired on itself.", tab: "health", needs: ["fixer"] },
    ],
  },
  {
    title: "How Atlas works for you",
    items: [
      { name: "Memory", line: "Your rules and what was decided in each project. You see and change every line.", tab: "memory", needs: ["fixer"] },
      { name: "Log", line: "Everything Atlas did on this computer, and who asked for it.", tab: "log", needs: ["fixer"] },
      { name: "Cost and limit", line: "Small tasks go to a small model. You set a limit for a day.", tab: "cost", needs: ["fixer"] },
      { name: "Voice", line: "Talk with Atlas. For a voice that sounds like a person, save an ElevenLabs key under Health.", say: "Good morning", talk: true },
      { name: "Teams, Slack and your phone", line: "\u201c@Atlas fix this\u201d, and simple orders when you are away.", needs: ["fixer", "chat"] },
    ],
  },
  {
    title: "People and settings",
    items: [
      { name: "Users", line: "Invite people, give them a role and departments.", go: "/admin/users" },
      { name: "Log of changes", line: "Who changed people, roles and departments.", go: "/admin/audit" },
      { name: "AI quality", line: "How many questions were answered or refused, how fast, and what people found helpful.", go: "/admin/stats" },
      { name: "Setup", line: "What the server still needs.", go: "/admin/setup" },
      { name: "Atlas in your other apps", line: "Give another app a key, so that people can ask Atlas there.", go: "/apps" },
    ],
  },
];

/** What is missing for this one, as names a person knows. */
export function missing(a: Ability, isLinked: boolean, health: HealthItem[] | null): { id: string; name: string; fix: string }[] {
  const out: { id: string; name: string; fix: string }[] = [];
  for (const id of a.needs ?? []) {
    if (id === "fixer") {
      if (!isLinked) return [{ id, name: "Atlas Fixer on this computer", fix: "connect" }]; // the rest is not known without it
      continue;
    }
    const h = health?.find((x) => x.id === id);
    if (h && h.ok !== true) out.push({ id, name: h.name, fix: h.fix });
  }
  return out;
}
export function search(words: string): AbilityGroup[] {
  const w = words.toLowerCase().split(/\s+/).filter(Boolean);
  return ABILITIES.map((g) => ({ ...g, items: g.items.filter((a) => w.every((x) => `${g.title} ${a.name} ${a.line} ${a.write ?? ""} ${a.say ?? ""}`.toLowerCase().includes(x))) })).filter((g) => g.items.length);
}
