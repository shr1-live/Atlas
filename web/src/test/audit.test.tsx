import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { describeAction, formatWhen } from "../pages/AuditLog";
import { renderApp, spyCore } from "./utils";

const admin = { email: "admin@example.com", route: "/admin/audit" };

afterEach(() => vi.restoreAllMocks());

describe("Audit log page", () => {
  it("shows the nav link only to an admin", async () => {
    const { unmount } = renderApp({ email: "admin@example.com", route: "/admin/audit" });
    const nav = await screen.findByRole("navigation", { name: "Manage" });
    expect(within(nav).getByRole("link", { name: "Audit log" })).toHaveAttribute("href", "/admin/audit");
    unmount();
    renderApp({ email: "priya@example.com" });
    const nav2 = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav2).queryByRole("link", { name: /Manage/ })).toBeNull();
  });

  it("refuses a non-admin who types the address and makes no audit call", async () => {
    const spy = vi.fn();
    renderApp({ email: "priya@example.com", route: "/admin/audit", api: (b) => spyCore(b, "listAudit", spy) });
    expect(await screen.findByRole("alert")).toHaveTextContent("for admins");
    expect(spy).not.toHaveBeenCalled();
  });

  it("shows a loading state, then who did what and when", async () => {
    renderApp(admin);
    // findByRole proves the loading state appeared; it may already be gone by the next line on a fast machine
    await screen.findByRole("status", { name: "Loading the audit log" });
    const list = await screen.findByRole("list", { name: "Audit entries" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("uploaded a document");
    expect(items[0]).toHaveTextContent("3 Dec 2026, 14:05 UTC");
    expect(items[3]).toHaveTextContent("tried to upload a document");
    expect(within(items[3]).getByText("Refused")).toBeInTheDocument();
    // No form controls other than the filter: the page is read only.
    expect(screen.queryByRole("button", { name: /approve|reject|delete/i })).toBeNull();
  });

  it("filters by record type through the API", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "listAudit", spy) });
    await screen.findByRole("list", { name: "Audit entries" });
    await userEvent.selectOptions(screen.getByLabelText("Show"), "invite");
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Audit entries" })).getAllByRole("listitem")).toHaveLength(1));
    expect(spy).toHaveBeenLastCalledWith({ entity_type: "invite" });
  });

  it("shows an empty state", async () => {
    renderApp({
      ...admin,
      api: (b) => ({ ...b, core: { ...b.core, listAudit: async () => ({ items: [], next_cursor: null }) } }),
    });
    expect(await screen.findByText("Nothing has been recorded yet.")).toBeInTheDocument();
  });

  it("shows a load error with Try again, and loads on retry", async () => {
    let calls = 0;
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listAudit: (q, o) => {
            calls++;
            if (calls === 1) return Promise.reject(new ApiError({ status: 500, code: "server_error", message: "Something broke." }));
            return b.core.listAudit(q, o);
          },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Audit entries" })).toBeInTheDocument();
  });

  it("shows a 403 from the API as an error notice", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: { ...b.core, listAudit: () => Promise.reject(new ApiError({ status: 403, code: "forbidden", message: "No." })) },
      }),
    });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("pages with Show older entries", async () => {
    const row = (id: number) => ({
      id, at: "2026-12-03T10:00:00Z", actor_id: null, actor_kind: "system", action: "document.upload",
      entity_type: "document", entity_id: `e${id}`, request_id: null,
    });
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listAudit: async (q) =>
            q?.cursor ? { items: [row(1)], next_cursor: null } : { items: [row(2)], next_cursor: "c1" },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Show older entries" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Audit entries" })).getAllByRole("listitem")).toHaveLength(2));
    expect(screen.queryByRole("button", { name: "Show older entries" })).toBeNull();
  });
});

describe("audit helpers", () => {
  it("describes known and unknown actions", () => {
    expect(describeAction("document.upload")).toEqual({ text: "uploaded a document", refused: false });
    expect(describeAction("document.upload_refused")).toEqual({ text: "tried to upload a document", refused: true });
    expect(describeAction("x.y")).toEqual({ text: "did x.y", refused: false });
  });
  it("formats time in UTC and keeps bad input as is", () => {
    expect(formatWhen("2026-12-03T14:05:00Z")).toBe("3 Dec 2026, 14:05 UTC");
    expect(formatWhen("nope")).toBe("nope");
  });
});
