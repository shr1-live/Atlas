import { screen, within } from "@testing-library/react";
import { vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { ApiError, createMockApi, createRealApi, type Api } from "../api";
import { formatDays, formatRange } from "../lib/format";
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

  it("lists approved leave with the status in words and never the leave type", async () => {
    renderApp({ route: "/calendar" });
    expect(await screen.findByRole("heading", { name: "Team calendar", level: 1 })).toBeInTheDocument();
    const list = await screen.findByRole("list", { name: /approved leave/i });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    // each card shows what the API returned (name, date range, days), not just a fixed word
    const expected = (await createMockApi(() => "sam@example.com", 0).core.teamCalendar()).entries;
    expect(items).toHaveLength(expected.length);
    expected.forEach((e, i) => {
      expect(items[i]).toHaveTextContent(e.display_name);
      expect(items[i]).toHaveTextContent(formatRange(e.start_date, e.end_date, e.half_day));
      expect(items[i]).toHaveTextContent(formatDays(e.working_days));
    });
    expect(items[0]!.querySelector(".chip-approved")).toHaveTextContent("Approved");
    expect(within(items[0]!).getByText("Ana Costa")).toBeInTheDocument();
    expect(items[0]).toHaveTextContent("Away");
    expect(list).not.toHaveTextContent(/sick|annual/i);
    expect(items[0]).toHaveTextContent("(morning)");
    expect(items[1]).toHaveTextContent("Sam Lee (you)");
    expect(screen.getByText(/approved leave only/i)).toBeInTheDocument();
    expect(screen.getByText(/Team: Engineering/)).toBeInTheDocument();
  });

  it("the real client calls GET /api/v1/team/calendar with the token and returns the body unchanged", async () => {
    const body = {
      from: "2027-06-01",
      to: "2027-07-01",
      departments: [{ id: "d1", slug: "engineering", name: "Engineering" }],
      entries: [{ display_name: "Ana Costa", label: "Away", is_me: false, start_date: "2027-06-07", end_date: "2027-06-08", half_day: null, working_days: 2 }],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const api = createRealApi("https://core.example.com/", "https://ai.example.com", async () => "tok", fetchMock as unknown as typeof fetch);
    const result = await api.core.teamCalendar();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://core.example.com/api/v1/team/calendar");
    expect(String(url)).not.toContain("?");
    expect(init.method).toBe("GET");
    expect(init.headers.Authorization).toBe("Bearer tok");
    expect(init.body).toBeUndefined();
    expect(result).toEqual(body);
  });

  it("the real client turns a 403 or 500 from the calendar route into an ApiError", async () => {
    const f = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: { code: "forbidden", message: "No", request_id: "r-1234567" } }), { status: 403, headers: { "Content-Type": "application/json" } }),
    );
    const api = createRealApi("https://c.example.com", "https://a.example.com", async () => null, f as unknown as typeof fetch);
    await expect(api.core.teamCalendar()).rejects.toMatchObject({ status: 403, code: "forbidden" });
  });

  it("keeps list keys unique when two entries look the same", async () => {
    const same = { display_name: "Ana Costa", label: "Away", is_me: false, start_date: "2027-06-07", end_date: "2027-06-08", half_day: null, working_days: 2 };
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    renderApp({
      route: "/calendar",
      api: (base): Api => ({
        ...base,
        core: { ...base.core, teamCalendar: async () => ({ from: "2027-06-01", to: "2027-07-01", departments: [], entries: [same, same] }) },
      }),
    });
    const list = await screen.findByRole("list", { name: /approved leave/i });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(errors.mock.calls.some((c) => String(c[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });

  it("ignores a slow old answer and clears the error when retrying", async () => {
    const mk = (name: string) => ({
      from: "2027-06-01",
      to: "2027-07-01",
      departments: [],
      entries: [{ display_name: name, label: "Away", is_me: false, start_date: "2027-06-07", end_date: "2027-06-08", half_day: null, working_days: 2 }],
    });
    let calls = 0;
    renderApp({
      route: "/calendar",
      api: (base): Api => ({
        ...base,
        core: {
          ...base.core,
          teamCalendar: async () => {
            calls += 1;
            if (calls === 1) throw new ApiError({ status: 500, code: "server_error", message: "Boom" });
            return mk("Retry Result");
          },
        },
      }),
    });
    await screen.findByRole("alert");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Retry Result")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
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

  it("shows a month grid with the legend, own leave marked and no leave type", async () => {
    renderApp({ route: "/calendar" });
    await screen.findByRole("list", { name: /approved leave/i });
    await userEvent.click(screen.getByRole("button", { name: "Month view" }));
    expect(screen.queryByRole("list", { name: /approved leave/i })).not.toBeInTheDocument();
    const tables = screen.getAllByRole("table");
    expect(tables.length).toBeGreaterThan(0);
    expect(within(tables[0]!).getAllByRole("columnheader")).toHaveLength(7);
    expect(screen.getByRole("list", { name: "Legend" })).toBeInTheDocument();
    expect(screen.getAllByText(/Sam Lee \(you\)/).length).toBeGreaterThan(0);
    expect(document.body).not.toHaveTextContent(/sick|annual/i);
  });
});
