import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, createMockApi, createRealApi, type Api } from "../api";
import { acceptLink, tokenFromHash } from "../pages/AcceptInvite";
import { renderApp, spyCore } from "./utils";

const NEW_HIRE = "new.hire@example.com";

describe("token helpers", () => {
  it("reads the token from the fragment only", () => {
    expect(tokenFromHash("#token=abc123")).toBe("abc123");
    expect(tokenFromHash("token=abc123")).toBe("abc123");
    expect(tokenFromHash("#other=1")).toBe("");
    expect(tokenFromHash("")).toBe("");
    expect(tokenFromHash("#token=" + "x".repeat(500))).toHaveLength(200);
  });
  it("builds the link with the token after the #", () => {
    expect(acceptLink("https://atlas.example/", "a b")).toBe("https://atlas.example/accept-invite#token=a%20b");
  });
});

describe("Accept invite page", () => {
  it("is public: opens without a session, from the sign-in link", async () => {
    renderApp({ email: null, route: "/" });
    await userEvent.click(await screen.findByRole("link", { name: "Accept invite" }));
    expect(await screen.findByRole("heading", { name: "Accept your invite" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept invite" })).toBeDisabled();
  });

  it("reads the token from the fragment into the field and removes it from the URL", async () => {
    renderApp({ email: null, route: "/accept-invite#token=demo-invite-token" });
    expect(await screen.findByLabelText("Invite token")).toHaveValue("demo-invite-token");
    await waitFor(() => expect(screen.queryByText(/demo-invite-token/)).toBeNull());
  });

  it("signs in as the invited email, accepts, and lands on Ask", async () => {
    const spy = vi.fn();
    renderApp({ email: null, route: "/accept-invite#token=demo-invite-token", api: (b) => spyCore(b, "acceptInvite", spy) });
    await userEvent.type(await screen.findByLabelText("Email"), NEW_HIRE);
    await userEvent.type(screen.getByLabelText("Password"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(NEW_HIRE)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your name (optional)"), "Nia Hire");
    await userEvent.click(screen.getByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("heading", { name: /Ask/ })).toBeInTheDocument();
    expect(spy).toHaveBeenCalledWith({ token: "demo-invite-token", display_name: "Nia Hire" });
  });

  it("works when already signed in: the app shell does not replace the page", async () => {
    renderApp({ email: NEW_HIRE, route: "/accept-invite#token=demo-invite-token" });
    expect(await screen.findByRole("heading", { name: "Accept your invite" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });

  it("refuses an empty token without calling the API", async () => {
    const spy = vi.fn();
    renderApp({ email: NEW_HIRE, route: "/accept-invite", api: (b) => spyCore(b, "acceptInvite", spy) });
    await userEvent.click(await screen.findByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter the invite token.");
    expect(spy).not.toHaveBeenCalled();
  });

  it("shows one clear message for an invalid, used or expired token (404)", async () => {
    renderApp({ email: NEW_HIRE, route: "/accept-invite#token=nope" });
    await userEvent.click(await screen.findByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/This invite is not valid.*already used.*expired/s);
    expect(screen.getByRole("alert")).toHaveTextContent(NEW_HIRE);
  });

  it("refuses a token for another email (same 404 message)", async () => {
    renderApp({ email: "someone.else@example.com", route: "/accept-invite#token=demo-invite-token" });
    await userEvent.click(await screen.findByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This invite is not valid.");
  });

  it("a token works once: the second try is refused", async () => {
    const api = createMockApi(() => NEW_HIRE, 0);
    await api.core.acceptInvite({ token: "demo-invite-token" });
    await expect(api.core.acceptInvite({ token: "demo-invite-token" })).rejects.toMatchObject({ status: 404 });
  });

  it("says so when the person already has an account (409)", async () => {
    const api = (b: Api): Api => ({
      ...b,
      core: {
        ...b.core,
        acceptInvite: async () => {
          throw new ApiError({ status: 409, code: "user_exists", message: "This person already has an Atlas account." });
        },
      },
    });
    renderApp({ email: NEW_HIRE, route: "/accept-invite#token=t", api });
    await userEvent.click(await screen.findByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You already have an Atlas account.");
    expect(screen.getByRole("link", { name: "Go to Ask" })).toHaveAttribute("href", "/ask");
  });

  it("tells the person to sign in again on 401", async () => {
    const api = (b: Api): Api => ({
      ...b,
      core: {
        ...b.core,
        acceptInvite: async () => {
          throw new ApiError({ status: 401, code: "unauthorized", message: "x" });
        },
      },
    });
    renderApp({ email: NEW_HIRE, route: "/accept-invite#token=t", api });
    await userEvent.click(await screen.findByRole("button", { name: "Accept invite" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session has ended.");
  });

  it("never writes the token to the console", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    renderApp({ email: NEW_HIRE, route: "/accept-invite#token=secret-token-value" });
    await userEvent.click(await screen.findByRole("button", { name: "Accept invite" }));
    await screen.findByRole("alert");
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain("secret-token-value");
    spies.forEach((s) => s.mockRestore());
  });

  it("sends the magic link back to /accept-invite", async () => {
    const sendMagicLink = vi.fn().mockResolvedValue(undefined);
    const { createMockAuth } = await import("../auth/client");
    renderApp({ email: null, route: "/accept-invite", auth: { ...createMockAuth(), sendMagicLink } });
    await userEvent.click(await screen.findByRole("button", { name: "Email me a link" }));
    await userEvent.type(screen.getByLabelText("Email"), NEW_HIRE);
    await userEvent.click(screen.getByRole("button", { name: "Send the link" }));
    await waitFor(() => expect(sendMagicLink).toHaveBeenCalledWith(NEW_HIRE, "/accept-invite"));
  });
});

describe("admin: the link to send", () => {
  it("shows the accept link after approving an access request", async () => {
    renderApp({ email: "admin@example.com", route: "/admin/users" });
    await userEvent.click(await screen.findByRole("button", { name: "Approve request from Jo Applicant" }));
    const link = await screen.findByTestId("invite-link");
    expect(link.textContent).toMatch(new RegExp(`^${window.location.origin}/accept-invite#token=mock-token-`));
    expect(screen.getByText(/Send them the invite link/)).toBeInTheDocument();
  });
});

describe("real api", () => {
  it("POSTs the token in the body, never in the URL", async () => {
    const calls: { url: string; body: string }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: String(init?.body) });
      return new Response(JSON.stringify({ id: "u1" }), { status: 201, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    const api = createRealApi("https://core.test", "https://ai.test", async () => "jwt", f);
    await api.core.acceptInvite({ token: "tok-1", display_name: "Nia" });
    expect(calls[0].url).toBe("https://core.test/api/v1/invites/accept");
    expect(calls[0].url).not.toContain("tok-1");
    expect(JSON.parse(calls[0].body)).toEqual({ token: "tok-1", display_name: "Nia" });
  });
});
