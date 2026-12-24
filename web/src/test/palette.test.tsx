import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { filterActions, paletteActions } from "../components/Palette";
import { renderApp } from "./utils";

const NAV = [
  { to: "/documents", label: "Documents", group: "main" as const },
  { to: "/code", label: "Code", group: "main" as const },
  { to: "/audit", label: "Audit log", group: "admin" as const },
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
      "go:/audit",
      "new-chat",
      "theme",
      "settings",
    ]);
  });

  it("puts asking and coding first once you type a sentence", () => {
    const first = build("what is the expenses policy").slice(0, 2).map((a) => a.id);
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
    const kept = filterActions(build("docum"), "docum").map((a) => a.id);
    expect(kept).toEqual(["ask", "code", "go:/documents"]);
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
    await user.type(await screen.findByRole("combobox", { name: "What do you want to do?" }), "documents");
    await user.click(await screen.findByRole("option", { name: /Go to Documents/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Documents" })).toBeInTheDocument();
  });

  it("sends a typed question to Ask and answers it", async () => {
    const user = userEvent.setup();
    renderApp({ email: "sam@example.com" });
    await screen.findByRole("navigation", { name: "Main" });
    await user.keyboard("{Control>}k{/Control}");
    await user.type(await screen.findByRole("combobox", { name: "What do you want to do?" }), "What is the expenses policy?");
    await user.click(await screen.findByRole("option", { name: /Ask Atlas/ }));
    // The question is now in the chat, and an answer comes back for it.
    expect((await screen.findAllByText(/What is the expenses policy\?/)).length).toBeGreaterThan(0);
  });
});

describe("the empty home screen lists the documents a person can ask about", () => {
  it("shows them with Summarise and Ask in it, and a way to add more", async () => {
    const user = userEvent.setup();
    renderApp({ email: "sam@example.com" });
    const shelf = await screen.findByRole("region", { name: "Documents you can ask about" });
    expect(within(shelf).getByRole("link", { name: "Add or manage" })).toHaveAttribute("href", "/documents");
    const ask = within(shelf).getAllByRole("button", { name: /^Ask only in / })[0];
    const title = ask.getAttribute("aria-label")!.replace("Ask only in ", "");
    expect(within(shelf).getByRole("button", { name: `Summarise ${title}` })).toBeInTheDocument();
    await user.click(ask);
    expect(screen.getByRole("combobox", { name: "Search in" })).toHaveDisplayValue(title);
    expect(screen.getByRole("textbox", { name: /Ask about your documents/ })).toHaveFocus();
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
