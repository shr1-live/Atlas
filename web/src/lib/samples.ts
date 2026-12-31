import { ApiError, type Api, type DocumentRecord } from "../api";

/** Documents of an invented company, one for each thing Atlas can do with a document. No real people, customers or prices. */
export interface Sample {
  title: string;
  /** Wanted department; the first one of the person is used when it does not exist. */
  dept: string;
  org: boolean;
  text: string;
}
const TEXTS: Sample[] = [
  {
    title: "Leave policy 2027",
    dept: "hr",
    org: true,
    text: `# Leave policy 2027

This policy is for all employees of Example Ltd.

## Days
Every full-time employee gets 24 days of annual leave in a calendar year. Two days are added for each full month of work in the first year.
Every employee gets 12 days of casual leave and 10 days of sick leave in a calendar year.

## How to ask for leave
Ask your manager at least 7 days before a leave of up to 3 days, and at least 21 days before a longer leave.
Casual leave can be asked for on the same day. No more than 3 days of casual leave can be taken together.
A doctor's note is needed for sick leave of more than 2 days in a row.

## Carry over
Up to 5 days of annual leave can be moved to the next year. They must be used by 31 March. Casual leave and sick leave cannot be moved.

## Parents
Maternity leave is 26 weeks. Paternity leave is 15 working days, to be taken within 6 months after the birth.`,
  },
  {
    title: "Travel and expenses policy",
    dept: "finance",
    org: true,
    text: `# Travel and expenses policy

## Before the trip
Your manager must approve every trip before it is booked. Book flights at least 14 days before you travel. Economy class is used for flights of less than 6 hours.

## Limits
The company pays for a hotel up to 4,500 rupees a night in Mumbai, Delhi and Bengaluru, and up to 3,000 rupees a night in other cities.
Meals are paid up to 1,200 rupees a day. Taxis are paid with a receipt. Use of your own car is paid with 12 rupees for each kilometre.

## Getting the money back
Hand in all receipts within 30 days after the trip. An expense of more than 500 rupees needs a receipt. Expenses of more than 25,000 rupees need the approval of the Finance team.
Approved expenses are paid with the next salary.

## Not paid
Fines, alcohol, films in the hotel and travel of family members are not paid.`,
  },
  {
    title: "Holiday calendar 2027",
    dept: "hr",
    org: true,
    text: `# Holiday calendar 2027

The offices of Example Ltd are closed on these days.

| Date | Day | Holiday |
|---|---|---|
| 1 January 2027 | Friday | New Year's Day |
| 26 January 2027 | Tuesday | Republic Day |
| 1 May 2027 | Saturday | Labour Day |
| 2 October 2027 | Saturday | Gandhi Jayanti |
| 25 December 2027 | Saturday | Christmas Day |

Every employee can also choose 3 days from the list of optional holidays. Tell the HR team your 3 days before 31 January 2027.
Someone who works on a holiday gets another day off within 60 days.`,
  },
  {
    title: "Laptop and equipment policy",
    dept: "engineering",
    org: true,
    text: `# Laptop and equipment policy

## What you get
Every new employee gets a laptop, a headset and a bag on the first day. Engineers can also ask for a second screen.
A laptop is replaced after 4 years, or sooner when a repair costs more than half of a new one.

## Care
Lock the screen when you leave the desk. Do not install programs that are not on the approved list. The IT team keeps that list.
Do not lend the laptop to anybody, also not to family.

## Lost or stolen
Tell the IT help desk within 2 hours when a laptop is lost or stolen, also at night. Then make a report at the police within 24 hours and send a copy to the IT team.

## When you leave the company
Give back all equipment on your last working day. The cost of missing equipment is taken from the last salary.`,
  },
  {
    title: "Remote work guidelines",
    dept: "hr",
    org: true,
    text: `# Remote work guidelines

Employees can work from home for up to 3 days a week. Tuesday and Thursday are office days for all teams.
New employees work in the office for the first 60 days.

Be reachable between 10:00 and 16:00. Put your working place in your calendar before 09:30.
Work from another country is possible for up to 15 days a year. Ask the HR team at least 30 days before.

The company pays 1,000 rupees a month for the internet at home. A chair and a desk are paid once, up to 8,000 rupees.`,
  },
  {
    title: "New employee checklist",
    dept: "hr",
    org: true,
    text: `# New employee checklist

## Before the first day
1. HR sends the contract and the list of papers.
2. IT prepares the laptop and the accounts.
3. The manager chooses a buddy.

## First day
1. Collect the laptop and the entry card at the reception.
2. Set a new password and switch on the second sign-in step.
3. Meet your buddy and your team.

## First week
1. Finish the security training. It takes 45 minutes.
2. Read the code of conduct and sign it.
3. Agree on goals for the first 90 days with your manager.

## After 30, 60 and 90 days
Talk with your manager about what goes well and what does not. The probation time ends after 90 days.`,
  },
  {
    title: "Security incident guide",
    dept: "engineering",
    org: true,
    text: `# Security incident guide

An incident is, for example, a strange mail that somebody opened, an unknown sign-in, or customer data sent to the wrong person.

## What to do
1. Do not delete anything and do not switch off the computer.
2. Call the IT help desk on extension 4400. It answers day and night.
3. Write down what happened and at what time.

## Levels
| Level | Example | Answer within |
|---|---|---|
| High | Customer data was seen by others | 1 hour |
| Medium | A password was entered on a false page | 4 hours |
| Low | A strange mail that nobody opened | 2 working days |

The security team tells the management about every high incident on the same day. Nobody is punished for reporting an incident.`,
  },
  {
    title: "Service price list 2027",
    dept: "finance",
    org: true,
    text: `# Service price list 2027

All prices are in rupees, without tax.

| Service | Unit | Price |
|---|---|---|
| Consulting | Hour | 3,500 |
| Software development | Day | 22,000 |
| Testing | Day | 15,000 |
| Support, standard | Month | 40,000 |
| Support, day and night | Month | 95,000 |

An order of more than 5,00,000 rupees gets a discount of 5 percent. An order of more than 10,00,000 rupees gets 10 percent.
Work at the weekend costs 50 percent more. Invoices are paid within 30 days.`,
  },
  {
    title: "Salary bands 2027",
    dept: "hr",
    org: false,
    text: `# Salary bands 2027

Only for the HR team. The bands are for one year, in rupees.

| Level | From | To |
|---|---|---|
| Junior | 4,50,000 | 7,00,000 |
| Middle | 7,00,000 | 12,00,000 |
| Senior | 12,00,000 | 20,00,000 |
| Lead | 18,00,000 | 28,00,000 |

Salaries are reviewed once a year, in April. A raise outside April needs the approval of the head of HR.`,
  },
];
/** Nobody may take them for real rules: the title says it in every answer and list, the first line says it in the text. */
export const SAMPLES: Sample[] = TEXTS.map((s) => ({
  ...s,
  title: `Sample: ${s.title}`,
  text: s.text.replace(/^# (.*)\n/, "# Sample: $1\n\nThis is an invented example of the company Example Ltd. It is not a real rule.\n"),
}));
const has =(docs: DocumentRecord[], title: string) => docs.some((d) => d.title.trim().toLowerCase() === title.toLowerCase());
/** A private document never goes to another department than its own: without that department it is not offered. */
export const missingSamples = (docs: DocumentRecord[], departments: { slug: string }[]) =>
  SAMPLES.filter((s) => !has(docs, s.title) && (s.org || departments.some((d) => d.slug === s.dept)));

/** Through the normal upload, one after the other: same checks and same rights as any document. */
export async function addSamples(api: Api, docs: DocumentRecord[], departments: { slug: string }[], step: (n: number, of: number) => void) {
  const todo = missingSamples(docs, departments);
  const done = { added: 0, flagged: 0, already: 0 };
  for (const [i, s] of todo.entries()) {
    step(i + 1, todo.length);
    const department = (departments.find((d) => d.slug === s.dept) ?? departments[0]).slug;
    const file = new File([s.text], `${s.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`, { type: "text/markdown" });
    try {
      const r = await api.ai.uploadDocument({ file, department, title: s.title, visibility: s.org ? "org" : "department" });
      done[r.status === "flagged" ? "flagged" : "added"]++;
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "duplicate_document")) throw e;
      done.already++; // the same text is there under another title: the others still go in
    }
  }
  return done;
}
