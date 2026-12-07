import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api } from "../api";
import { RECEIVED_MESSAGE, validateAccessRequest } from "../pages/RequestAccess";
import { renderApp, spyCore } from "./utils";

const signedOut = { email: null, route: "/request-access" } as const;

async function fill(email: string, name: string, department = "", reason = "") {
  await userEvent.type(await screen.findByLabelText("Work email"), email);
  await userEvent.type(screen.getByLabelText("Full name"), name);
  if (department) await userEvent.type(screen.getByLabelText("Department (optional)"), department);
  if (reason) await userEvent.type(screen.getByLabelText("Why do you need access? (optional)"), reason);
}

describe("sign-in page", () => {
  it("says Atlas is invite-only and links to Request access", async () => {
    renderApp({ email: null, route: "/" });
    expect(await screen.findByText("Atlas is invite-only.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request access" })).toHaveAttribute("href", "/request-access");
    expect(screen.getByText(/New here\?/)).toBeInTheDocument();
  });

  it("opens the public Request access page without a session and goes back", async () => {
    renderApp({ email: null, route: "/" });
    await userEvent.click(await screen.findByRole("link", { name: "Request access" }));
    expect(await screen.findByRole("heading", { name: "Request access" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: "Back to sign in" }));
    expect(await screen.findByRole("heading", { name: "Sign in to Atlas" })).toBeInTheDocument();
  });
});

