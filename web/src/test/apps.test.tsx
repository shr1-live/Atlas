import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { atlasUrlFromSnippet, connectionLine, parseOrigins, slugFromName, validateApp } from "../pages/Apps";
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

async function fillForm(name: string, site: string) {
  await userEvent.type(screen.getByLabelText("Name"), name);
  await userEvent.type(screen.getByLabelText("Website"), site);
}
const addDialog = () => screen.getByRole("dialog", { name: "Add an app" });
const submitAdd = () => userEvent.click(within(addDialog()).getByRole("button", { name: "Add app" }));
const card = (n: string | RegExp) => screen.findByRole("listitem", { name: n });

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

describe("Apps new helpers", () => {
  it("reads the Atlas url from the snippet and refuses anything but http(s)", () => {
    const real = '<script type="module" src="https://atlas-ai.example.com/widget/atlas-assist.js"></script>\n<atlas-assist api-url="https://atlas-ai.example.com" token-url="/atlas/token"></atlas-assist>';
    expect(atlasUrlFromSnippet(real)).toBe("https://atlas-ai.example.com");
    expect(atlasUrlFromSnippet('<script src="https://x.example.com/w.js"></script>')).toBe("https://x.example.com");
    expect(atlasUrlFromSnippet('<atlas-assist api-url="javascript:alert(1)"></atlas-assist>')).toBeNull();
    expect(atlasUrlFromSnippet("<p>nothing</p>")).toBeNull();
    expect(atlasUrlFromSnippet(undefined)).toBeNull();
  });
  it("words the connection line from the counts", () => {
    expect(connectionLine({ documents: 12, questions_today: 37 })).toEqual({ connected: true, text: "Connected: 12 documents, 37 questions today" });
    expect(connectionLine({ documents: 1, questions_today: 1 }).text).toBe("Connected: 1 document, 1 question today");
    expect(connectionLine({ documents: 3, questions_today: 0 }).connected).toBe(true);
    expect(connectionLine({ documents: 0, questions_today: 0 })).toEqual({ connected: false, text: "Not connected yet: no documents or questions so far" });
  });
});

