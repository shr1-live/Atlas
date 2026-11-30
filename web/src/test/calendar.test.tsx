import { screen, within } from "@testing-library/react";
import { ApiError, type Api } from "../api";
import { renderApp } from "./utils";

describe("team calendar", () => {
  it("is in the navigation for every role", async () => {
    for (const email of ["sam@example.com", "priya@example.com", "admin@example.com"]) {
      const { unmount } = renderApp({ email });
      const nav = await screen.findByRole("navigation", { name: "Main" });
      expect(within(nav).getByRole("link", { name: "Team calendar" })).toHaveAttribute("href", "/calendar");
      unmount();
    }
  });

  it("lists approved leave with the status and the leave type in words", async () => {
    renderApp({ route: "/calendar" });
    expect(await screen.findByRole("heading", { name: "Team calendar", level: 1 })).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: /approved leave/i });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    for (const item of items) expect(within(item).getByText("Approved")).toBeInTheDocument();
    expect(within(items[0]!).getByText("Ana Costa")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent("Sick leave");
    expect(items[0]).toHaveTextContent("(morning)");
    expect(items[1]).toHaveTextContent("Sam Lee (you)");
    expect(screen.getByText(/approved leave only/i)).toBeInTheDocument();
    expect(screen.getByText(/Team: Engineering/)).toBeInTheDocument();
  });

  it("shows a plain empty state", async () => {
    renderApp({
      route: "/calendar",
      api: (base): Api => ({
        ...base,
        core: {
          ...base.core,
          teamCalendar: async () => ({ from: "2027-06-01", to: "2027-07-01", departments: [], entries: [] }),
        },
      }),
    });
    expect(await screen.findByText(/No one in your team has approved leave/)).toBeInTheDocument();
    expect(screen.getByText(/not in a department yet/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /approved leave/i })).not.toBeInTheDocument();
  });

  it("shows the error notice with a retry when the API fails", async () => {
    renderApp({
      route: "/calendar",
      api: (base): Api => ({
        ...base,
        core: {
          ...base.core,
          teamCalendar: async () => {
            throw new ApiError({ status: 500, code: "server_error", message: "Boom" });
          },
        },
      }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
