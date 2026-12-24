import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { validateInvite } from "../pages/AdminUsers";
import { renderApp, spyCore } from "./utils";

const admin = { email: "admin@example.com", route: "/admin/users" };

afterEach(() => vi.restoreAllMocks());

describe("Admin users page", () => {
  it("shows the nav link only to an admin", async () => {
    const { unmount } = renderApp({ email: "admin@example.com", route: "/admin/users" });
    const nav = await screen.findByRole("navigation", { name: "Manage" });
    expect(within(nav).getByRole("link", { name: "Users" })).toHaveAttribute("href", "/admin/users");
    unmount();
    renderApp({ email: "priya@example.com" });
    const nav2 = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav2).queryByRole("link", { name: /Manage/ })).toBeNull();
  });

  it("refuses a non-admin who types the address and makes no admin call", async () => {
    const spy = vi.fn();
    renderApp({ email: "priya@example.com", route: "/admin/users", api: (b) => spyCore(b, "listAdminUsers", spy) });
    expect(await screen.findByText(/for admins/)).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it("lists people with name, role, departments and status", async () => {
    renderApp(admin);
    const list = await screen.findByRole("list", { name: "People" });
    const sam = within(list).getByRole("heading", { name: "Sam Lee" }).closest("li") as HTMLElement;
    expect(within(sam).getByText("Employee")).toBeInTheDocument();
    expect(within(sam).getByText("Engineering")).toBeInTheDocument();
    expect(within(sam).getByText("Status: Active")).toBeInTheDocument();
  });

  it("validates the invite form without calling the API", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "createInvite", spy) });
    await userEvent.click(await screen.findByRole("button", { name: "Create invite" }));
    expect(screen.getAllByText("Enter an email address.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Choose at least one department.").length).toBeGreaterThan(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it("validateInvite follows the API rules", () => {
    const ok = { email: "a@example.com", role: "employee" as const, departments: ["engineering"], expires: "" };
    expect(validateInvite(ok)).toEqual({});
    expect(validateInvite({ ...ok, email: "nope" }).email).toBeTruthy();
    expect(validateInvite({ ...ok, departments: [] }).departments).toBeTruthy();
    expect(validateInvite({ ...ok, role: "admin", departments: [] })).toEqual({});
    expect(validateInvite({ ...ok, expires: "0" }).expires).toBeTruthy();
    expect(validateInvite({ ...ok, expires: "31" }).expires).toBeTruthy();
    expect(validateInvite({ ...ok, expires: "2.5" }).expires).toBeTruthy();
    expect(validateInvite({ ...ok, expires: "30" })).toEqual({});
  });

  it("creates an invite with the real body shape and shows the token once with a warning", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "createInvite", spy) });
    await userEvent.type(await screen.findByLabelText("Email"), "  Casey.Test@Example.com ");
    await userEvent.selectOptions(screen.getByLabelText("Role"), "manager");
    await userEvent.click(screen.getByRole("checkbox", { name: "People" }));
    await userEvent.type(screen.getByLabelText(/Expires in days/), "14");
    await userEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByText(/shown only once/)).toBeInTheDocument();
    expect(screen.getByText(/not shown again/)).toBeInTheDocument();
    expect(spy.mock.calls[0][0]).toEqual({
      email: "Casey.Test@Example.com",
      role: "manager",
      departments: ["people"],
      manager_id: null,
      expires_in_days: 14,
    });
    expect(screen.getByTestId("invite-token").textContent).toMatch(/^mock-token-/);
    await userEvent.click(screen.getByRole("button", { name: "I have saved the token" }));
    expect(screen.queryByTestId("invite-token")).toBeNull();
    expect(await screen.findByRole("heading", { name: "casey.test@example.com" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/mock-token-/);
  });

  it("copies the token with the copy button and reports a failed copy", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderApp(admin);
    await userEvent.type(await screen.findByLabelText("Email"), "c@example.com");
    await userEvent.click(screen.getByRole("checkbox", { name: "Engineering" }));
    await userEvent.click(screen.getByRole("button", { name: "Create invite" }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy token" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(screen.getByTestId("invite-token").textContent);
    expect(await screen.findByText("Copied to the clipboard.")).toBeInTheDocument();
    writeText.mockRejectedValueOnce(new Error("denied"));
    await userEvent.click(screen.getByRole("button", { name: "Copy token" }));
    expect(await screen.findByText(/Could not copy/)).toBeInTheDocument();
  });

  it("shows an API error from create (409) and keeps the form", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          createInvite: async () => {
            throw new ApiError({ status: 409, code: "invite_exists", message: "This person already has an invite or an account." });
          },
        },
      }),
    });
    await userEvent.type(await screen.findByLabelText("Email"), "x@example.com");
    await userEvent.click(screen.getByRole("checkbox", { name: "Engineering" }));
    await userEvent.click(screen.getByRole("button", { name: "Create invite" }));
    expect(await screen.findByText(/already has an invite/)).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveValue("x@example.com");
  });

  it("revokes a pending invite after a confirm, and not when the confirm is cancelled", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "revokeInvite", spy) });
    const btn = await screen.findByRole("button", { name: "Revoke invite for new.hire@example.com" });
    vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    await userEvent.click(btn);
    expect(spy).not.toHaveBeenCalled();
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    await userEvent.click(btn);
    await waitFor(() => expect(spy).toHaveBeenCalledWith("inv-1"));
    expect(await screen.findByText("Revoked the invite for new.hire@example.com.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Revoke invite for new.hire/ })).toBeNull();
    expect(screen.getByText("Status: Revoked")).toBeInTheDocument();
  });

  it("disables and enables another user after a confirm", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "setUserStatus", spy) });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(await screen.findByRole("button", { name: "Disable Sam Lee" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("u-sam", "disabled"));
    await userEvent.click(await screen.findByRole("button", { name: "Enable Sam Lee" }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith("u-sam", "active"));
  });

  it("does not call the API when the disable confirm is cancelled", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "setUserStatus", spy) });
    vi.spyOn(window, "confirm").mockReturnValue(false);
    await userEvent.click(await screen.findByRole("button", { name: "Disable Sam Lee" }));
    expect(spy).not.toHaveBeenCalled();
  });

  it("disables the Disable button for the signed-in admin and explains why", async () => {
    renderApp(admin);
    const self = await screen.findByRole("button", { name: "Disable Hana Admin" });
    expect(self).toBeDisabled();
    expect(self).toHaveAccessibleDescription(/cannot disable your own account/);
  });

  it("shows the API refusal (409 cannot_disable_self) if it ever reaches the server", async () => {
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          setUserStatus: async () => {
            throw new ApiError({ status: 409, code: "cannot_disable_self", message: "You cannot disable your own account." });
          },
        },
      }),
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(await screen.findByRole("button", { name: "Disable Priya Shah" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You cannot disable your own account.");
  });

  it("shows a load error with a retry", async () => {
    let fail = true;
    renderApp({
      ...admin,
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listAdminUsers: async (o) => {
            if (fail) throw new ApiError({ status: 503, code: "down", message: "Starting up." });
            return b.core.listAdminUsers(o);
          },
        },
      }),
    });
    expect(await screen.findByText("Starting up.")).toBeInTheDocument();
    expect(screen.getByText("Atlas is waking up")).toBeInTheDocument();
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Try again now" }));
    expect(await screen.findByRole("heading", { name: "Sam Lee" })).toBeInTheDocument();
  });
});
