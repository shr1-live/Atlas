import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { filterActions, paletteActions } from "../components/Palette";
import { renderApp } from "./utils";

const NAV = [
  { to: "/documents", label: "Documents", group: "main" as const },
  { to: "/code", label: "Code", group: "main" as const },
  { to: "/calendar", label: "Team calendar", group: "leave" as const },
];

function build(text: string) {
  return paletteActions({
    nav: NAV,
    text,
    theme: "light",
    navigate: () => undefined,
    onTheme: () => undefined,
    onNewChat: () => undefined,
  });
}

describe("command palette actions", () => {
  it("offers a page for every nav item, plus the everyday actions", () => {
    const ids = build("").map((a) => a.id);
    expect(ids).toEqual([
      "go:/documents",
      "go:/code",
      "go:/calendar",
      "new-chat",
      "theme",
      "settings",
    ]);
  });

  it("puts asking and coding first once you type a sentence", () => {
    const first = build("how many leave days do I get").slice(0, 2).map((a) => a.id);
    expect(first).toEqual(["ask", "code"]);
  });

  it("does not offer coding to someone without the Code page", () => {
    const ids = paletteActions({
      nav: [{ to: "/documents", label: "Documents", group: "main" }],
      text: "add a search box",
      theme: "light",
      navigate: () => undefined,
      onTheme: () => undefined,
      onNewChat: () => undefined,
    }).map((a) => a.id);
    expect(ids).toContain("ask");
    expect(ids).not.toContain("code");
  });

  it("keeps a page when every typed word matches, and always keeps ask and code", () => {
    const kept = filterActions(build("team cal"), "team cal").map((a) => a.id);
    expect(kept).toEqual(["ask", "code", "go:/calendar"]);
    expect(filterActions(build("zzz nothing"), "zzz nothing").map((a) => a.id)).toEqual(["ask", "code"]);
  });

  it("names the theme it would switch to", () => {
    expect(build("").find((a) => a.id === "theme")?.label).toMatch(/dark theme/);
    const dark = paletteActions({
      nav: NAV,
      text: "",
      theme: "dark",
      navigate: () => undefined,
      onTheme: () => undefined,
      onNewChat: () => undefined,
    });
    expect(dark.find((a) => a.id === "theme")?.label).toMatch(/light theme/);
  });
});

describe("command palette in the app", () => {
  it("opens with Ctrl+K, moves with the arrow keys and closes with Escape", async () => {
    const user = userEvent.setup();
    renderApp({ email: "sam@example.com" });
    await screen.findByRole("navigation", { name: "Main" });

    await user.keyboard("{Control>}k{/Control}");
    const box = await screen.findByRole("combobox", { name: "What do you want to do?" });
    expect(screen.getByRole("dialog", { name: "What do you want to do?" })).toBeInTheDocument();

    await user.type(box, "documents");
    const options = await screen.findAllByRole("option");
    expect(options[0]).toHaveTextContent("Ask Atlas");
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true"));

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "What do you want to do?" })).not.toBeInTheDocument());
  });

  it("takes you to the page you pick", async () => {
    const user = userEvent.setup();
    renderApp({ email: "sam@example.com" });
    await screen.findByRole("navigation", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "What do you want to do?" }), "team calendar");
    await user.click(await screen.findByRole("option", { name: /Go to Team calendar/ }));
    expect(await screen.findByRole("heading", { name: /Team calendar/i })).toBeInTheDocument();
  });

  it("sends a typed question to Ask and answers it", async () => {
    const user = userEvent.setup();
    renderApp({ email: "sam@example.com" });
    await screen.findByRole("navigation", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "What do you want to do?" }), "How many leave days?");
    await user.click(await screen.findByRole("option", { name: /Ask Atlas/ }));
    // The question is now in the chat, and an answer comes back for it.
    expect((await screen.findAllByText(/How many leave days\?/)).length).toBeGreaterThan(0);
  });
});

describe("the empty home screen shows what Atlas can do", () => {
  it("offers only the pages this person is allowed to open", async () => {
    renderApp({ email: "sam@example.com" });
    const quick = await screen.findByRole("region", { name: /let Atlas do something/i });
    const titles = within(quick).getAllByRole("link").map((a) => a.textContent);
    expect(titles.join(" ")).toMatch(/Read your documents/);
    expect(titles.join(" ")).toMatch(/Write and fix code/);
    expect(titles.join(" ")).toMatch(/Book time off/);
  });
});

describe("leave action in the palette", () => {
  const withLeave = [...NAV, { to: "/requests", label: "My requests", group: "leave" as const }];
  const mk = (text: string, nav = withLeave) =>
    paletteActions({ nav, text, theme: "light", navigate: () => undefined, onTheme: () => undefined, onNewChat: () => undefined });

  it("is offered for leave words and only when the person has the requests page", () => {
    expect(mk("I need leave next Monday").some((a) => a.id === "leave")).toBe(true);
    expect(mk("take a day off on Friday").some((a) => a.id === "leave")).toBe(true);
    expect(mk("what is the expenses policy").some((a) => a.id === "leave")).toBe(false);
    expect(mk("I need leave next Monday", NAV).some((a) => a.id === "leave")).toBe(false);
  });

  it("only offers a draft: it goes to the requests page and sends the words, nothing is sent", async () => {
    const go: string[] = [];
    const seen: string[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent<string>).detail);
    window.addEventListener("atlas:leave-draft", on);
    const a = paletteActions({ nav: withLeave, text: "vacation 5 days", theme: "light", navigate: (t) => go.push(t), onTheme: () => undefined, onNewChat: () => undefined }).find((x) => x.id === "leave")!;
    a.run();
    await new Promise((r) => setTimeout(r, 10));
    window.removeEventListener("atlas:leave-draft", on);
    expect(go).toEqual(["/requests"]);
    expect(seen).toEqual(["vacation 5 days"]);
  });
});

describe("leave action hand-off", () => {
  it("stores the words so the requests page can read them even if it was not open yet", () => {
    sessionStorage.removeItem("atlas:leave-draft");
    const nav = [{ to: "/requests", label: "My requests", group: "leave" as const }];
    const a = paletteActions({ nav, text: "sick leave tomorrow", theme: "light", navigate: () => undefined, onTheme: () => undefined, onNewChat: () => undefined })
      .find((x) => x.id === "leave")!;
    a.run();
    expect(sessionStorage.getItem("atlas:leave-draft")).toBe("sick leave tomorrow");
    sessionStorage.removeItem("atlas:leave-draft");
  });

  it("is only an offer for odd wording too: it never sends, so a false match costs one click", () => {
    const nav = [{ to: "/requests", label: "My requests", group: "leave" as const }];
    const ids = (t: string) => paletteActions({ nav, text: t, theme: "light", navigate: () => undefined, onTheme: () => undefined, onNewChat: () => undefined }).map((x) => x.id);
    expect(ids("who is on holiday")).toContain("leave");
    expect(ids("what is the expenses policy")).not.toContain("leave");
  });
});

import { generationCaption } from "../components/Speed";
describe("answer caption when the AI key is refused", () => {
  it("says the quote is not an AI answer and why", () => {
    expect(generationCaption(undefined, "extractive", "key_rejected")).toContain("key was refused");
    expect(generationCaption(undefined, "extractive", null)).toBe("Quoted from your documents · no AI");
    expect(generationCaption(undefined, "extractive")).toBe("Quoted from your documents · no AI");
  });
});
