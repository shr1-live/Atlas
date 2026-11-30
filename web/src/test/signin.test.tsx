import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { AuthFailure, createMockAuth, type AuthClient } from "../auth/client";
import { renderApp } from "./utils";

describe("sign-in", () => {
  it("shows the sign-in form when there is no session and rejects a bad email", async () => {
    renderApp({ email: null });
    expect(await screen.findByRole("heading", { name: "Sign in to Atlas" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Email"), "not-an-email");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a valid email address.");
  });

  it("shows a clear message when the password is wrong", async () => {
    const auth: AuthClient = {
      ...createMockAuth(),
      signInWithPassword: vi.fn().mockRejectedValue(new AuthFailure("invalid", "That email or password is not right.")),
    };
    renderApp({ email: null, auth });
    await userEvent.type(await screen.findByLabelText("Email"), "sam@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That email or password is not right.");
  });

  it("sends a magic link and says so", async () => {
    const sendMagicLink = vi.fn().mockResolvedValue(undefined);
    const auth: AuthClient = { ...createMockAuth(), sendMagicLink };
    renderApp({ email: null, auth });
    await userEvent.click(await screen.findByRole("button", { name: "Email me a link" }));
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Email"), "sam@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Send the link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Check your email");
    expect(sendMagicLink).toHaveBeenCalledWith("sam@example.com");
  });

  it("tells the user when sign-in is not configured and disables the button", async () => {
    const auth: AuthClient = { ...createMockAuth(), configured: false };
    renderApp({ email: null, auth });
    expect(await screen.findByRole("alert")).toHaveTextContent("not set up");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDisabled();
  });

  it("signs in with password and shows the app", async () => {
    renderApp({ email: null });
    await userEvent.type(await screen.findByLabelText("Email"), "sam@example.com");
    await userEvent.type(screen.getByLabelText("Password"), "pw");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Ask your documents" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument());
  });
});
