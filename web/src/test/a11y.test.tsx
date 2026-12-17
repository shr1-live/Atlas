import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderApp } from "./utils";

type Stop = { role: string; name: string | RegExp };

const SHELL_STOPS = (links: string[]): Stop[] => [
  { role: "link", name: "Skip to content" },
  { role: "button", name: "Hide sidebar" },
  { role: "button", name: "New chat" },
  { role: "button", name: /Do anything/ },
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

const EMPLOYEE_LINKS = ["Documents", "Code", "My requests", "Team calendar"];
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
    label: "My requests",
    email: "sam@example.com",
    route: "/requests",
    ready: /Annual leave: .* left of 25/,
    links: EMPLOYEE_LINKS,
    first: [
      { role: "textbox", name: /Describe it in your own words/ },
      { role: "button", name: "Draft with AI" },
      { role: "combobox", name: "Type" },
    ],
  },
  {
    label: "Team calendar",
    email: "sam@example.com",
    route: "/calendar",
    ready: /Ana Costa/,
    links: EMPLOYEE_LINKS,
    first: [],
  },
  {
    label: "Approvals",
    email: "priya@example.com",
    route: "/approvals",
    ready: /Ana Costa/,
    links: [...EMPLOYEE_LINKS, "Approvals"],
    first: [
      { role: "button", name: /Waiting for you/ },
      { role: "button", name: /Decided/ },
      { role: "button", name: /Approve/ },
    ],
  },
  {
    label: "Documents",
    email: "admin@example.com",
    route: "/documents",
    ready: "Leave policy 2026",
    links: [...EMPLOYEE_LINKS, "Approvals", "Setup", "Users", "Audit log", "AI quality"],
    first: [
      { role: "textbox", name: /Title/ },
      { role: "combobox", name: "Department" },
    ],
  },
  {
    label: "Users",
    email: "admin@example.com",
    route: "/admin/users",
    ready: "Sam Lee",
    links: [...EMPLOYEE_LINKS, "Approvals", "Setup", "Users", "Audit log", "AI quality"],
    first: [
      { role: "textbox", name: "Email" },
      { role: "combobox", name: "Role" },
      { role: "checkbox", name: "Engineering" },
    ],
  },
  {
    label: "Setup",
    email: "admin@example.com",
    route: "/admin/setup",
    ready: "Company named",
    links: [...EMPLOYEE_LINKS, "Approvals", "Setup", "Users", "Audit log", "AI quality"],
    first: [
      { role: "combobox", name: "Year" },
      { role: "link", name: "Company named" },
    ],
  },
  {
    label: "Audit log",
    email: "admin@example.com",
    route: "/admin/audit",
    ready: /approved a leave request/,
    links: [...EMPLOYEE_LINKS, "Approvals", "Setup", "Users", "Audit log", "AI quality"],
    first: [{ role: "combobox", name: "Show" }],
  },
  {
    label: "AI quality",
    email: "admin@example.com",
    route: "/admin/stats",
    ready: "Refusals by reason",
    links: [...EMPLOYEE_LINKS, "Approvals", "Setup", "Users", "Audit log", "AI quality"],
    first: [{ role: "combobox", name: "Period" }],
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
