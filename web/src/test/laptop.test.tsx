import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, type Api, type AskContext, type AskResponse, type LocalGenEvent, type LocalHealth } from "../api";
import { cutAtSentence, verifyAnswer } from "../lib/laptop";
import { saveLocalConfig } from "../lib/localAgent";
import { resetAutoStart } from "../pages/Ask";
import { renderApp } from "./utils";

const CTX: AskContext = {
  request_id: "ctx-1",
  refused: false,
  system: "sys",
  prompt: "the prompt",
  sources: [
    { n: 1, document_id: "d1", title: "Travel policy", excerpt: "Hotels are capped at 150 euros a night.", similarity: 0.9 },
    { n: 2, document_id: "d1", title: "Travel policy", excerpt: "Receipts are needed within 90 days.", similarity: 0.8 },
  ],
  passages: [
    { n: 1, text: "Hotels are capped at 150 euros a night." },
    { n: 2, text: "Receipts are needed within 90 days." },
  ],
  max_chars: 1000,
};
const QUOTED: AskResponse = {
  request_id: "ext-1",
  answer: "Hotels are capped at 150 euros a night. [1]",
  refused: false,
  reason: null,
  cited: 1,
  generator: "extractive",
  fallback_reason: null,
  sources: [{ n: 1, document_id: "d1", title: "Travel policy", excerpt: "Hotels are capped at 150 euros a night.", similarity: 0.9 }],
};
const health = (ollama: Partial<LocalHealth["engines"][number]>): LocalHealth => ({
  ok: true,
  version: "1",
  offline: false,
  token_ok: true,
  engines: [{ id: "ollama", available: false, installed: true, ...ollama }],
});
const READY = health({ available: true, models: ["qwen2.5:7b-instruct"], model: "qwen2.5:7b-instruct" });
const DONE = (text: string): LocalGenEvent => ({ type: "done", text, tokens_out: 9, tokens_per_s: 41.6, model: "qwen2.5:7b-instruct", seconds: 2 });

interface Setup {
  h?: LocalHealth;
  gen?: (emit: (e: LocalGenEvent) => void, signal?: AbortSignal) => Promise<void>;
  start?: () => Promise<{ available: boolean; models: string[]; started: boolean; hint: string | null }>;
  ask?: ReturnType<typeof vi.fn>;
  feedback?: ReturnType<typeof vi.fn>;
}
function setup(o: Setup = {}) {
  const ask = o.ask ?? vi.fn().mockResolvedValue(QUOTED);
  const feedback = o.feedback ?? vi.fn().mockResolvedValue(undefined);
  const generate = vi.fn(async (_b: unknown, onEvent: (e: LocalGenEvent) => void, c?: { signal?: AbortSignal }) => {
    await (o.gen ?? (async (emit) => emit(DONE("Hotels are capped at 150 euros [1]."))))(onEvent, c?.signal);
  });
  const ollamaStart = vi.fn(o.start ?? (async () => ({ available: true, models: ["m"], started: true, hint: null })));
  const askContext = vi.fn(async () => CTX);
  const view = renderApp({
    api: (b: Api): Api => ({
      ...b,
      ai: { ...b.ai, ask: ask as never, askContext, feedback: feedback as never, askStream: (q, op) => (ask as never as Api["ai"]["ask"])(q, op) },
      local: { ...b.local!, health: async () => o.h ?? READY, generate: generate as never, ollamaStart },
    }),
  });
  return { ...view, ask, feedback, generate, ollamaStart, askContext };
}
const model = () => screen.findByLabelText("Model");
const optionText = async (re: RegExp) => within(await model()).getByRole("option", { name: re });
async function pickLaptop() {
  const sel = await model();
  await waitFor(() => expect(within(sel).getByRole("option", { name: /Laptop model/ })).not.toBeDisabled());
  await userEvent.selectOptions(sel, "laptop");
}
async function askIt(q = "How many days?") {
  await userEvent.type(screen.getByLabelText("Ask about your documents"), q);
  await userEvent.click(screen.getByRole("button", { name: "Ask" }));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetAutoStart();
  saveLocalConfig("http://127.0.0.1:8787", "secret-token-123");
});
afterEach(() => vi.restoreAllMocks());

