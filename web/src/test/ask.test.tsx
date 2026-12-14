import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type AskResponse } from "../api";
import { renderApp } from "./utils";

const ANSWER: AskResponse = {
  request_id: "req-1",
  answer: "You get 25 days of leave [1].",
  refused: false,
  reason: null,
  cited: 1,
  generator: "llm",
  fallback_reason: null,
  sources: [
    { n: 1, document_id: "d1", title: "Leave policy 2026", excerpt: "25 days of paid annual leave.", similarity: 0.8 },
  ],
};

describe("Ask", () => {
  it("shows an answer with a citation that opens the passage", async () => {
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days of leave?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    const cite = await screen.findByRole("button", { name: "Source 1: Leave policy 2026" });
    expect(screen.queryByText("25 days of paid annual leave.")).not.toBeInTheDocument();
    await userEvent.click(cite);
    expect(screen.getByText("25 days of paid annual leave.")).toBeInTheDocument();
  });

  it("shows the page of a PDF passage only when the source has a page", async () => {
    const withPage: AskResponse = { ...ANSWER, sources: [{ ...ANSWER.sources[0], page: 7 }] };
    const { unmount } = renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => withPage } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days of leave?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(await screen.findByRole("button", { name: "Source 1: Leave policy 2026" }));
    expect(screen.getByText(/page 7/)).toBeInTheDocument();
    unmount();

    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days of leave?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(await screen.findByRole("button", { name: "Source 1: Leave policy 2026" }));
    expect(screen.getByText("25 days of paid annual leave.")).toBeInTheDocument();
    expect(screen.queryByText(/page \d/)).not.toBeInTheDocument();
  });

  it("shows a refusal as a result, not an error", async () => {
    renderApp({
      api: (b) => ({
        ...b,
        ai: { ...b.ai, ask: async () => ({ ...ANSWER, answer: "", refused: true, reason: "no_evidence", sources: [] }) },
      }),
    });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the moon made of?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("Not in your documents")).toBeInTheDocument();
    expect(screen.getByText(/I will not guess/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("Stop aborts the request and shows no answer", async () => {
    let seen: AbortSignal | undefined;
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          ask: (_q, o) =>
            new Promise<AskResponse>((_res, rej) => {
              seen = o?.signal;
              o?.signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")));
            }),
        },
      }),
    });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "A slow question");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText("Searching your documents")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(seen?.aborted).toBe(true);
    expect(await screen.findByText(/Stopped/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeInTheDocument();
  });

  it("validates the question length", async () => {
    renderApp();
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "a");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Type at least 2 characters.");
  });

  it("sends the thumbs feedback with the request id", async () => {
    const feedback = vi.fn().mockResolvedValue(undefined);
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER, feedback } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(await screen.findByRole("button", { name: "Yes, helpful" }));
    await waitFor(() => expect(feedback).toHaveBeenCalledWith("req-1", true));
    expect(await screen.findByText("Thanks for the feedback.")).toBeInTheDocument();
  });

  it("keeps chats in Recent: New chat clears the view and a Recent item reopens it", async () => {
    sessionStorage.clear();
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "Leave days in 2026?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("button", { name: "Source 1: Leave policy 2026" });
    const recent = screen.getByRole("list", { name: "Recent" });
    expect(within(recent).getByRole("button", { name: "Leave days in 2026?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(await screen.findByRole("heading", { name: "What do you want to know?" })).toBeInTheDocument();
    expect(screen.getByLabelText("Ask about your documents")).toHaveFocus();
    await userEvent.click(within(recent).getByRole("button", { name: "Leave days in 2026?" }));
    expect(await screen.findByRole("button", { name: "Source 1: Leave policy 2026" })).toBeInTheDocument();
    expect(sessionStorage.getItem("atlas-chats:u-sam")).toContain("Leave days in 2026?");
  });

  it("forgets the chats kept for the tab on sign-out", async () => {
    sessionStorage.setItem("atlas-chats:u-sam", "[]");
    sessionStorage.setItem("atlas-ask-history", "[]");
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(sessionStorage.getItem("atlas-chats:u-sam")).toBeNull();
    expect(sessionStorage.getItem("atlas-ask-history")).toBeNull();
  });

  it("attaches a document to the employee's own department and says when it is ready", async () => {
    const upload = vi.fn();
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          uploadDocument: (i, o) => {
            upload(i);
            return b.ai.uploadDocument(i, o);
          },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Attach a document" }));
    const panel = screen.getByRole("form", { name: "Attach a document" });
    const dept = within(panel).getByLabelText("Department") as HTMLSelectElement;
    expect(Array.from(dept.options).map((o) => o.value)).toEqual(["", "engineering"]);
    expect(within(panel).queryByRole("checkbox")).not.toBeInTheDocument();
    await userEvent.upload(within(panel).getByLabelText("File"), new File(["Team rules."], "team.txt", { type: "text/plain" }));
    await userEvent.type(within(panel).getByLabelText("Title (optional)"), "Team rules");
    await userEvent.click(within(panel).getByRole("button", { name: "Upload" }));
    expect(await screen.findByText(/Team rules is ready\. Questions in this chat now use it\./)).toBeInTheDocument();
    expect(upload.mock.calls[0][0]).toMatchObject({ department: "engineering", title: "Team rules", visibility: "department" });
    expect(screen.getByLabelText("Ask about your documents")).toHaveFocus();
  });

  it("shows an admin every department and the company-wide option", async () => {
    renderApp({ email: "admin@example.com" });
    await userEvent.click(await screen.findByRole("button", { name: "Attach a document" }));
    const panel = screen.getByRole("form", { name: "Attach a document" });
    expect(within(panel).getByRole("checkbox", { name: "Share with the whole company" })).toBeInTheDocument();
    const dept = within(panel).getByLabelText("Department") as HTMLSelectElement;
    expect(Array.from(dept.options).map((o) => o.value)).toEqual(["", "engineering", "people", "legal"]);
  });

  it.each([
    [
      new ApiError({ status: 422, code: "no_text", message: "No text could be read from this file. It may be scanned pages or images." }),
      "No text could be read from this file. It may be scanned pages or images.",
    ],
    [new ApiError({ status: 0, code: "network", message: "Network error" }), "Could not reach Atlas. The server may be waking up; try again in a minute."],
  ])("shows a failed upload in the thread in plain words (%#)", async (err, words) => {
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, uploadDocument: async () => Promise.reject(err) } }) });
    await userEvent.click(await screen.findByRole("button", { name: "Attach a document" }));
    const panel = screen.getByRole("form", { name: "Attach a document" });
    await userEvent.upload(within(panel).getByLabelText("File"), new File(["x"], "scan.pdf", { type: "application/pdf" }));
    await userEvent.click(within(panel).getByRole("button", { name: "Upload" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
  });
});
