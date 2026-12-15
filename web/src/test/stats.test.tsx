import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type AiStats } from "../api";
import { reasonLabel } from "../pages/AiStats";
import { renderApp } from "./utils";

const admin = { email: "admin@example.com", route: "/admin/stats" };
afterEach(() => vi.restoreAllMocks());

const zero = { count: 0, p50: 0, p95: 0, max: 0 };
const EMPTY: AiStats = {
  days: 7,
  since: "2026-12-07T00:00:00Z",
  retention_days: 30,
  source: "postgres",
  totals: { ask: 0, upload: 0, leave_draft: 0, feedback: 0 },
  answered: 0,
  refused: 0,
  errors: 0,
  refusals_by_reason: [],
  latency_ms: { ask: zero, upload: zero, leave_draft: zero, feedback: zero },
  model_use: { calls_today: 0, daily_cap_per_user: 3, model_enabled: false },
  documents: { total: 8, flagged: 0 },
};

describe("AI quality page", () => {
  it("shows the menu item only to an admin", async () => {
    const { unmount } = renderApp({ email: "admin@example.com" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "AI quality" })).toHaveAttribute("href", "/admin/stats");
    unmount();
    for (const email of ["priya@example.com", "sam@example.com"]) {
      const v = renderApp({ email });
      const n = await screen.findByRole("navigation", { name: "Main" });
      expect(within(n).queryByRole("link", { name: "AI quality" })).toBeNull();
      v.unmount();
    }
  });

  it("refuses a non-admin who types the address and makes no stats call", async () => {
    const spy = vi.fn();
    renderApp({
      email: "priya@example.com",
      route: "/admin/stats",
      api: (b) => ({ ...b, ai: { ...b.ai, adminStats: (...a) => (spy(...a), b.ai.adminStats(...a)) } }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("for admins");
    expect(spy).not.toHaveBeenCalled();
  });

  it("shows loading, then the cards, the reasons table and the speed table", async () => {
    renderApp(admin);
    expect(await screen.findByRole("status", { name: "Loading AI quality" })).toBeInTheDocument();
    const cards = await screen.findByRole("list", { name: "Summary" });
    expect(within(cards).getByText("Answered")).toBeInTheDocument();
    expect(within(cards).getByText("Refused")).toBeInTheDocument();
    expect(within(cards).getByText("Errors")).toBeInTheDocument();
    expect(within(cards).getByText("Model use today")).toBeInTheDocument();
    expect(within(cards).getByText("Flagged documents")).toBeInTheDocument();
    expect(screen.getAllByRole("table")).toHaveLength(2);
    expect(screen.getByText("No evidence in the documents")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Median (p50)" })).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent("reset when the AI service restarts");
    expect(screen.getByLabelText("Period")).toBeInTheDocument();
  });

  it("asks for the chosen number of days", async () => {
    const spy = vi.fn();
    renderApp({
      ...admin,
      api: (b) => ({ ...b, ai: { ...b.ai, adminStats: (d, o) => (spy(d), b.ai.adminStats(d, o)) } }),
    });
    await screen.findByRole("list", { name: "Summary" });
    expect(spy).toHaveBeenLastCalledWith(7);
    await userEvent.selectOptions(screen.getByLabelText("Period"), "30");
    await waitFor(() => expect(spy).toHaveBeenLastCalledWith(30));
  });

  it("shows an empty state and no memory note for a kept (postgres) log", async () => {
    renderApp({ ...admin, api: (b) => ({ ...b, ai: { ...b.ai, adminStats: async () => EMPTY } }) });
    expect(await screen.findByText("No AI requests in this period yet.")).toBeInTheDocument();
    expect(screen.getByText("No refusals in this period.")).toBeInTheDocument();
    expect(screen.getByText("No language model is switched on")).toBeInTheDocument();
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows an error with a retry that works", async () => {
    let n = 0;
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          adminStats: async (d, o) => {
            if (n++ === 0) throw new ApiError({ status: 503, code: "unavailable", message: "Down." });
            return b.ai.adminStats(d, o);
          },
        },
      }),
    });
    const alert = await screen.findByRole("alert");
    await userEvent.click(within(alert).getByRole("button", { name: /try again/i }));
    expect(await screen.findByRole("list", { name: "Summary" })).toBeInTheDocument();
  });

  it("names known reasons and shows an unknown code as it is", () => {
    expect(reasonLabel("no_evidence")).toBe("No evidence in the documents");
    expect(reasonLabel("weird_code")).toBe("weird_code");
  });
});
