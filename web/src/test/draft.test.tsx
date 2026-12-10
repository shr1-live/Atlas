import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, createRealApi, type Api, type LeaveDraftResult } from "../api";
import { normalizeHalf } from "../components/DraftWithAi";
import { renderApp, spyCore } from "./utils";

const done = (over: Partial<LeaveDraftResult["proposal"] & object> = {}, extra: Partial<LeaveDraftResult> = {}): LeaveDraftResult => ({
  status: "done",
  key: "k-12345678",
  proposal: {
    leave_type: "annual",
    start_date: "2099-03-02",
    end_date: "2099-03-04",
    half_day: null,
    reason: "",
    working_days: 3,
    warnings: [],
    source: "agent",
    saved: false,
    note: "Drafted by the assistant. Nothing is saved until you press Send.",
    ...over,
  },
  question: null,
  refusal: null,
  injection_suspected: false,
  ...extra,
});

function withDraft(fn: Api["ai"]["leaveDraft"]) {
  return (b: Api): Api => ({ ...b, ai: { ...b.ai, leaveDraft: fn } });
}

async function ask(text = "Book 3 days from 2 March") {
  await userEvent.type(await screen.findByLabelText(/Describe it in your own words/), text);
  await userEvent.click(screen.getByRole("button", { name: "Draft with AI" }));
}

afterEach(() => vi.useRealTimers());