describe("verifyAnswer and cutAtSentence (port of the server rules)", () => {
  const P = [
    { n: 1, text: "You get 1,500 days. Call 12." },
    { n: 2, text: "Plain." },
  ];
  it("needs a real citation, ignores commas in numbers, and checks numbers against cited passages only", () => {
    expect(verifyAnswer("It is 1500 [1].", P)).toEqual([1]);
    expect(verifyAnswer("No cite.", P)).toBeNull();
    expect(verifyAnswer("Bad [3].", P)).toBeNull();
    expect(verifyAnswer("It is 12 [2].", P)).toBeNull();
    expect(verifyAnswer("It is 12 [2] and [1].", P)).toEqual([1, 2]);
  });
  it("cuts at the last sentence end before the limit", () => {
    expect(cutAtSentence("One. Two [1]. Three four.", 15)).toBe("One. Two [1].");
    expect(cutAtSentence("Short.", 50)).toBe("Short.");
    expect(cutAtSentence("abcdefghij", 4)).toBe("abcd");
  });
});

describe("Laptop model in the Model menu", () => {
  it("never says not set up on this server, and hides the hosted ollama entry", async () => {
    setup();
    const sel = await model();
    await waitFor(() => expect(within(sel).getAllByRole("option").length).toBe(5));
    expect(within(sel).queryByText(/not set up on this server/)).toBeNull();
    expect(within(sel).getAllByRole("option", { name: /Laptop model/ })).toHaveLength(1);
  });
  it("is ready when the agent says Ollama is available", async () => {
    setup();
    expect(await optionText(/Laptop model \(Ollama\) \(qwen2\.5:7b-instruct\)$/)).not.toBeDisabled();
  });
  it("says what is missing for each state", async () => {
    sessionStorage.clear();
    localStorage.clear(); // no agent
    const a = setup();
    expect(await optionText(/needs the local agent \(Settings > Local agent\)/)).toBeDisabled();
    a.unmount();
    saveLocalConfig("http://127.0.0.1:8787", "t");
    const b = setup({ h: health({ installed: false }) });
    expect(await optionText(/Ollama is not installed/)).toBeDisabled();
    b.unmount();
    const c = setup({ h: health({ available: true, models: [] }) });
    expect(await optionText(/no model installed: run ollama pull qwen2\.5:7b-instruct/)).toBeDisabled();
    c.unmount();
    setup({ h: health({ available: false }) });
    expect(await optionText(/Ollama is installed but not running/)).not.toBeDisabled();
    expect(await screen.findByRole("button", { name: "Start Ollama" })).toBeInTheDocument();
  });
  it("is blocked offline because retrieval needs the hosted service", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    setup();
    const opt = await optionText(/needs a connection/);
    expect(opt).toBeDisabled();
  });
});

