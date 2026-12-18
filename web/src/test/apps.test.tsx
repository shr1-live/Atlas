import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { parseOrigins, slugFromName, validateApp } from "../pages/Apps";
import { filterActions, paletteActions } from "../components/Palette";
import { navFor } from "../App";
import { renderApp } from "./utils";

const admin = { email: "admin@example.com", route: "/apps" };
let written: string[] = [];

beforeEach(() => {
  written = [];
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: vi.fn(async (t: string) => void written.push(t)) },
    configurable: true,
  });
});
afterEach(() => vi.restoreAllMocks());

async function fillForm(name: string, sites: string) {
  await userEvent.type(screen.getByLabelText("Name"), name);
  await userEvent.type(screen.getByLabelText("Allowed websites"), sites);
}

describe("Apps helpers", () => {
  it("derives a slug from the name", () => {
    expect(slugFromName("HR Portal 2!")).toBe("hr-portal-2");
    expect(slugFromName("  ")).toBe("");
  });
  it("accepts https and localhost origins and rejects the rest", () => {
    expect(parseOrigins("https://a.example.com\nhttp://localhost:5173, https://a.example.com").origins).toEqual([
      "https://a.example.com",
      "http://localhost:5173",
    ]);
    expect(parseOrigins("").error).toMatch(/at least one/);
    expect(parseOrigins("http://a.example.com").error).toMatch(/https/);
    expect(parseOrigins("https://a.example.com/path").error).toMatch(/no path/);
    expect(parseOrigins("javascript:alert(1)").error).toMatch(/https/);
    expect(parseOrigins("not a url").error).toBeTruthy();
  });
  it("validates the whole form", () => {
    expect(Object.keys(validateApp({ name: "", slug: "", sites: "", daily: "0" })).sort()).toEqual(["daily", "name", "sites", "slug"]);
    expect(validateApp({ name: "A", slug: "hr-portal", sites: "https://x.example.com", daily: "200" })).toEqual({});
  });
});

