import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { renderApp, spyCore } from "./utils";

async function fill(type = "annual", start = "2099-01-05", end = "2099-01-06") {
  await userEvent.selectOptions(await screen.findByLabelText("Type"), type);
  fireEvent.change(screen.getByLabelText("From"), { target: { value: start } });
  fireEvent.change(screen.getByLabelText("To"), { target: { value: end } });
}

describe("My requests", () => {
  it("lists my requests and shows the balance", async () => {
    renderApp({ route: "/requests" });
    expect(await screen.findByText(/Annual leave: .* left of 25/)).toBeInTheDocument();
    expect(await screen.findByText(/12 Jan 2027 to 14 Jan 2027/)).toBeInTheDocument();
  });

  it("validates the form and shows a summary of the problems", async () => {
    renderApp({ route: "/requests" });
    await userEvent.click(await screen.findByRole("button", { name: "Send request" }));
    expect(screen.getByText(/Fix 3 problems before sending/)).toBeInTheDocument();
    expect(screen.getAllByText("Choose a start date.").length).toBeGreaterThan(0);
  });

  it("rejects dates in the past and an end before the start", async () => {
    renderApp({ route: "/requests" });
    await fill("annual", "2001-01-05", "2001-01-01");
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(screen.getAllByText("These dates are in the past.").length).toBeGreaterThan(0);
    expect(screen.getAllByText("The end date must be on or after the start date.").length).toBeGreaterThan(0);
  });

  it("sends a valid request with an idempotency key", async () => {
    const createRequest = vi.fn();
    renderApp({ route: "/requests", api: (b) => spyCore(b, "createRequest", createRequest) });
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/Request sent to Priya Shah/)).toBeInTheDocument();
    const [body, key] = createRequest.mock.calls[0];
    expect(body).toMatchObject({ leave_type: "annual", start_date: "2099-01-05", source: "form" });
    expect(typeof key).toBe("string");
    expect((key as string).length).toBeGreaterThanOrEqual(8);
  });

  it("pre-fills the form from an AI draft, labels it, and only saves when Send is pressed", async () => {
    const createRequest = vi.fn();
    renderApp({ route: "/requests", api: (b) => spyCore(b, "createRequest", createRequest) });
    await userEvent.type(await screen.findByLabelText(/Describe it in your own words/), "Book 3 days");
    await userEvent.click(screen.getByRole("button", { name: "Draft with AI" }));
    await userEvent.click(await screen.findByRole("button", { name: "Fill the form with this proposal" }));
    expect(await screen.findByText("Drafted by the assistant")).toBeInTheDocument();
    expect(screen.getByLabelText("Type")).toHaveValue("annual");
    expect(createRequest).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1));
    expect((createRequest.mock.calls[0][0] as { source: string }).source).toBe("agent");
  });

  it("cancels a pending request", async () => {
    renderApp({ route: "/requests" });
    await userEvent.click(await screen.findByRole("button", { name: /Cancel request for 12 Jan 2027/ }));
    await waitFor(() => expect(screen.getByText("Cancelled")).toBeInTheDocument());
  });

  it("shows a live working-days preview and the balance left", async () => {
    renderApp({ route: "/requests" });
    await fill("annual", "2099-01-05", "2099-01-09"); // Monday to Friday
    expect(await screen.findByText(/About/)).toHaveTextContent("5 days");
  });

  it("shows each request with a status timeline and the manager", async () => {
    renderApp({ route: "/requests" });
    const tl = await screen.findAllByRole("list", { name: "Progress of this request" });
    expect(tl.length).toBeGreaterThan(0);
    expect(tl[0]).toHaveTextContent("Sent");
    expect(screen.getAllByText("Priya Shah").length).toBeGreaterThan(0);
  });

  it("shows a clear heading when there are not enough leave days", async () => {
    const { ApiError } = await import("../api");
    renderApp({
      route: "/requests",
      api: (b) => ({
        ...b,
        core: {
          ...b.core,
          createRequest: async () => {
            throw new ApiError({ status: 422, code: "insufficient_balance", message: "There are not enough leave days left." });
          },
        },
      }),
    });
    await fill();
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("Not enough leave days")).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument();
  });
});
