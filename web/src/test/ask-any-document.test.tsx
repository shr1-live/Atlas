import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, createMockApi, mockWantsSummary, type AskOptions, type AskResponse } from "../api";
import { canAsk } from "../lib/askable";
import { renderApp } from "./utils";

// Regression for the owner report 2026-12-10: after uploading "Friday", "What is this document about ... give brief"
// was refused with "Not in your documents". Atlas must work for any document, not only leave.
const OWNER_Q = "What is this document about what it tells give brief about this";

const REFUSED: AskResponse = {
  request_id: "req-r",
  answer: "",
  refused: true,
  reason: "no_evidence",
  cited: 0,
  generator: "extractive",
  fallback_reason: null,
  sources: [],
};

async function ask(text: string) {
  await userEvent.type(await screen.findByLabelText("Ask about your documents"), text);
  await userEvent.click(screen.getByRole("button", { name: "Ask" }));
}

describe("Ask about any document", () => {
  beforeEach(() => sessionStorage.clear());

  it("after an upload, the next question in that chat is about the uploaded document", async () => {
    const seen = vi.fn();
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          // jsdom cannot read an uploaded File's text, so the mock has none to answer from: reply as the service would.
          ask: async (q: string, o?: AskOptions): Promise<AskResponse> => {
            seen(q, o?.documentId);
            return {
              ...REFUSED,
              refused: false,
              reason: null,
              answer: "Every Friday the platform team freezes deployments at 14:00. [1]",
              cited: 1,
              sources: [{ n: 1, document_id: o?.documentId ?? "", title: "Friday", excerpt: "Every Friday ...", similarity: null }],
            };
          },
        },
      }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Attach a document" }));
    const panel = screen.getByRole("form", { name: "Attach a document" });
    const text = "Every Friday the platform team freezes deployments at 14:00.\n\nOpen incidents go to the weekend rota.";
    await userEvent.upload(within(panel).getByLabelText("File"), new File([text], "friday.md", { type: "text/markdown" }));
    await userEvent.type(within(panel).getByLabelText("Title (optional)"), "Friday");
    await userEvent.click(within(panel).getByRole("button", { name: "Upload" }));
    await screen.findByText(/Friday is ready/);
    await waitFor(() => expect((screen.getByLabelText("Search in") as HTMLSelectElement).selectedOptions[0].text).toBe("Friday"));

    await ask(OWNER_Q);
    const answer = await screen.findByRole("article", { name: "Atlas answer" });
    expect(within(answer).queryByText("Not in your documents")).not.toBeInTheDocument();
    expect(within(answer).getByText(/freezes deployments at 14:00/)).toBeInTheDocument();
    expect(seen).toHaveBeenCalledWith(OWNER_Q, expect.stringMatching(/^doc-/));
  });

  it("a summary with no document named asks which document", async () => {
    renderApp();
    await ask("Give me a summary");
    expect(await screen.findByText("Which document?")).toBeInTheDocument();
    expect(screen.getByText("Which document do you mean?")).toBeInTheDocument();
    expect(screen.queryByText(/I will not guess/)).not.toBeInTheDocument();
  });

  it("suggests questions from the documents the person can read, not fixed leave questions", async () => {
    renderApp();
    expect(await screen.findByRole("button", { name: "Summarise Contractor handbook" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /annual leave/ })).not.toBeInTheDocument();
    // A flagged document is never offered.
    expect(screen.queryByRole("option", { name: "Expenses guide" })).not.toBeInTheDocument();
  });

  it("Search in sends the chosen document with the question", async () => {
    const seen = vi.fn().mockResolvedValue(REFUSED);
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: (q: string, o?: AskOptions) => seen(q, o?.documentId) } }) });
    await screen.findByRole("option", { name: "Contractor handbook" });
    await userEvent.selectOptions(screen.getByLabelText("Search in"), "Contractor handbook");
    await ask("When are invoices paid?");
    await waitFor(() => expect(seen).toHaveBeenCalledWith("When are invoices paid?", "doc-3"));
    expect(await screen.findByText(/choose one document in the Search in box/)).toBeInTheDocument();
  });

  it("opens from Ask about this with that document chosen", async () => {
    renderApp({ route: "/ask?doc=doc-3" });
    await waitFor(() =>
      expect((screen.getByLabelText("Search in") as HTMLSelectElement).selectedOptions[0].text).toBe("Contractor handbook"),
    );
  });

  it("with a document chosen, suggestions are about that document only", async () => {
    renderApp({ route: "/ask?doc=doc-3" });
    expect(await screen.findByRole("button", { name: "Summarise this document" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Summarise Leave policy 2026" })).not.toBeInTheDocument();
  });

  it("an unknown ?doc= says so instead of silently opening All documents", async () => {
    renderApp({ route: "/ask?doc=doc-999" });
    expect(await screen.findByText(/That document cannot be asked about here/)).toBeInTheDocument();
  });

  it("a removed document is dropped from the chat after a 404, with a note", async () => {
    renderApp({
      api: (b) => ({
        ...b,
        ai: {
          ...b.ai,
          ask: async (_q: string, o?: AskOptions) => {
            if (o?.documentId) throw new ApiError({ status: 404, code: "not_found", message: "Document not found." });
            return REFUSED;
          },
        },
      }),
    });
    await screen.findByRole("option", { name: "Contractor handbook" });
    await userEvent.selectOptions(screen.getByLabelText("Search in"), "Contractor handbook");
    await ask("When are invoices paid?");
    expect(await screen.findByText(/Contractor handbook is no longer available/)).toBeInTheDocument();
    expect((screen.getByLabelText("Search in") as HTMLSelectElement).value).toBe("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("the Documents page links each ready document to Ask", async () => {
    renderApp({ route: "/documents" });
    const link = await screen.findByRole("link", { name: "Ask about Contractor handbook" });
    expect(link).toHaveAttribute("href", "/ask?doc=doc-3");
  });
});

describe("mock ask (local demo mode) answers any topic", () => {
  const api = () => createMockApi(() => "sam@example.com", 0);

  it("answers a non-leave question from document text", async () => {
    const r = await api().ai.ask("When are contractor invoices paid?");
    expect(r.refused).toBe(false);
    expect(r.sources[0].title).toBe("Contractor handbook");
  });

  it("summarises a document named in the question", async () => {
    const r = await api().ai.ask("Summarise the contractor handbook");
    expect(r.refused).toBe(false);
    expect(r.answer).toContain("[1]");
    expect(r.sources.every((s) => s.document_id === "doc-3" && s.similarity === null)).toBe(true);
  });

  it("refuses what no document says, and 404s a document the person cannot read", async () => {
    expect((await api().ai.ask("What is the moon made of?")).reason).toBe("no_evidence");
    await expect(api().ai.ask("Summarise this", { documentId: "doc-2" })).rejects.toMatchObject({ status: 404 });
  });

  it.each([
    [OWNER_Q, true],
    ["Summarise this document", true],
    ["What does the travel policy say about hotels?", false],
    ["How many leave days do I get?", false],
    ["Can I brief my manager by email?", false],
    ["Who should I talk to about it?", false],
    ["Is there an overview of hotel limits?", false],
    ["What are the key points for booking hotels?", false],
    ["Describe this document", true],
  ])("detects a summary request: %s", (q, want) => {
    expect(mockWantsSummary(q)).toBe(want);
  });
});

describe("canAsk (same rule as the AI service)", () => {
  const me = { departments: [{ id: "1", slug: "it", name: "IT" }] };
  it.each([
    [{ visibility: "org", department: "hr" }, true],
    [{ visibility: "department", department: "it" }, true],
    // An admin can upload into hr, but cannot ask about an hr-only document from "it".
    [{ visibility: "department", department: "hr" }, false],
  ] as const)("%o -> %s", (d, want) => {
    expect(canAsk(me, d)).toBe(want);
  });
});
