import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { renderApp } from "./utils";

describe("role-based navigation", () => {
  it("hides Approvals from an employee", async () => {
    renderApp({ email: "sam@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Ask" })).not.toBeInTheDocument(); // New chat does this, as in ChatGPT
    expect(within(nav).getByRole("link", { name: "Documents" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "My requests" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Approvals" })).not.toBeInTheDocument();
  });

  it("shows Approvals to a manager", async () => {
    renderApp({ email: "priya@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Approvals" })).toBeInTheDocument();
  });

  it("shows the Admin group to an admin with Setup first", async () => {
    renderApp({ email: "admin@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const admin = within(nav).getByRole("list", { name: "Admin" });
    expect(within(admin).getAllByRole("link").map((a) => a.textContent)).toEqual(["Setup", "Users", "Audit log", "AI quality"]);
  });

  it("an employee who opens /approvals by URL gets a not-allowed notice (the API is the real guard)", async () => {
    renderApp({ email: "sam@example.com", route: "/approvals" });
    expect(await screen.findByRole("alert")).toHaveTextContent("not allowed");
  });
});

describe("tab title", () => {
  it("names the current page", async () => {
    renderApp({ email: "sam@example.com", route: "/documents" });
    await screen.findByRole("navigation", { name: "Main" });
    await waitFor(() => expect(document.title).toBe("Documents · Atlas"));
  });
});

describe("Recent chats in the sidebar", () => {
  it("searches, renames and deletes chats", async () => {
    sessionStorage.clear();
    renderApp();
    for (const q of ["Leave days in 2026?", "Who approves expenses?"]) {
      await userEvent.type(await screen.findByLabelText("Ask about your documents"), q);
      await userEvent.click(screen.getByRole("button", { name: "Ask" }));
      await screen.findAllByRole("article", { name: "Atlas answer" });
      await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    }
    const recent = () => screen.getByRole("list", { name: "Recent" });
    await userEvent.type(screen.getByLabelText("Search chats"), "expenses");
    expect(within(recent()).queryByRole("button", { name: "Leave days in 2026?" })).toBeNull();
    await userEvent.clear(screen.getByLabelText("Search chats"));

    await userEvent.click(within(recent()).getByRole("button", { name: "Rename Leave days in 2026?" }));
    const name = screen.getByLabelText("Chat name");
    await userEvent.clear(name);
    await userEvent.type(name, "Leave 2026{Enter}");
    expect(within(recent()).getByRole("button", { name: "Leave 2026" })).toBeInTheDocument();

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(within(recent()).getByRole("button", { name: "Delete Leave 2026" }));
    expect(confirm).toHaveBeenCalled();
    expect(within(recent()).queryByRole("button", { name: "Leave 2026" })).toBeNull();
    confirm.mockRestore();
  });
});
