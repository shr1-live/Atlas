import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";

const signInWithOtp = vi.fn();
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { signInWithOtp, getSession: vi.fn(), onAuthStateChange: vi.fn(), signOut: vi.fn() } }),
}));

import { AuthFailure, createMockAuth, createSupabaseAuth, type AuthClient } from "../auth/client";
import { renderApp } from "./utils";

describe("magic link (A-093)", () => {
  afterEach(() => signInWithOtp.mockReset());

  it("never lets Supabase create an account: shouldCreateUser is false", async () => {
    signInWithOtp.mockResolvedValue({ error: null });
    const auth = createSupabaseAuth("https://sb.example.com", "anon-synthetic");
    await auth.sendMagicLink("new@example.com");
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    const arg = signInWithOtp.mock.calls[0][0];
    expect(arg.email).toBe("new@example.com");
    expect(arg.options.shouldCreateUser).toBe(false);
    expect(arg.options.emailRedirectTo).toBe(window.location.origin + "/ask");
  });

  it("keeps shouldCreateUser false with a return path", async () => {
    signInWithOtp.mockResolvedValue({ error: null });
    await createSupabaseAuth("https://sb.example.com", "anon-synthetic").sendMagicLink("a@example.com", "/accept-invite");
    expect(signInWithOtp.mock.calls[0][0].options).toEqual({
      shouldCreateUser: false,
      emailRedirectTo: window.location.origin + "/accept-invite",
    });
  });

  async function send(auth: AuthClient) {
    renderApp({ email: null, auth });
    await userEvent.click(await screen.findByRole("button", { name: "Email me a link" }));
    await userEvent.type(screen.getByLabelText("Email"), "someone@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send the link" }));
  }

  it("shows the same neutral message on success", async () => {
    await send({ ...createMockAuth(), sendMagicLink: vi.fn().mockResolvedValue(undefined) });
    const s = await screen.findByRole("status");
    expect(s).toHaveTextContent("Check your email. If someone@example.com is invited to Atlas, a sign-in link is on its way.");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    [{ status: 422, code: "otp_disabled", message: "Signups not allowed for otp" }],
    [{ status: 422, message: "Signups not allowed for otp" }],
    [{ code: "signup_disabled", message: "Signups not allowed for this instance" }],
  ])("treats Supabase's refusal for an unknown address as success (%j)", async (err) => {
    signInWithOtp.mockResolvedValue({ error: err });
    await expect(createSupabaseAuth("https://sb.example.com", "anon-synthetic").sendMagicLink("x@example.com")).resolves.toBeUndefined();
  });

  it.each([
    [{ status: 500, message: "Error sending magic link email" }],
    [{ status: 422, message: "Unable to validate email address: invalid format" }],
    [{ status: 429, message: "email rate limit exceeded" }],
  ])("still throws for a real fault, so SMTP or redirect problems are not hidden (%j)", async (err) => {
    signInWithOtp.mockResolvedValue({ error: err });
    await expect(createSupabaseAuth("https://sb.example.com", "anon-synthetic").sendMagicLink("x@example.com")).rejects.toBeInstanceOf(AuthFailure);
  });

  it("shows a real failure on the page", async () => {
    await send({ ...createMockAuth(), sendMagicLink: vi.fn().mockRejectedValue(new AuthFailure("other", "Sign-in failed. Try again.")) });
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign-in failed");
  });

  it("still shows a real problem such as a network failure", async () => {
    await send({ ...createMockAuth(), sendMagicLink: vi.fn().mockRejectedValue(new AuthFailure("network", "We could not reach the sign-in service. Try again.")) });
    expect(await screen.findByRole("alert")).toHaveTextContent("could not reach");
  });
});
