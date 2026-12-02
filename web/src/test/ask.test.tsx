import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { AskResponse } from "../api";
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
});