describe("Start Ollama", () => {
  const down = () => ({ h: health({ available: false }) });
  it("shows progress, then selects the laptop model", async () => {
    let release!: () => void;
    const a = setup({
      ...down(),
      start: () => new Promise((r) => (release = () => r({ available: true, models: ["qwen2.5:7b-instruct"], started: true, hint: null }))),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Start Ollama" }));
    expect(await screen.findAllByText("Starting Ollama…")).not.toHaveLength(0);
    await act(async () => release());
    expect(await screen.findByText("Ollama is running.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("laptop"));
    expect(a.ollamaStart).toHaveBeenCalledTimes(1);
  });
  it("shows the hint when it fails", async () => {
    setup({ ...down(), start: async () => ({ available: false, models: [], started: false, hint: "Open the Ollama app, then try again." }) });
    await userEvent.click(await screen.findByRole("button", { name: "Start Ollama" }));
    expect(await screen.findByText("Open the Ollama app, then try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("Model")).not.toHaveValue("laptop");
  });
  it("starts by itself once, the first time the laptop option is picked", async () => {
    const a = setup({ ...down(), start: async () => ({ available: false, models: [], started: false, hint: "nope" }) });
    await pickLaptop();
    await waitFor(() => expect(a.ollamaStart).toHaveBeenCalledTimes(1));
    await screen.findByText("nope");
    await userEvent.selectOptions(screen.getByLabelText("Model"), "");
    await userEvent.selectOptions(screen.getByLabelText("Model"), "laptop");
    expect(a.ollamaStart).toHaveBeenCalledTimes(1);
  });
});

describe("Laptop answer flow", () => {
  const choose = async () => {
    await pickLaptop();
  };
  it("streams grey text with the speed line, then shows the verified answer; thumbs use the context request id", async () => {
    let release!: () => void;
    const a = setup({
      gen: async (emit) => {
        emit({ type: "token", text: "Hotels are capped at 150 euros " });
        emit({ type: "stats", tokens: 5, tokens_per_s: 41.6, model: "qwen2.5:7b-instruct" });
        await new Promise<void>((r) => (release = r));
        emit(DONE("Hotels are capped at 150 euros [1]."));
      },
    });
    await choose();
    await askIt();
    expect(await screen.findByText("42 tokens/s · qwen2.5:7b-instruct · Laptop")).toBeInTheDocument();
    expect(screen.getByText("Checking the sources…")).toBeInTheDocument();
    await act(async () => release());
    const art = await screen.findByRole("article", { name: "Atlas answer" });
    expect(art).toHaveTextContent("Hotels are capped at 150 euros");
    expect(await screen.findByText("Laptop (Ollama) · qwen2.5:7b-instruct · 42 tokens/s · 2.0 s")).toBeInTheDocument();
    expect(a.ask).not.toHaveBeenCalled();
    expect(a.generate.mock.calls[0][0]).toEqual({ system: "sys", prompt: "the prompt", max_tokens: null });
    await userEvent.click(screen.getByRole("button", { name: "Yes, helpful" }));
    await waitFor(() => expect(a.feedback).toHaveBeenCalledWith("ctx-1", true));
  });

  const fellBack = async (a: ReturnType<typeof setup>) => {
    expect(await screen.findByText("The laptop model's answer could not be verified, so this is quoted from your documents.")).toBeInTheDocument();
    expect(a.ask).toHaveBeenCalledTimes(1);
    expect(a.ask.mock.calls[0][1]).toMatchObject({ provider: "extractive" });
    expect(screen.getByText(/Quoted word for word/)).toBeInTheDocument();
  };
  it("falls back to quotes when a citation is missing", async () => {
    const a = setup({ gen: async (emit) => emit(DONE("You get plenty of hotel budget.")) });
    await choose();
    await askIt();
    await fellBack(a);
  });
  it("falls back when a number is not in the cited passage", async () => {
    const a = setup({ gen: async (emit) => emit(DONE("You get 30 days [1].")) });
    await choose();
    await askIt();
    await fellBack(a);
  });
  it("falls back when the agent is unreachable", async () => {
    const a = setup({ gen: async () => Promise.reject(new ApiError({ status: 0, code: "local_unreachable", message: "x" })) });
    await choose();
    await askIt();
    await fellBack(a);
  });
  it("falls back when the agent is busy (429)", async () => {
    const a = setup({ gen: async () => Promise.reject(new ApiError({ status: 429, code: "busy", message: "busy" })) });
    await choose();
    await askIt();
    await fellBack(a);
  });
  it("falls back when generation reports an error", async () => {
    const a = setup({ gen: async (emit) => emit({ type: "error", code: "model", message: "boom" }) });
    await choose();
    await askIt();
    await fellBack(a);
  });
  it("shows REFUSE as Not in your documents, with no quoted fallback", async () => {
    const a = setup({ gen: async (emit) => emit(DONE("  refuse ")) });
    await choose();
    await askIt();
    expect(await screen.findByText("Not in your documents")).toBeInTheDocument();
    expect(a.ask).not.toHaveBeenCalled();
  });
  it("Stop cancels the generation and leaves a Stopped line", async () => {
    let seen: AbortSignal | undefined;
    const a = setup({
      gen: (emit, signal) =>
        new Promise<void>((_r, rej) => {
          seen = signal;
          emit({ type: "token", text: "partial " });
          signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")));
        }),
    });
    await choose();
    await askIt();
    await screen.findByRole("button", { name: "Stop" });
    await waitFor(() => expect(seen).toBeDefined());
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(seen?.aborted).toBe(true);
    expect(await screen.findByText(/Stopped/)).toBeInTheDocument();
    expect(a.ask).not.toHaveBeenCalled();
    expect(screen.queryByText("partial")).toBeNull();
  });
  it("shows a hosted refusal like any refusal and never calls the agent", async () => {
    const a = setup();
    a.askContext.mockResolvedValueOnce({
      request_id: "r", refused: true, reason: "no_evidence", answer: null, sources: [], generator: null, cited: 0, fallback_reason: null,
    });
    await choose();
    await askIt("What is the moon made of?");
    expect(await screen.findByText("Not in your documents")).toBeInTheDocument();
    expect(a.generate).not.toHaveBeenCalled();
  });
  it("remembers the choice for the tab and keeps hosted Auto otherwise", async () => {
    const a = setup();
    await choose();
    expect(sessionStorage.getItem("atlas.provider")).toBe("laptop");
    a.unmount();
    setup();
    await waitFor(() => expect(screen.getByLabelText("Model")).toHaveValue("laptop"));
  });
});