describe("Apps page", () => {
  it("lists apps with status, counts, fingerprint and websites", async () => {
    renderApp(admin);
    const table = await screen.findByRole("table", { name: "Registered apps" });
    const hr = within(table).getByRole("row", { name: /HR portal/ });
    expect(hr).toHaveTextContent("hr-portal");
    expect(hr).toHaveTextContent("Active");
    expect(hr).toHaveTextContent("37 of 200");
    expect(hr).toHaveTextContent("a1b2c3d4e5f6");
    expect(hr).toHaveTextContent("https://hr.example.com");
    expect(within(table).getByRole("row", { name: /Ops wiki/ })).toHaveTextContent("Disabled");
  });

  it("is for admins only", async () => {
    renderApp({ email: "sam@example.com", route: "/apps" });
    expect(await screen.findByRole("alert")).toHaveTextContent("not allowed");
  });

  it("shows an empty state with an Add app button", async () => {
    renderApp({
      ...admin,
      api: (b) => ({ ...b, ai: { ...b.ai, listApps: async () => [] } }),
    });
    expect(await screen.findByRole("heading", { name: "No apps yet" })).toBeInTheDocument();
    expect(screen.getByText(/another dashboard or website/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add app" }));
    expect(screen.getByRole("form", { name: "Add an app" })).toBeInTheDocument();
  });

  it("shows plain inline errors tied to the fields", async () => {
    renderApp(admin);
    await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
    await userEvent.click(within(screen.getByRole("form", { name: "Add an app" })).getByRole("button", { name: "Add app" }));
    const name = screen.getByLabelText("Name");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(document.getElementById(name.getAttribute("aria-describedby")!)).toHaveTextContent("Enter a name");
    const sites = screen.getByLabelText("Allowed websites");
    expect(document.getElementById(sites.getAttribute("aria-describedby")!)).toHaveTextContent("at least one website");
    await userEvent.type(sites, "http://insecure.example.com");
    await userEvent.type(name, "X app");
    expect(document.getElementById(sites.getAttribute("aria-describedby")!)).toHaveTextContent("https://");
  });

  it("derives the id from the name and lets it be edited under Advanced", async () => {
    renderApp(admin);
    await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
    await userEvent.type(screen.getByLabelText("Name"), "Sales Desk");
    expect(screen.getByLabelText("App id")).toHaveValue("sales-desk");
    await userEvent.clear(screen.getByLabelText("App id"));
    await userEvent.type(screen.getByLabelText("App id"), "sales");
    await userEvent.type(screen.getByLabelText("Name"), " 2");
    expect(screen.getByLabelText("App id")).toHaveValue("sales");
    expect(screen.getByLabelText("Daily question limit")).toHaveValue("200");
  });

  it("creates an app, shows the key once with copy and download, and clears it on close", async () => {
    const urls: Blob[] = [];
    (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = (b) => (urls.push(b), "blob:x");
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    let seen: unknown = null;
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          createApp: (i, o) => {
            seen = i;
            return b.ai.createApp(i, o);
          },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
    await fillForm("Sales Desk", "https://sales.example.com");
    await userEvent.click(within(screen.getByRole("form", { name: "Add an app" })).getByRole("button", { name: "Add app" }));

    const panel = await screen.findByRole("region", { name: "Sales Desk is added" });
    expect(seen).toMatchObject({ name: "Sales Desk", id: "sales-desk", origins: ["https://sales.example.com"], daily_questions: 200 });
    expect(panel).toHaveFocus();
    const key = within(panel).getByLabelText("Private key") as HTMLTextAreaElement;
    expect(key).toHaveAttribute("readonly");
    expect(key.value).toContain("PRIVATE KEY");
    expect(panel).toHaveTextContent("Shown once. Atlas does not keep it. Put it in your app's server settings, never in the browser.");
    expect(panel).toHaveTextContent("Demo mode");
    expect(within(panel).getByRole("heading", { name: "Step 2: add the assistant to your app" })).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Step 3: test" })).toBeInTheDocument();
    expect(within(panel).getByTestId("app-snippet").textContent).toContain("<script");

    await userEvent.click(within(panel).getByRole("button", { name: "Copy private key" }));
    expect(written[0]).toBe(key.value);
    await userEvent.click(within(panel).getByRole("button", { name: "Copy snippet" }));
    expect(written[1]).toContain("<script");
    await userEvent.click(within(panel).getByRole("button", { name: "Copy ATLAS_APP_ID" }));
    expect(written[2]).toBe("ATLAS_APP_ID");
    await userEvent.click(within(panel).getByRole("button", { name: "Download key file" }));
    expect(urls).toHaveLength(1);

    // The new app is in the list.
    expect(await screen.findByRole("row", { name: /Sales Desk/ })).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "I have saved the key" }));
    expect(screen.queryByLabelText("Private key")).toBeNull();
    expect(document.body.textContent).not.toContain("DEMO ONLY");
    // Never written to browser storage.
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) expect(store.getItem(store.key(i)!)).not.toContain("PRIVATE KEY");
    }
  });

  it("shows API errors in plain words and keeps the form (duplicate id)", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          createApp: async () => {
            throw new ApiError({ status: 409, code: "app_exists", message: "An app with this id already exists." });
          },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
    await fillForm("HR portal", "https://hr.example.com");
    await userEvent.click(within(screen.getByRole("form", { name: "Add an app" })).getByRole("button", { name: "Add app" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
    expect(screen.getByLabelText("Name")).toHaveValue("HR portal");
    expect(screen.queryByLabelText("Private key")).toBeNull();
  });

  it("disables the submit button while sending", async () => {
    let release: () => void = () => {};
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          createApp: (i, o) => new Promise((res) => (release = () => res(b.ai.createApp(i, o)))),
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
    await fillForm("Slow app", "https://slow.example.com");
    await userEvent.click(within(screen.getByRole("form", { name: "Add an app" })).getByRole("button", { name: "Add app" }));
    expect(await screen.findByRole("button", { name: "Adding" })).toBeDisabled();
    release();
    await screen.findByRole("region", { name: "Slow app is added" });
  });

  it("disables and enables an app", async () => {
    renderApp(admin);
    await userEvent.click(await screen.findByRole("button", { name: "Disable HR portal" }));
    expect(await screen.findByText("HR portal is now disabled.")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Enable HR portal" }));
    expect(await screen.findByText("HR portal is now active.")).toBeInTheDocument();
  });

  it("rotates a key after a confirm and shows the new key once", async () => {
    renderApp(admin);
    const btn = await screen.findByRole("button", { name: "Rotate key for HR portal" });
    await userEvent.click(btn);
    const dlg = screen.getByRole("alertdialog", { name: "Rotate the key for HR portal?" });
    expect(dlg).toHaveTextContent("old key stops working");
    await userEvent.click(within(dlg).getByRole("button", { name: "Rotate key" }));
    const panel = await screen.findByRole("region", { name: "New key for HR portal" });
    expect(within(panel).getByLabelText("Private key")).toBeInTheDocument();
    expect(within(panel).queryByRole("heading", { name: /Step 2/ })).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "I have saved the key" }));
    expect(screen.queryByLabelText("Private key")).toBeNull();
  });

  it("asks before deleting: states documents go too, traps focus, closes with Esc", async () => {
    renderApp(admin);
    const btn = await screen.findByRole("button", { name: "Delete HR portal" });
    await userEvent.click(btn);
    const dlg = screen.getByRole("alertdialog", { name: "Delete HR portal?" });
    expect(dlg).toHaveTextContent("deletes the app and its 4 documents");
    expect(within(dlg).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.tab();
    expect(within(dlg).getByRole("button", { name: "Delete app" })).toHaveFocus();
    await userEvent.tab();
    expect(within(dlg).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(btn).toHaveFocus());
    expect(screen.getByRole("row", { name: /HR portal/ })).toBeInTheDocument();

    await userEvent.click(btn);
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete app" }));
    expect(await screen.findByText("HR portal was deleted.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("row", { name: /HR portal/ })).toBeNull());
  });

  it("is in the navigation and the Ctrl+K palette for admins only", () => {
    const me = { role: "admin" } as Parameters<typeof navFor>[0];
    const nav = navFor(me);
    expect(nav.find((n) => n.to === "/apps")).toMatchObject({ label: "Apps", group: "admin" });
    expect(navFor({ role: "employee" } as Parameters<typeof navFor>[0]).some((n) => n.to === "/apps")).toBe(false);
    const actions = paletteActions({ nav, text: "", theme: "light", navigate: () => {}, onTheme: () => {}, onNewChat: () => {} });
    expect(filterActions(actions, "apps").map((a) => a.label)).toContain("Go to Apps");
  });
});

