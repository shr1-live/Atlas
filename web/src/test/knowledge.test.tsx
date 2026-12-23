import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type Api, type AskResponse } from "../api";
import { renderApp } from "./utils";

const base: AskResponse = { request_id: "r1", answer: "The permit costs 6 euros [1].", refused: false, reason: null, cited: 1, generator: "llm", fallback_reason: null, sources: [{ n: 1, document_id: "d", title: "Parking rules", excerpt: "The permit costs 6 euros.", similarity: 0.8 }] };
const answers = (resp: Partial<AskResponse>, ai: Partial<Api["ai"]> = {}) => (api: Api): Api => ({ ...api, ai: { ...api.ai, ask: async () => ({ ...base, ...resp }), ...ai } });
async function ask(q = "What does a permit cost?") {
  const box = await screen.findByLabelText("Ask about your documents");
  await userEvent.type(box, `${q}{enter}`);
}
const refused: Partial<AskResponse> = { refused: true, answer: "", reason: "no_evidence", sources: [], cited: 0 };

describe("Ask for a missing topic", () => {
  it("keeps a refused question only after the button is pressed", async () => {
    const addGap = vi.fn(async () => {});
    renderApp({ api: answers(refused, { addGap }) });
    await ask("Is there a dress code?");
    const btn = await screen.findByRole("button", { name: "Ask for this to be added" });
    expect(addGap).not.toHaveBeenCalled();
    await userEvent.click(btn);
    expect(addGap).toHaveBeenCalledWith("Is there a dress code?");
    expect(await screen.findByText(/not your name/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ask for this to be added" })).toBeNull();
  });

  it("says so when it could not be sent, and lets the person try again", async () => {
    renderApp({ api: answers(refused, { addGap: async () => Promise.reject(new Error("x")) }) });
    await ask();
    await userEvent.click(await screen.findByRole("button", { name: "Ask for this to be added" }));
    expect(await screen.findByText(/Could not send\. Try again in a minute/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask for this to be added" })).toBeEnabled();
  });

  it("says what is wrong when waiting will not help", async () => {
    const gone = new ApiError({ status: 503, code: "gaps_not_ready", message: "The list of missing topics is not set up yet." });
    renderApp({ api: answers(refused, { addGap: async () => Promise.reject(gone) }) });
    await ask();
    await userEvent.click(await screen.findByRole("button", { name: "Ask for this to be added" }));
    expect(await screen.findByText("The list of missing topics is not set up yet.")).toBeInTheDocument();
  });

  it.each(["unsafe_input", "other_person", "pick_document"])("does not offer it for a %s refusal", async (reason) => {
    renderApp({ api: answers({ ...refused, reason }) });
    await ask();
    await screen.findByRole("article", { name: "Atlas answer" });
    expect(screen.queryByRole("button", { name: "Ask for this to be added" })).toBeNull();
  });
});

describe("Checked documents", () => {
  it("warns when a document behind the answer is past its review day", async () => {
    renderApp({ api: answers({ sources: [{ ...base.sources[0], review: "overdue" }] }) });
    await ask();
    expect(await screen.findByText(/past its review day\. Check with its owner/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Parking rules.*past its review day/ })).toBeInTheDocument();
  });

  it("marks a checked source and shows no warning", async () => {
    renderApp({ api: answers({ sources: [{ ...base.sources[0], review: "verified" }] }) });
    await ask();
    expect(await screen.findByRole("button", { name: /Parking rules.*checked/ })).toBeInTheDocument();
    expect(screen.queryByText(/Check with its owner/)).toBeNull();
  });

  it("shows owner, check day and an overdue review in the list", async () => {
    renderApp({ email: "admin@example.com", route: "/documents" });
    const list = await screen.findByRole("list", { name: "Documents" });
    expect(within(list).getByText("Owner: Finance team")).toBeInTheDocument();
    expect(within(list).getByText("Checked 1 Dec 2026")).toBeInTheDocument();
    expect(within(list).getByText("Review was due 30 Nov 2026")).toBeInTheDocument();
  });

  it("lets an admin save a review, but not with a past day and a confirmation", async () => {
    const reviewDocument = vi.fn();
    renderApp({ email: "admin@example.com", route: "/documents", api: (a) => ({ ...a, ai: { ...a.ai, reviewDocument: (...x) => { reviewDocument(...x); return a.ai.reviewDocument(...x); } } }) });
    await userEvent.click(await screen.findByRole("button", { name: "Review Contractor handbook" }));
    const form = screen.getByRole("form", { name: "Review Contractor handbook" });
    expect(within(form).getByLabelText("Owner")).toHaveValue("Legal team");
    await userEvent.click(within(form).getByRole("checkbox"));
    expect(within(form).getByRole("alert")).toHaveTextContent("Choose today or a later day.");
    await userEvent.click(within(form).getByRole("button", { name: "Save review" }));
    expect(reviewDocument).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText("Check again by"), { target: { value: "2099-01-31" } });
    await userEvent.click(within(form).getByRole("button", { name: "Save review" }));
    expect(reviewDocument).toHaveBeenCalledWith("doc-3", { owner: "Legal team", review_by: "2099-01-31", confirm: true });
    expect(await screen.findByText("Saved the review of Contractor handbook.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Review was due/)).toBeNull());
    expect(screen.getByRole("button", { name: "Review Contractor handbook" })).toHaveFocus();
  });

  it("has no Review button for an employee", async () => {
    renderApp({ email: "sam@example.com", route: "/documents" });
    await screen.findByRole("list", { name: "Documents" });
    expect(screen.queryByRole("button", { name: /^Review / })).toBeNull();
  });
});

describe("Searching again in other words", () => {
  it("shows the other wordings", async () => {
    renderApp({ api: answers({ searches: [{ query: "parking permit price", found: true }], reworded: true }) });
    await ask();
    const trail = await screen.findByRole("list", { name: "Atlas searched again in other words" });
    expect(trail).toHaveTextContent("parking permit price");
  });

  it("shows no success tick when the answer is still a refusal", async () => {
    renderApp({ api: answers({ ...refused, searches: [{ query: "parking permit price", found: true }], reworded: true }) });
    await ask();
    const trail = await screen.findByRole("list", { name: "Atlas searched again in other words" });
    expect(trail).toHaveTextContent("parking permit price");
    expect(trail).not.toHaveTextContent("found");
    expect(trail.querySelector("svg")).toBeNull();
  });
});

describe("Missing topics page", () => {
  it("lists the most asked first and moves a covered one down", async () => {
    renderApp({ email: "admin@example.com", route: "/admin/gaps" });
    const open = await screen.findByRole("list", { name: "Open topics" });
    expect(within(open).getAllByRole("listitem")[0]).toHaveTextContent("dog to the office?4 people asked");
    await userEvent.click(within(open).getByRole("button", { name: /Mark as covered: Can I bring my dog/ }));
    const covered = await screen.findByRole("list", { name: "Covered topics" });
    await waitFor(() => expect(covered).toHaveTextContent("Can I bring my dog"));
    await userEvent.click(within(covered).getByRole("button", { name: /Delete: Can I bring my dog/ }));
    await waitFor(() => expect(screen.queryByText(/bring my dog/)).toBeNull());
  });

  it("is for admins only", async () => {
    renderApp({ email: "sam@example.com", route: "/admin/gaps" });
    expect(await screen.findByText(/Missing topics are for admins/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Missing topics" })).toBeNull();
  });
});