describe("Apps page", () => {
  it("lists one card per app with id, status, connection line and site chips", async () => {
    renderApp(admin);
    const list = await screen.findByRole("list", { name: "Registered apps" });
    const hr = within(list).getByRole("listitem", { name: "HR portal" });
    expect(hr).toHaveTextContent("hr-portal");
    expect(hr).toHaveTextContent("Active");
    expect(hr).toHaveTextContent("Connected: 4 documents, 37 questions today");
    expect(within(hr).getByRole("list", { name: "Allowed websites for HR portal" })).toHaveTextContent("https://hr.example.com");
    const ops = within(list).getByRole("listitem", { name: "Ops wiki" });
    expect(ops).toHaveTextContent("Disabled");
    expect(within(ops).getByRole("list", { name: /Allowed websites/ }).children).toHaveLength(2);
  });

  it("shows a waiting line when there are no documents or questions", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        ai: { ...b.ai, listApps: async () => (await b.ai.listApps()).map((a) => ({ ...a, documents: 0, questions_today: 0 })) },
      }),
    });
    expect(await card("HR portal")).toHaveTextContent("Not connected yet: no documents or questions so far");
  });

  it("shows one action and a More menu, never a row of buttons", async () => {
    renderApp(admin);
    const hr = await card("HR portal");
    expect(within(hr).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual([
      "Copy app id hr-portal",
      "Disable HR portal",
      "More actions for HR portal",
    ]);
    expect(within(hr).queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(within(hr).queryByRole("button", { name: /Rotate/ })).toBeNull();
  });

  it("copies the app id from the card", async () => {
    renderApp(admin);
    await userEvent.click(within(await card("HR portal")).getByRole("button", { name: "Copy app id hr-portal" }));
    expect(written).toEqual(["hr-portal"]);
  });

  it("AI-written answers are off until an admin turns them on, and the card says where the text goes", async () => {
    renderApp(admin);
    const name = "AI-written answers for HR portal";
    const box = within(await card("HR portal")).getByRole("checkbox", { name });
    expect(box).not.toBeChecked();
    expect(within(await card("HR portal")).getByText(/stays inside Atlas/)).toBeInTheDocument();
    await userEvent.click(box);
    await waitFor(async () => expect(within(await card("HR portal")).getByRole("checkbox", { name })).toBeChecked());
    expect(within(await card("HR portal")).getByText(/sent to the AI model/)).toBeInTheDocument();
  });

  it("is for admins only", async () => {
    renderApp({ email: "sam@example.com", route: "/apps" });
    expect(await screen.findByRole("alert")).toHaveTextContent("not allowed");
  });

  it("shows an empty state with one sentence and one Add app button", async () => {
    renderApp({
      ...admin,
      api: (b) => ({ ...b, ai: { ...b.ai, listApps: async () => [] } }),
    });
    expect(await screen.findByRole("heading", { name: "No apps yet" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Add app" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Add app" }));
    expect(addDialog()).toBeInTheDocument();
  });

  describe("More menu", () => {
    it("opens with the arrow key, moves with arrows, closes with Esc and returns focus", async () => {
      renderApp(admin);
      const more = within(await card("HR portal")).getByRole("button", { name: "More actions for HR portal" });
      expect(more).toHaveAttribute("aria-haspopup", "menu");
      expect(more).toHaveAttribute("aria-expanded", "false");
      more.focus();
      await userEvent.keyboard("{ArrowDown}");
      expect(more).toHaveAttribute("aria-expanded", "true");
      const items = screen.getAllByRole("menuitem");
      expect(items.map((i) => i.textContent)).toEqual(["Rotate key", "Delete app..."]);
      expect(items[0]).toHaveFocus();
      await userEvent.keyboard("{ArrowDown}");
      expect(items[1]).toHaveFocus();
      await userEvent.keyboard("{ArrowDown}");
      expect(items[0]).toHaveFocus();
      await userEvent.keyboard("{ArrowUp}");
      expect(items[1]).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("menu")).toBeNull();
      expect(more).toHaveFocus();
      expect(more).toHaveAttribute("aria-expanded", "false");
    });

    it("closes when a click lands outside", async () => {
      renderApp(admin);
      await userEvent.click(within(await card("HR portal")).getByRole("button", { name: "More actions for HR portal" }));
      expect(screen.getByRole("menu")).toBeInTheDocument();
      await userEvent.click(document.body);
      expect(screen.queryByRole("menu")).toBeNull();
    });
  });

  describe("Add dialog", () => {
    it("opens with the name focused and only Name and Website visible; Advanced is collapsed", async () => {
      renderApp(admin);
      await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
      expect(screen.getByLabelText("Name")).toHaveFocus();
      expect(screen.getByLabelText("Website")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Add another website" })).toBeInTheDocument();
      const adv = within(addDialog()).getByText("Advanced").closest("details") as HTMLDetailsElement;
      expect(adv.open).toBe(false);
      await userEvent.click(within(addDialog()).getByText("Advanced"));
      expect(adv.open).toBe(true);
      expect(screen.getByLabelText("Daily question limit")).toHaveValue("200");
    });

    it("traps Tab, closes with Esc and gives focus back to Add app", async () => {
      renderApp(admin);
      const open = await screen.findByRole("button", { name: "Add app" });
      await userEvent.click(open);
      const dlg = addDialog();
      within(dlg).getByRole("button", { name: "Add app" }).focus();
      await userEvent.tab();
      expect(dlg.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(screen.getByLabelText("Name"));
      await userEvent.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(open).toHaveFocus());
    });

    it("adds and removes extra websites", async () => {
      renderApp(admin);
      await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
      await userEvent.click(screen.getByRole("button", { name: "Add another website" }));
      expect(screen.getByLabelText("Website 2")).toHaveFocus();
      await userEvent.click(screen.getByRole("button", { name: "Remove website 2" }));
      expect(screen.queryByLabelText("Website 2")).toBeNull();
      expect(screen.getByLabelText("Website")).toHaveFocus();
    });

    it("shows plain inline errors tied to the fields", async () => {
      renderApp(admin);
      await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
      await submitAdd();
      const name = screen.getByLabelText("Name");
      expect(name).toHaveAttribute("aria-invalid", "true");
      expect(document.getElementById(name.getAttribute("aria-describedby")!)).toHaveTextContent("Enter a name");
      const site = screen.getByLabelText("Website");
      expect(document.getElementById(site.getAttribute("aria-describedby")!)).toHaveTextContent("at least one website");
      await userEvent.type(site, "http://insecure.example.com");
      await userEvent.type(name, "X app");
      expect(document.getElementById(site.getAttribute("aria-describedby")!)).toHaveTextContent("https://");
    });

    it("derives the id from the name under Advanced and keeps an edited id", async () => {
      renderApp(admin);
      await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
      await userEvent.type(screen.getByLabelText("Name"), "Sales Desk");
      expect(screen.getByLabelText("App id", { selector: "input" })).toHaveValue("sales-desk");
      await userEvent.clear(screen.getByLabelText("App id"));
      await userEvent.type(screen.getByLabelText("App id"), "sales");
      await userEvent.type(screen.getByLabelText("Name"), " 2");
      expect(screen.getByLabelText("App id")).toHaveValue("sales");
    });

    it("opens Advanced and focuses the field when the id is wrong", async () => {
      renderApp(admin);
      await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
      await fillForm("Sales Desk", "https://sales.example.com");
      await userEvent.clear(screen.getByLabelText("App id"));
      await userEvent.type(screen.getByLabelText("App id"), "x");
      await submitAdd();
      await waitFor(() => expect(screen.getByLabelText("App id")).toHaveFocus());
      expect(document.getElementById(screen.getByLabelText("App id").getAttribute("aria-describedby")!)).toHaveTextContent("3 to 40");
    });

    it("submits with Enter and shows a disabled spinner button while sending", async () => {
      let release: () => void = () => {};
      renderApp({
        ...admin,
        api: (b) => ({
          ...b,
          ai: { ...b.ai, createApp: (i, o) => new Promise((res) => (release = () => res(b.ai.createApp(i, o)))) },
        }),
      });
      await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
      await fillForm("Slow app", "https://slow.example.com");
      await userEvent.keyboard("{Enter}");
      expect(await screen.findByRole("button", { name: "Adding" })).toBeDisabled();
      release();
      await screen.findByRole("region", { name: "Slow app is added" });
      expect(screen.queryByRole("dialog")).toBeNull();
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
      await submitAdd();
      expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
      expect(screen.getByLabelText("Name")).toHaveValue("HR portal");
      expect(within(addDialog()).getByRole("button", { name: "Add app" })).toBeEnabled();
      expect(screen.queryByText("Private key")).toBeNull();
    });
  });

  it("creates an app and shows three copy rows, a masked key, a collapsed snippet and a .NET hint", async () => {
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
    await userEvent.click(screen.getByRole("button", { name: "Add another website" }));
    await userEvent.type(screen.getByLabelText("Website 2"), "http://localhost:5173");
    await submitAdd();

    const panel = await screen.findByRole("region", { name: "Sales Desk is added" });
    expect(seen).toMatchObject({ name: "Sales Desk", id: "sales-desk", origins: ["https://sales.example.com", "http://localhost:5173"], daily_questions: 200 });
    expect(panel).toHaveFocus();
    const details = within(panel).getByRole("group", { name: "Connection details" });
    expect(details).toHaveTextContent("App ID");
    expect(details).toHaveTextContent("sales-desk");
    expect(details).toHaveTextContent("Atlas URL");
    expect(details).toHaveTextContent("https://atlas.example.com");
    expect(details).toHaveTextContent("Private key");

    // Masked by default: the key text is not in the page.
    expect(within(panel).queryByLabelText("Private key")).toBeNull();
    expect(panel.textContent).not.toContain("PRIVATE KEY");
    const show = within(panel).getByRole("button", { name: "Show private key" });
    expect(show).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(show);
    const key = within(panel).getByLabelText("Private key") as HTMLTextAreaElement;
    expect(key).toHaveAttribute("readonly");
    expect(key.value).toContain("PRIVATE KEY");
    await userEvent.click(within(panel).getByRole("button", { name: "Hide private key" }));
    expect(within(panel).queryByLabelText("Private key")).toBeNull();

    expect(panel).toHaveTextContent("Shown once. Atlas does not keep it. Put it in your app's server settings, never in the browser.");
    expect(panel).toHaveTextContent("Use the names your app expects, for example Assist__TenantId, Assist__BaseUrl and Assist__PrivateKeyPem for a .NET app (Talent Pool).");
    expect(panel).toHaveTextContent("Demo mode");

    // The snippet is collapsed until asked for.
    const snip = within(panel).getByText("Add the chat button to your website").closest("details") as HTMLDetailsElement;
    expect(snip.open).toBe(false);
    await userEvent.click(within(panel).getByText("Add the chat button to your website"));
    expect(snip.open).toBe(true);
    expect(within(panel).getByTestId("app-snippet").textContent).toContain("<atlas-assist");

    await userEvent.click(within(panel).getByRole("button", { name: "Copy App ID" }));
    expect(written[0]).toBe("sales-desk");
    await userEvent.click(within(panel).getByRole("button", { name: "Copy Atlas URL" }));
    expect(written[1]).toBe("https://atlas.example.com");
    await userEvent.click(within(panel).getByRole("button", { name: "Copy private key" }));
    expect(written[2]).toContain("PRIVATE KEY");
    await userEvent.click(within(panel).getByRole("button", { name: "Copy snippet" }));
    expect(written[3]).toContain("<atlas-assist");
    await userEvent.click(within(panel).getByRole("button", { name: "Download key file" }));
    expect(urls).toHaveLength(1);

    // The new app is in the list, still waiting for its first question.
    expect(await card("Sales Desk")).toHaveTextContent("Not connected yet");

    await userEvent.click(within(panel).getByRole("button", { name: "I have saved the key" }));
    expect(screen.queryByRole("region", { name: "Sales Desk is added" })).toBeNull();
    expect(document.body.textContent).not.toContain("DEMO ONLY");
    // Never written to browser storage or the address.
    for (const store of [localStorage, sessionStorage]) {
      for (let i = 0; i < store.length; i++) expect(store.getItem(store.key(i)!)).not.toContain("PRIVATE KEY");
    }
    expect(window.location.href).not.toContain("PRIVATE");
  });

  it("copes when the snippet has no address", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          createApp: async (i, o) => {
            const r = await b.ai.createApp(i, o);
            return { ...r, snippet: { widget_html: "<p>no address here</p>", env_names: [] } };
          },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Add app" }));
    await fillForm("Bare app", "https://bare.example.com");
    await submitAdd();
    const panel = await screen.findByRole("region", { name: "Bare app is added" });
    expect(panel).toHaveTextContent("Not shown here");
    expect(within(panel).queryByRole("button", { name: "Copy Atlas URL" })).toBeNull();
  });

  it("disables and enables an app", async () => {
    renderApp(admin);
    await userEvent.click(await screen.findByRole("button", { name: "Disable HR portal" }));
    expect(await screen.findByText("HR portal is now disabled.")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Enable HR portal" }));
    expect(await screen.findByText("HR portal is now active.")).toBeInTheDocument();
  });

  it("rotates a key from the More menu after a confirm and shows the new key once, masked", async () => {
    renderApp(admin);
    const more = within(await card("HR portal")).getByRole("button", { name: "More actions for HR portal" });
    await userEvent.click(more);
    await userEvent.click(screen.getByRole("menuitem", { name: "Rotate key" }));
    const dlg = screen.getByRole("alertdialog", { name: "Rotate the key for HR portal?" });
    expect(dlg).toHaveTextContent("old key stops working");
    expect(within(dlg).getByRole("button", { name: "Rotate key" })).not.toHaveClass("btn-danger");
    await userEvent.click(within(dlg).getByRole("button", { name: "Rotate key" }));
    const panel = await screen.findByRole("region", { name: "New key for HR portal" });
    expect(within(panel).queryByLabelText("Private key")).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "Show private key" }));
    expect(within(panel).getByLabelText("Private key")).toBeInTheDocument();
    expect(within(panel).queryByText("Add the chat button to your website")).toBeNull();
    await userEvent.click(within(panel).getByRole("button", { name: "I have saved the key" }));
    expect(screen.queryByLabelText("Private key")).toBeNull();
    expect(document.body.textContent).not.toContain("PRIVATE KEY");
  });

  it("asks before deleting from the More menu: states documents go too, danger only inside the dialog, Esc returns focus", async () => {
    renderApp(admin);
    const more = within(await card("HR portal")).getByRole("button", { name: "More actions for HR portal" });
    await userEvent.click(more);
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete app..." }));
    const dlg = screen.getByRole("alertdialog", { name: "Delete HR portal?" });
    expect(dlg).toHaveTextContent("deletes the app and its 4 documents");
    expect(within(dlg).getByRole("button", { name: "Delete app" })).toHaveClass("btn-danger");
    expect(within(dlg).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.tab();
    expect(within(dlg).getByRole("button", { name: "Delete app" })).toHaveFocus();
    await userEvent.tab();
    expect(within(dlg).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() => expect(more).toHaveFocus());
    expect(await card("HR portal")).toBeInTheDocument();

    await userEvent.click(more);
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete app..." }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete app" }));
    expect(await screen.findByText("HR portal was deleted.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "HR portal" })).toBeNull());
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

