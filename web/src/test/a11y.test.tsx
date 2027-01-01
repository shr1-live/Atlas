import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./utils";

type Stop = { role: string; name: string | RegExp };

const SHELL_STOPS = (links: string[]): Stop[] => [
  { role: "link", name: "Skip to content" },
  { role: "button", name: /^Notices/ },
  { role: "button", name: "Hide sidebar" },
  { role: "button", name: "New chat" },
  { role: "button", name: /Quick actions/ },
  ...links.map((n) => ({ role: "link", name: n })),
  { role: "button", name: /: settings$/ },
  { role: "button", name: "Sign out" },
];

interface PageCase {
  label: string;
  email: string;
  route: string;
  ready: RegExp | string; // text that proves the page loaded
  links: string[];
  first: Stop[]; // first controls inside the page, after the shell
}

const EMPLOYEE_LINKS = ["Documents", "Team tasks", "Quality", "Code"];
/** The admin pages are tabs of one place; the tabs come before the page. */
const TABS: Stop[] = ["Overview", "Setup", "Users", "Audit log", "AI quality", "Missing topics", "Security 2 alerts", "Apps"].map((name) => ({ role: "link", name }));
/** The strip with the newest alert stands above the page, after the tabs. */
const STRIP: Stop[] = [{ role: "link", name: "Show me" }, { role: "button", name: "Close this message" }];
const cases: PageCase[] = [
  {
    label: "Ask",
    email: "sam@example.com",
    route: "/ask",
    ready: "Ask your documents",
    links: EMPLOYEE_LINKS,
    first: [{ role: "textbox", name: /Ask about your documents/ }],
  },
  {
    label: "Documents",
    email: "admin@example.com",
    route: "/documents",
    ready: "Travel and expenses policy 2026",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [
      ...STRIP,
      { role: "link", name: "Add a document" },
      { role: "searchbox", name: /Search documents/ },
    ],
  },
  {
    label: "Tasks",
    email: "sam@example.com",
    route: "/tasks",
    ready: "Nothing to do",
    links: EMPLOYEE_LINKS,
    first: [{ role: "textbox", name: "Task" }], // the demo has no AI, so only the form is there
  },
  {
    label: "Compare",
    email: "sam@example.com",
    route: "/compare",
    ready: "Fill in an example",
    links: EMPLOYEE_LINKS,
    first: [
      { role: "button", name: "Offers or documents" },
      { role: "button", name: "People for a job" },
      { role: "textbox", name: /^What you need/ },
    ],
  },
  {
    label: "Team tasks",
    email: "priya@example.com",
    route: "/team",
    ready: "Who has what",
    links: EMPLOYEE_LINKS,
    first: [{ role: "textbox", name: "What is to do?" }, { role: "combobox", name: "Who does it?" }],
  },
  {
    label: "One team task",
    email: "priya@example.com",
    route: "/team/t-report",
    ready: "The numbers are in the shared folder.",
    links: EMPLOYEE_LINKS,
    first: [{ role: "link", name: "Back to Team tasks" }],
  },
  {
    label: "Quality",
    email: "priya@example.com",
    route: "/quality",
    ready: "Leave app",
    links: EMPLOYEE_LINKS,
    first: [{ role: "link", name: "Leave app" }],
  },
  {
    label: "A project in Quality",
    email: "priya@example.com",
    route: "/quality/project/p-leave",
    ready: "An employee can approve their own request",
    links: EMPLOYEE_LINKS,
    first: [{ role: "link", name: "Back to Quality" }, { role: "link", name: /example-org\/leave-app/ }, { role: "button", name: "Report a defect" }],
  },
  {
    label: "A review",
    email: "priya@example.com",
    route: "/quality/review/r-41",
    ready: "What to try",
    links: EMPLOYEE_LINKS,
    first: [{ role: "link", name: "Back to Leave app" }, { role: "link", name: /^Open the pull request/ }],
  },
  {
    label: "A defect",
    email: "priya@example.com",
    route: "/quality/defect/d-approve",
    ready: "What is wrong",
    links: EMPLOYEE_LINKS,
    first: [{ role: "link", name: "Back to Leave app" }, { role: "link", name: /^From #41/ }],
  },
  {
    label: "Users",
    email: "admin@example.com",
    route: "/admin/users",
    ready: "Sam Lee",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, ...STRIP,
      { role: "link", name: "Invite a person" },
      { role: "combobox", name: /^Role for/ },
    ],
  },
  {
    label: "Setup",
    email: "admin@example.com",
    route: "/admin/setup",
    ready: "Company named",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, ...STRIP,
      { role: "link", name: "Company named" },
    ],
  },
  {
    label: "Audit log",
    email: "admin@example.com",
    route: "/admin/audit",
    ready: /uploaded a document/,
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, ...STRIP, { role: "combobox", name: "Show" }],
  },
  {
    label: "AI quality",
    email: "admin@example.com",
    route: "/admin/stats",
    ready: "Refusals by reason",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, ...STRIP, { role: "combobox", name: "Period" }],
  },
  {
    label: "Missing topics",
    email: "admin@example.com",
    route: "/admin/gaps",
    ready: "Can I bring my dog to the office?",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, ...STRIP, { role: "button", name: "Check now: Can I bring my dog to the office?" }],
  },
  {
    label: "Security",
    email: "admin@example.com",
    route: "/admin/security",
    ready: "Act now",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, { role: "link", name: "log of changes" }],
  },
  {
    label: "Apps",
    email: "admin@example.com",
    route: "/apps",
    ready: "HR portal",
    links: [...EMPLOYEE_LINKS, "Manage 2 alerts"],
    first: [...TABS, ...STRIP, { role: "button", name: "Add app" }],
  },
];

