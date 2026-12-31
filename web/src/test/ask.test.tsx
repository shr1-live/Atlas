import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { ApiError, type AskResponse, type Meaning } from "../api";
import { talkOpen, talkUser, typedNow, unsentNow } from "../lib/talkState";
import { forgetUnderstood } from "../lib/understand";
import { renderApp } from "./utils";

const ANSWER: AskResponse = {
  request_id: "req-1",
  answer: "Hotels are capped at 150 euros a night [1].",
  refused: false,
  reason: null,
  cited: 1,
  generator: "llm",
  fallback_reason: null,
  sources: [
    { n: 1, document_id: "d1", title: "Travel and expenses policy 2026", excerpt: "Hotels are capped at 150 euros a night.", similarity: 0.8 },
  ],
};

describe("Ask", () => {
  it("shows an answer with a citation that opens the passage", async () => {
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the hotel limit?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    const cite = await screen.findByRole("button", { name: "Source 1: Travel and expenses policy 2026" });
    expect(screen.queryByText("Hotels are capped at 150 euros a night.")).not.toBeInTheDocument();
    await userEvent.click(cite);
    expect(screen.getByText("Hotels are capped at 150 euros a night.")).toBeInTheDocument();
  });

  it("shows the page of a PDF passage only when the source has a page", async () => {
    const withPage: AskResponse = { ...ANSWER, sources: [{ ...ANSWER.sources[0], page: 7 }] };
    const { unmount } = renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => withPage } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the hotel limit?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(await screen.findByRole("button", { name: "Source 1: Travel and expenses policy 2026" }));
    expect(screen.getByText(/page 7/)).toBeInTheDocument();
    unmount();

    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the hotel limit?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(await screen.findByRole("button", { name: "Source 1: Travel and expenses policy 2026" }));
    expect(screen.getByText("Hotels are capped at 150 euros a night.")).toBeInTheDocument();
    expect(screen.queryByText(/page \d/)).not.toBeInTheDocument();
  });

  it("shows a refusal whose answer is null (what the AI service really sends) without crashing the page", async () => {
    renderApp({
      api: (b) => ({
        ...b,
        ai: { ...b.ai, ask: async () => ({ ...ANSWER, answer: null as unknown as string, refused: true, reason: "no_evidence", sources: [] }) },
      }),
    });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the meaning of life?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() => expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument());
    expect(await screen.findByText(/documents do not|could not find|no evidence|not say/i)).toBeInTheDocument();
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

  it("copies the answer with its sources, and says so when the clipboard is blocked", async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("blocked"));
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "How many days?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await userEvent.click(await screen.findByRole("button", { name: "Copy answer" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Sources:\n[1] Travel and expenses policy 2026"));
    expect(await screen.findByText("Copied to the clipboard.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Copied" }));
    expect(await screen.findByText("Could not copy. Select the text instead.")).toBeInTheDocument();
  });

  it("keeps chats in Recent: New chat clears the view and a Recent item reopens it", async () => {
    sessionStorage.clear();
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => ANSWER } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "Hotel limit in 2026?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("button", { name: "Source 1: Travel and expenses policy 2026" });
    const recent = screen.getByRole("list", { name: "Recent" });
    expect(within(recent).getByRole("button", { name: "Hotel limit in 2026?" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New chat" }));
    expect(await screen.findByRole("heading", { name: "What do you want to know?" })).toBeInTheDocument();
    expect(screen.getByLabelText("Ask about your documents")).toHaveFocus();
    await userEvent.click(within(recent).getByRole("button", { name: "Hotel limit in 2026?" }));
    expect(await screen.findByRole("button", { name: "Source 1: Travel and expenses policy 2026" })).toBeInTheDocument();
    expect(sessionStorage.getItem("atlas-chats:u-sam")).toContain("Hotel limit in 2026?");
  });

  it("forgets the chats kept for the tab on sign-out", async () => {
    sessionStorage.setItem("atlas-chats:u-sam", "[]");
    sessionStorage.setItem("atlas-ask-history", "[]");
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Sign out" }));
    expect(sessionStorage.getItem("atlas-chats:u-sam")).toBeNull();
    expect(sessionStorage.getItem("atlas-ask-history")).toBeNull();
  });

  describe("words that were typed, while Atlas still works out what they are", () => {
    const wait = async (meaning: Meaning) => {
      let go = () => {};
      const ready = new Promise<void>((r) => (go = r));
      forgetUnderstood();
      renderApp({ email: "admin@example.com", api: (b) => ({ ...b, ai: { ...b.ai, understand: async () => (await ready, meaning) } }) });
      await userEvent.type(await screen.findByLabelText("Ask about your documents"), "zebra notice period when somebody resigns{Enter}");
      await screen.findByText(/Working out what you want/);
      return () => act(async () => (go(), await new Promise((r) => setTimeout(r, 20))));
    };
    it.each<Meaning>([{ do: "ask" }, { do: "build", title: "X", what: "", from: "", tech: "", server: false }])("are not kept for the next person after signing out: %o", async (meaning) => {
      const answer = await wait(meaning);
      await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await answer();
      expect([unsentNow(), typedNow(), talkOpen(), talkUser()]).toEqual(["", null, false, ""]);
    });
    it("wait in the box when the page was left", async () => {
      const answer = await wait({ do: "ask" });
      await userEvent.click(screen.getByRole("link", { name: "Documents" }));
      await answer();
      await userEvent.click(screen.getByRole("button", { name: "New chat" }));
      expect(await screen.findByLabelText("Ask about your documents")).toHaveValue("zebra notice period when somebody resigns");
    });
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
    await userEvent.upload(await screen.findByLabelText("Choose a document or a picture to attach"), new File(["Team rules."], "Team rules.txt", { type: "text/plain" }));
    expect(await screen.findByText(/Team rules is ready\. Questions in this chat now use it\./)).toBeInTheDocument();
    expect(upload.mock.calls[0][0]).toMatchObject({ department: "engineering", title: "Team rules", visibility: "department" });
    expect(screen.getByLabelText("Ask about your documents")).toHaveFocus();
  });

  it("attaches in one step and says why a wrong file type is refused", async () => {
    const upload = vi.fn();
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, uploadDocument: async (i, o) => (upload(i), b.ai.uploadDocument(i, o)) } }) });
    await userEvent.upload(await screen.findByLabelText("Choose a document or a picture to attach"), new File(["x"], "song.mp3", { type: "audio/mpeg" }), { applyAccept: false });
    expect(await screen.findByText("Choose a .txt, .md, .pdf or .docx file.")).toBeInTheDocument();
    expect(upload).not.toHaveBeenCalled();
  });

  it.each([
    [
      new ApiError({ status: 422, code: "no_text", message: "No text could be read from this file. It may be scanned pages or images." }),
      "No text could be read from this file. It may be scanned pages or images.",
    ],
    [new ApiError({ status: 0, code: "network", message: "Network error" }), "Could not reach Atlas. The server may be waking up; try again in a minute."],
  ])("shows a failed upload in the thread in plain words (%#)", async (err, words) => {
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, uploadDocument: async () => Promise.reject(err) } }) });
    await userEvent.upload(await screen.findByLabelText("Choose a document or a picture to attach"), new File(["x"], "scan.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(words);
  });
});

describe("Message actions like ChatGPT", () => {
  it("regenerates the latest answer in place and lets you edit a question", async () => {
    const ask = vi.fn();
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async (q, o) => (ask(q), b.ai.ask(q, o)) } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "Hotel limit in 2026?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
    await screen.findByRole("article", { name: "Atlas answer" });

    await userEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(2));
    expect(ask).toHaveBeenLastCalledWith("Hotel limit in 2026?");
    await screen.findByRole("article", { name: "Atlas answer" });
    expect(screen.getAllByRole("article", { name: "Atlas answer" })).toHaveLength(1);
    expect(screen.getAllByText("Hotel limit in 2026?", { selector: ".bubble *, .bubble" }).length).toBe(1);

    await userEvent.click(screen.getByRole("button", { name: "Edit question" }));
    await waitFor(() => expect(screen.getByLabelText("Ask about your documents")).toHaveValue("Hotel limit in 2026?"));
  });
});
