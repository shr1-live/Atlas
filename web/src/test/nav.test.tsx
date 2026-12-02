import { screen, within } from "@testing-library/react";
import { renderApp } from "./utils";

describe("role-based navigation", () => {
  it("hides Approvals from an employee", async () => {
    renderApp({ email: "sam@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Ask" })).toBeInTheDocument();
    expect(within(nav).getByRole("link", { name: "My requests" })).toBeInTheDocument();
    expect(within(nav).queryByRole("link", { name: "Approvals" })).not.toBeInTheDocument();
  });

  it("shows Approvals to a manager", async () => {
    renderApp({ email: "priya@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Approvals" })).toBeInTheDocument();
  });

  it("an employee who opens /approvals by URL gets a not-allowed notice (the API is the real guard)", async () => {
    renderApp({ email: "sam@example.com", route: "/approvals" });
    expect(await screen.findByRole("alert")).toHaveTextContent("not allowed");
  });
});