describe.each(cases)("Accessibility: $label", (c) => {
  async function open() {
    const view = renderApp({ email: c.email, route: c.route });
    await screen.findByText(c.ready, undefined, { timeout: 8000 });
    return view;
  }

  it("has one h1, a main landmark, a named nav and a skip link that points to main", async () => {
    await open();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Skip to content" })).toHaveAttribute("href", "#main");
  });

  it("gives every button, link and form control an accessible name", async () => {
    await open();
    for (const role of ["button", "link", "textbox", "combobox", "checkbox", "radio"]) {
      for (const el of screen.queryAllByRole(role)) {
        expect(el, `${role} without a name: ${el.outerHTML.slice(0, 120)}`).toHaveAccessibleName();
      }
    }
    // Date, file and other inputs have no role in the test tree: they must have a label too.
    const bare = Array.from(document.querySelectorAll("input:not([type=hidden]), select, textarea")).filter((e) => {
      const el = e as HTMLInputElement;
      return !(el.labels && el.labels.length > 0) && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby");
    });
    expect(bare.map((e) => e.outerHTML.slice(0, 100))).toEqual([]);
  });

  it("tabs through the shell first (skip link, sidebar, new chat, nav, theme, sign out) and then the page", async () => {
    await open();
    const stops = [...SHELL_STOPS(c.links), ...c.first];
    for (const s of stops) {
      await userEvent.tab();
      const el = within(document.body).getAllByRole(s.role, { name: s.name })[0];
      expect(document.activeElement, `expected focus on ${s.role} ${String(s.name)}`).toBe(el);
    }
  });

  it("has no positive tabindex and no empty headings", async () => {
    const { container } = await open();
    expect(container.querySelectorAll("[tabindex]:not([tabindex='-1']):not([tabindex='0'])")).toHaveLength(0);
    for (const h of screen.getAllByRole("heading")) expect(h.textContent?.trim()).not.toBe("");
  });
});

describe("Accessibility: Sign in", () => {
  it("labels both forms and tabs through them in reading order", async () => {
    renderApp({ email: null });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    for (const role of ["button", "textbox"]) {
      for (const el of screen.queryAllByRole(role)) expect(el).toHaveAccessibleName();
    }
    const order: Element[] = [];
    for (let i = 0; i < 12; i++) {
      await userEvent.tab();
      if (document.activeElement === document.body) break;
      order.push(document.activeElement as Element);
    }
    expect(order.length).toBeGreaterThanOrEqual(4);
    const all = Array.from(document.querySelectorAll("a, button, input, select, textarea")).filter(
      (e) => !(e as HTMLInputElement).disabled,
    );
    // Focus follows the document order (no jumps) for the stops we visited.
    const idx = order.map((e) => all.indexOf(e));
    expect(idx.every((n) => n >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });
});

describe("Accessibility: dialogs and live regions", () => {
  it("announces the shown-once token and form errors in a live region or alert", async () => {
    renderApp({ email: "admin@example.com", route: "/admin/users" });
    await userEvent.click(await screen.findByRole("button", { name: "Create invite" }));
    expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  });
});