describe("Draft with AI", () => {
  it("calls POST /v1/leave/draft with {text} and, on a second round, the key", async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify(done()), { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    const api = createRealApi("https://core.example.com", "https://ai.example.com", async () => "tok", fetchMock as unknown as typeof fetch);
    await api.ai.leaveDraft("Book 3 days");
    await api.ai.leaveDraft("2 March to 4 March", "abc-12345678");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ai.example.com/v1/leave/draft");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ text: "Book 3 days" });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ text: "2 March to 4 March", key: "abc-12345678" });
    expect(init.headers.Authorization).toBe("Bearer tok");
  });

  it("shows the proposal: dates, working days, balance and warnings", async () => {
    renderApp({
      route: "/requests",
      api: withDraft(async () =>
        done({ warnings: [{ code: "low_balance", message: "You asked for 3 days but have 2 left." }] }),
      ),
    });
    await ask();
    const box = await screen.findByRole("region", { name: "Proposal from the assistant" });
    expect(within(box).getByText("2 Mar 2099 to 4 Mar 2099")).toBeInTheDocument();
    expect(within(box).getByText("3 days")).toBeInTheDocument();
    expect(within(box).getByText(/available/)).toBeInTheDocument();
    expect(within(box).getByRole("list", { name: "Warnings" })).toHaveTextContent("You asked for 3 days but have 2 left.");
  });

  it("fills the normal form from the proposal and never sends it", async () => {
    const createRequest = vi.fn();
    renderApp({
      route: "/requests",
      api: (b) => withDraft(async () => done())(spyCore(b, "createRequest", createRequest)),
    });
    await ask();
    expect(createRequest).not.toHaveBeenCalled();
    expect(screen.getByLabelText("From")).toHaveValue("");
    await userEvent.click(await screen.findByRole("button", { name: "Fill the form with this proposal" }));
    expect(screen.getByLabelText("From")).toHaveValue("2099-03-02");
    expect(screen.getByLabelText("To")).toHaveValue("2099-03-04");
    expect(screen.getByLabelText("Type")).toHaveValue("annual");
    expect(screen.getByText(/Nothing is saved until you press Send request/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(createRequest).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(createRequest).toHaveBeenCalledTimes(1));
    expect((createRequest.mock.calls[0][0] as { source: string }).source).toBe("agent");
  });

  it("shows a loading state and disables the button while drafting", async () => {
    let release: (r: LeaveDraftResult) => void = () => {};
    renderApp({ route: "/requests", api: withDraft(() => new Promise((r) => (release = r))) });
    await ask();
    expect(await screen.findByText("The assistant is drafting your request")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Drafting" })).toBeDisabled();
    release(done());
    expect(await screen.findByRole("region", { name: "Proposal from the assistant" })).toBeInTheDocument();
  });

  it("shows an error with a reference id when the service fails", async () => {
    renderApp({
      route: "/requests",
      api: withDraft(async () => {
        throw new ApiError({ status: 503, code: "core_unavailable", message: "Core did not answer. Try again.", requestId: "req-77" });
      }),
    });
    await ask();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Core did not answer. Try again.");
    expect(alert).toHaveTextContent("Reference: req-77");
    expect(screen.getByRole("button", { name: "Draft with AI" })).toBeEnabled();
  });

  it("shows a refusal as a notice, not as an error, and leaves the form usable", async () => {
    renderApp({
      route: "/requests",
      api: withDraft(async () => ({
        status: "refused",
        key: "k-12345678",
        proposal: null,
        question: null,
        refusal: { code: "in_the_past", message: "The start date is in the past." },
        injection_suspected: false,
      })),
    });
    await ask();
    const note = await screen.findByText(/The start date is in the past\./);
    expect(note.closest("[data-kind=refusal]")).not.toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Fill the form with this proposal" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send request" })).toBeEnabled();
  });

  it("handles 429 with Retry-After: message, disabled button and a countdown", async () => {
    renderApp({
      route: "/requests",
      api: withDraft(async () => {
        throw new ApiError({ status: 429, code: "rate_limited", message: "Slow down", retryAfter: 3 });
      }),
    });
    await ask();
    expect(await screen.findByText(/Wait 3 seconds, then try again/)).toBeInTheDocument();
    const btn = screen.getByRole("button", { name: /Try again in \d s/ });
    expect(btn).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Draft with AI" })).toBeEnabled(), { timeout: 5000 });
  });

  it("asks one follow-up question and sends the key with the answer", async () => {
    const calls: unknown[][] = [];
    renderApp({
      route: "/requests",
      api: withDraft(async (...a) => {
        calls.push(a);
        return calls.length === 1
          ? { status: "needs_input", key: "key-abcdef12", proposal: null, question: "Which dates do you want?", refusal: null, injection_suspected: false }
          : done();
      }),
    });
    await ask("I need leave");
    expect(await screen.findByText("Which dates do you want?")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your answer"), "2 March to 4 March");
    await userEvent.click(screen.getByRole("button", { name: "Draft with AI" }));
    expect(await screen.findByRole("region", { name: "Proposal from the assistant" })).toBeInTheDocument();
    expect(calls[0][1]).toBeUndefined();
    expect(calls[1][0]).toBe("2 March to 4 March");
    expect(calls[1][1]).toBe("key-abcdef12");
  });

  it("mock mode: dates give a proposal; a vague message gets a question and then a refusal", async () => {
    renderApp({ route: "/requests" });
    await ask("I need some time off");
    expect(await screen.findByText(/Which dates do you want/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your answer"), "soon");
    await userEvent.click(screen.getByRole("button", { name: "Draft with AI" }));
    expect(await screen.findByText(/I still need the start and end dates/)).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText(/Describe it in your own words/));
    await userEvent.type(screen.getByLabelText(/Describe it in your own words/), "Book 3 days of leave");
    await userEvent.click(screen.getByRole("button", { name: "Draft with AI" }));
    expect(await screen.findByRole("region", { name: "Proposal from the assistant" })).toBeInTheDocument();
  });

  it("normalizeHalf maps the service value to a form value", () => {
    expect(normalizeHalf("am")).toEqual({ half: "am", unclear: false });
    expect(normalizeHalf("pm")).toEqual({ half: "pm", unclear: false });
    expect(normalizeHalf(true)).toEqual({ half: "am", unclear: true });
    expect(normalizeHalf(false)).toEqual({ half: null, unclear: false });
    expect(normalizeHalf(null)).toEqual({ half: null, unclear: false });
    fireEvent.blur(document.body);
  });
});
