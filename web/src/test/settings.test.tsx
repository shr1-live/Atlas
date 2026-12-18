import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderApp } from "./utils";

describe("Settings", () => {
  it("opens from the account row, changes the theme, deletes chats, and closes with Escape", async () => {
    sessionStorage.clear();
    renderApp();
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "Hotel limit in 2026?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("article", { name: "Atlas answer" });

    const open = screen.getByRole("button", { name: /: settings$/ });
    await userEvent.click(open);
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("tab", { name: "General" })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(within(dialog).getByRole("button", { name: "Dark" }));
    expect(within(dialog).getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
    expect(document.documentElement.dataset.theme ?? document.documentElement.className).toMatch(/dark/);

    await userEvent.click(within(dialog).getByRole("tab", { name: "Usage" }));
    expect(within(dialog).getByText("Questions in this tab").nextElementSibling).toHaveTextContent("1");

    await userEvent.click(within(dialog).getByRole("tab", { name: "Data and privacy" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete all chats" }));
    expect(confirm).toHaveBeenCalled();
    confirm.mockRestore();
    expect(screen.queryByRole("list", { name: "Recent" })).toBeNull();

    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(open).toHaveFocus());
  });

  it("shows who you are on Account and moves between sections with the arrow keys", async () => {
    renderApp({ email: "admin@example.com" });
    await userEvent.click(await screen.findByRole("button", { name: /: settings$/ }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await waitFor(() => expect(within(dialog).getByRole("tab", { name: "General" })).toHaveFocus());
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(within(dialog).getByRole("tab", { name: "Account" })).toHaveFocus();
    expect(within(dialog).getByText("admin@example.com")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });

  it("sets a password from Account, and checks the two fields match", async () => {
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: /: settings$/ }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await userEvent.click(within(dialog).getByRole("tab", { name: "Account" }));
    await userEvent.type(within(dialog).getByLabelText("New password"), "long-enough-1");
    await userEvent.type(within(dialog).getByLabelText("Type it again"), "different-22");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save password" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The two passwords are not the same.");
    await userEvent.clear(within(dialog).getByLabelText("Type it again"));
    await userEvent.type(within(dialog).getByLabelText("Type it again"), "long-enough-1");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save password" }));
    expect(await within(dialog).findByText(/Password saved/)).toBeInTheDocument();
  });
});
