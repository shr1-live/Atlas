import { screen, waitFor } from "@testing-library/react";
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

  it("does not offer a manager to decide her own request (Core answers scope=team with own and reports)", async () => {
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listRequests: async (...a) => {
            const page = await b.core.listRequests(...a);
            const own = { ...page.items[0], id: "own1", requester: { id: "u-priya", display_name: "Priya Shah" } };
            return { ...page, items: [own, ...page.items] };
          },
        },
      }),
    });
    await screen.findByText("Sam Lee");
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(2); // Sam and Ana, not the manager's own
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

  it("shows an empty state when nothing is waiting", async () => {
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({ ...b, core: { ...b.core, listRequests: async () => ({ items: [], next_cursor: null }) } }),
    });
    expect(await screen.findByText("Nothing waiting for you.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("shows a load error with Try again, and loads the list on retry", async () => {
    let calls = 0;
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listRequests: async (...args: Parameters<typeof b.core.listRequests>) => {
            calls += 1;
            if (calls === 1) throw new ApiError({ status: 500, code: "internal", message: "The server had a problem.", requestId: "r500" });
            return b.core.listRequests(...args);
          },
        },
      }),
    });
    expect(await screen.findByText("The server had a problem.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Sam Lee")).toBeInTheDocument();
  });

  it("shows a 403 from the API as Not allowed and keeps the request in the list (the API is the real guard)", async () => {
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          approve: async () => {
            throw new ApiError({ status: 403, code: "not_approver", message: "Only the requester's manager can decide this request.", requestId: "r403" });
          },
        },
      }),
    });
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getAllByRole("button", { name: "Approve" })[0]);
    expect(await screen.findByText("Not allowed")).toBeInTheDocument();
    expect(screen.getByText("Only the requester's manager can decide this request.")).toBeInTheDocument();
    expect(screen.getByText("Sam Lee")).toBeInTheDocument();
  });

  it("shows Waiting for their manager instead of buttons when the API says the caller cannot decide", async () => {
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listRequests: async (...a: Parameters<typeof b.core.listRequests>) => {
            const page = await b.core.listRequests(...a);
            return { ...page, items: page.items.map((r) => ({ ...r, can_decide: r.id !== "r1" })) };
          },
        },
      }),
    });
    await screen.findByText("Sam Lee");
    expect(screen.getByText("Waiting for their manager to decide.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1); // only Ana's request
    expect(screen.getAllByRole("button", { name: "Reject" })).toHaveLength(1);
  });

  it("still shows the buttons when an older API leaves can_decide out", async () => {
    renderApp({
      email: "priya@example.com",
      route: "/approvals",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          listRequests: async (...a: Parameters<typeof b.core.listRequests>) => {
            const page = await b.core.listRequests(...a);
            return {
              ...page,
              items: page.items.map(({ can_decide: _c, ...r }) => r),
            };
          },
        },
      }),
    });
    await screen.findByText("Sam Lee");
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(2);
    expect(screen.queryByText("Waiting for their manager to decide.")).not.toBeInTheDocument();
  });

  it("an admin who is not the manager sees who decides, with no buttons (mock sets can_decide)", async () => {
    renderApp({ email: "admin@example.com", route: "/approvals" });
    expect(await screen.findAllByText("Waiting for their manager to decide.")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });

  it("switches between waiting and decided requests", async () => {
    renderApp({ email: "priya@example.com", route: "/approvals" });
    await screen.findByText("Sam Lee");
    await userEvent.click(screen.getByRole("button", { name: "Decided" }));
    expect(screen.getByRole("button", { name: "Decided" })).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Waiting for you" }));
    expect(await screen.findByText("Sam Lee")).toBeInTheDocument();
  });
});
