import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError } from "../api";
import { renderApp, spyCore } from "./utils";

describe("Approvals", () => {
  it("lists pending requests for a manager", async () => {
    renderApp({ email: "priya@example.com", route: "/approvals" });
    expect(await screen.findByText("Sam Lee")).toBeInTheDocument();
    expect(screen.getByText("Ana Costa")).toBeInTheDocument();
  });

  it("approves a request", async () => {
    renderApp({ email: "priya@example.com", route: "/approvals" });
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    expect(await screen.findByText("Approved Sam Lee.")).toBeInTheDocument();
  });

  it("will not reject without a reason of 5 to 500 characters", async () => {
    const reject = vi.fn();
    renderApp({ email: "priya@example.com", route: "/approvals", api: (b) => spyCore(b, "reject", reject) });
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getAllByRole("button", { name: "Reject" })[0]);
    await userEvent.click(screen.getByRole("button", { name: "Confirm reject" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Give a reason of 5 to 500 characters.");
    await userEvent.type(screen.getByLabelText(/Reason for rejecting/), "abc");
    await userEvent.click(screen.getByRole("button", { name: "Confirm reject" }));
    expect(reject).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/Reason for rejecting/), "def");
    await userEvent.click(screen.getByRole("button", { name: "Confirm reject" }));
    expect(await screen.findByText("Rejected Sam Lee.")).toBeInTheDocument();
    expect(reject).toHaveBeenCalledWith("r1", "1", "abcdef");
  });

  it("shows a stale-version conflict from the API in plain words with the reference id", async () => {
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          approve: async () => {
            throw new ApiError({
              status: 409,
              code: "stale_version",
              message: "This request changed. Reload and try again.",
              requestId: "abc12345",
            });
          },
        },
      }),
    });
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    expect(await screen.findByText("This request changed. Reload and try again.")).toBeInTheDocument();
    expect(screen.getByText("Reference: abc12345")).toBeInTheDocument();
  });
});