describe("Request access page", () => {
  it("validateAccessRequest follows the API rules", () => {
    const ok = { email: "a@example.com", full_name: "Ann", department: "", reason: "" };
    expect(validateAccessRequest(ok)).toEqual({});
    expect(validateAccessRequest({ ...ok, email: "" }).email).toBeTruthy();
    expect(validateAccessRequest({ ...ok, email: "nope" }).email).toBeTruthy();
    expect(validateAccessRequest({ ...ok, email: "a".repeat(250) + "@x.co" }).email).toBeTruthy();
    expect(validateAccessRequest({ ...ok, full_name: "  " }).full_name).toBeTruthy();
    expect(validateAccessRequest({ ...ok, full_name: "n".repeat(81) }).full_name).toBeTruthy();
    expect(validateAccessRequest({ ...ok, full_name: "n".repeat(80) })).toEqual({});
    expect(validateAccessRequest({ ...ok, department: "d".repeat(81) }).department).toBeTruthy();
    expect(validateAccessRequest({ ...ok, reason: "r".repeat(501) }).reason).toBeTruthy();
    expect(validateAccessRequest({ ...ok, reason: "one\nline two" })).toEqual({});
    expect(validateAccessRequest({ ...ok, full_name: "Bad\u0000Name" }).full_name).toBeTruthy();
    expect(validateAccessRequest({ ...ok, reason: "bell\u0007" }).reason).toBeTruthy();
  });

  it("is a public route: no session needed, and it has a form with the four fields", async () => {
    renderApp(signedOut);
    expect(await screen.findByRole("heading", { name: "Request access" })).toBeInTheDocument();
    expect(screen.getByLabelText("Work email")).toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toBeInTheDocument();
    expect(screen.getByLabelText("Department (optional)")).toBeInTheDocument();
    expect(screen.getByLabelText("Why do you need access? (optional)")).toBeInTheDocument();
    expect(screen.getByText(/does not create an account/)).toBeInTheDocument();
  });

  it("validates without calling the API", async () => {
    const spy = vi.fn();
    renderApp({ ...signedOut, api: (b) => spyCore(b, "requestAccess", spy) });
    await userEvent.click(await screen.findByRole("button", { name: "Send request" }));
    expect(screen.getAllByText("Enter your work email address.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Enter your full name.").length).toBeGreaterThan(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it("sends only the four fields and shows the success message; it never signs anyone in", async () => {
    const spy = vi.fn();
    const { auth } = renderApp({ ...signedOut, api: (b) => spyCore(b, "requestAccess", spy) });
    await fill("New.Person@example.com", "New Person", "Engineering", "Joining the team");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("status")).toHaveTextContent(RECEIVED_MESSAGE);
    expect(RECEIVED_MESSAGE).toBe("An administrator will review it and, if approved, send you an invite.");
    expect(RECEIVED_MESSAGE).not.toMatch(/email/i);
    expect(spy).toHaveBeenCalledWith({
      email: "New.Person@example.com",
      full_name: "New Person",
      department: "Engineering",
      reason: "Joining the team",
    });
    expect(await auth.getSession()).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).not.toBeInTheDocument();
  });

  it("omits empty optional fields", async () => {
    const spy = vi.fn();
    renderApp({ ...signedOut, api: (b) => spyCore(b, "requestAccess", spy) });
    await fill("a@example.com", "Ann");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await screen.findByRole("status");
    expect(spy).toHaveBeenCalledWith({ email: "a@example.com", full_name: "Ann" });
  });

  it("threat: shows the same words for a known address and a new one (no user enumeration)", async () => {
    const texts: string[] = [];
    for (const email of ["admin@example.com", "nobody.at.all@example.com"]) {
      const { unmount } = renderApp(signedOut);
      await fill(email, "Same Person");
      await userEvent.click(screen.getByRole("button", { name: "Send request" }));
      texts.push((await screen.findByRole("status")).textContent ?? "");
      unmount();
    }
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).toContain(RECEIVED_MESSAGE);
  });

  it("shows a rate-limit message with the wait time and lets the person try again", async () => {
    let calls = 0;
    const api = (b: Api): Api => ({
      ...b,
      core: {
        ...b.core,
        requestAccess: async (body, o) => {
          if (++calls === 1) throw new ApiError({ status: 429, code: "rate_limited", message: "Too many", retryAfter: 42 });
          return b.core.requestAccess(body, o);
        },
      },
    });
    renderApp({ ...signedOut, api });
    await fill("a@example.com", "Ann");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again in 42 seconds");
    expect(screen.getByLabelText("Work email")).toHaveValue("a@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("status")).toHaveTextContent(RECEIVED_MESSAGE);
  });

  it("shows a network error and keeps what was typed", async () => {
    const api = (b: Api): Api => ({
      ...b,
      core: { ...b.core, requestAccess: async () => Promise.reject(new ApiError({ status: 0, code: "network", message: "Network error" })) },
    });
    renderApp({ ...signedOut, api });
    await fill("a@example.com", "Ann");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach the server");
    expect(screen.getByLabelText("Full name")).toHaveValue("Ann");
  });
});

describe("Access requests on the Users page", () => {
  const admin = { email: "admin@example.com", route: "/admin/users" };

  it("lists pending requests as plain text with Approve and Reject", async () => {
    renderApp(admin);
    const list = await screen.findByRole("list", { name: "Access requests" });
    const jo = within(list).getByRole("heading", { name: "Jo Applicant" }).closest("li") as HTMLElement;
    expect(within(jo).getByText("jo.applicant@example.com")).toBeInTheDocument();
    expect(within(jo).getByText(/platform team/)).toBeInTheDocument();
    expect(within(jo).getByRole("button", { name: "Approve request from Jo Applicant" })).toBeInTheDocument();
    expect(within(jo).getByRole("button", { name: "Reject request from Jo Applicant" })).toBeInTheDocument();
    // department typed as "Engineering" pre-selects that department
    expect(within(jo).getByLabelText("Department for Jo Applicant")).toHaveValue("engineering");
  });

  it("approves with the chosen role and department, shows the token once, and clears the request", async () => {
    const spy = vi.fn();
    renderApp({ ...admin, api: (b) => spyCore(b, "approveAccessRequest", spy) });
    const list = await screen.findByRole("list", { name: "Access requests" });
    const jo = within(list).getByRole("heading", { name: "Jo Applicant" }).closest("li") as HTMLElement;
    await userEvent.selectOptions(within(jo).getByLabelText("Role for Jo Applicant"), "manager");
    await userEvent.selectOptions(within(jo).getByLabelText("Department for Jo Applicant"), "people");
    await userEvent.click(within(jo).getByRole("button", { name: "Approve request from Jo Applicant" }));
    expect(spy).toHaveBeenCalledWith("ar-1", { role: "manager", departments: ["people"] });
    expect(await screen.findByTestId("invite-token")).toHaveTextContent(/^mock-token-/);
    expect(await screen.findByText("No pending requests.")).toBeInTheDocument();
    // the invite is in the normal invite list
    const invites = screen.getByRole("list", { name: "Invites" });
    expect(within(invites).getByRole("heading", { name: "jo.applicant@example.com" })).toBeInTheDocument();
  });

  it("rejects after a confirmation, and not when the admin cancels", async () => {
    const spy = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    renderApp({ ...admin, api: (b) => spyCore(b, "rejectAccessRequest", spy) });
    const btn = await screen.findByRole("button", { name: "Reject request from Jo Applicant" });
    await userEvent.click(btn);
    expect(spy).not.toHaveBeenCalled();
    await userEvent.click(btn);
    await waitFor(() => expect(spy).toHaveBeenCalledWith("ar-1"));
    expect(await screen.findByText("No pending requests.")).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("shows the API error when a request was already decided", async () => {
    const api = (b: Api): Api => ({
      ...b,
      core: {
        ...b.core,
        approveAccessRequest: async () => Promise.reject(new ApiError({ status: 409, code: "request_not_pending", message: "This request was already decided." })),
      },
    });
    renderApp({ ...admin, api });
    await userEvent.click(await screen.findByRole("button", { name: "Approve request from Jo Applicant" }));
    expect(await screen.findByText("This request was already decided.")).toBeInTheDocument();
  });

  it("threat: text typed by a stranger is shown as text, never as markup", async () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    const api = (b: Api): Api => ({
      ...b,
      core: {
        ...b.core,
        listAccessRequests: async () => ({
          items: [
            {
              id: "evil",
              email: "evil@example.com",
              full_name: evil,
              department: evil,
              reason: evil,
              status: "pending" as const,
              created_at: "2026-12-02T09:30:00Z",
              decided_at: null,
            },
          ],
          next_cursor: null,
        }),
      },
    });
    const { container } = renderApp({ ...admin, api });
    await screen.findByRole("list", { name: "Access requests" });
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(screen.getAllByText(evil, { exact: false }).length).toBeGreaterThan(0);
  });

  it("is not shown to a manager, who also makes no access-request call", async () => {
    const spy = vi.fn();
    renderApp({ email: "priya@example.com", route: "/admin/users", api: (b) => spyCore(b, "listAccessRequests", spy) });
    expect(await screen.findByText(/for admins/)).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
    expect(screen.queryByRole("heading", { name: "Access requests" })).not.toBeInTheDocument();
  });
});
