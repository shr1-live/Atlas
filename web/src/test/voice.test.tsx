import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import type { AskResponse } from "../api";
import { cleanForSpeech, type RecognitionErrorEvent, type RecognitionResultEvent } from "../lib/speech";
import { renderApp } from "./utils";

const ANSWER: AskResponse = {
  request_id: "req-voice",
  answer: "You get **150 euros** a night [1].\n- Ask your manager first [1, 2].",
  refused: false,
  reason: null,
  cited: 1,
  generator: "llm",
  fallback_reason: null,
  sources: [
    { n: 1, document_id: "d1", title: "Travel and expenses policy 2026", excerpt: "Hotels are capped at 150 euros a night.", similarity: 0.8 },
  ],
};

/** A stand-in for the browser's SpeechRecognition that the test drives by hand. */
class FakeRecognition {
  static last: FakeRecognition | null = null;
  continuous = true;
  interimResults = false;
  lang = "";
  onresult: ((e: RecognitionResultEvent) => void) | null = null;
  onerror: ((e: RecognitionErrorEvent) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() {
    FakeRecognition.last = this;
  }
  hear(...parts: { text: string; final: boolean }[]) {
    const results = parts.map((p) => Object.assign([{ transcript: p.text }], { isFinal: p.final }));
    act(() => this.onresult?.({ resultIndex: 0, results }));
  }
}

type W = Record<string, unknown>;
const w = window as unknown as W;

function setRecognition(on: boolean) {
  if (on) w.SpeechRecognition = FakeRecognition;
  else delete w.SpeechRecognition;
  delete w.webkitSpeechRecognition;
}

class FakeUtterance {
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  lang = "";
  constructor(public text: string) {}
}

function setSynthesis() {
  const synth = { speak: vi.fn(), cancel: vi.fn() };
  Object.defineProperty(window, "speechSynthesis", { configurable: true, writable: true, value: synth });
  w.SpeechSynthesisUtterance = FakeUtterance;
  return synth;
}

afterEach(() => {
  setRecognition(false);
  delete w.speechSynthesis;
  delete w.SpeechSynthesisUtterance;
  FakeRecognition.last = null;
});

describe("Dictation", () => {
  it("adds what was heard to the question and shows the listening state", async () => {
    setRecognition(true);
    renderApp();
    const box = await screen.findByLabelText("Ask about your documents");
    await userEvent.type(box, "Hotel:");
    const mic = screen.getByRole("button", { name: "Dictate" });
    expect(mic).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(mic);

    const rec = FakeRecognition.last!;
    expect(rec.start).toHaveBeenCalled();
    expect(rec.continuous).toBe(false);
    expect(rec.interimResults).toBe(true);
    const stop = screen.getByRole("button", { name: "Stop dictation" });
    expect(stop).toHaveAttribute("aria-pressed", "true");

    rec.hear({ text: "how many", final: false });
    expect(box).toHaveValue("Hotel: how many");
    rec.hear({ text: "how many days", final: true });
    expect(box).toHaveValue("Hotel: how many days");

    await userEvent.click(stop);
    expect(rec.stop).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Dictate" })).toHaveAttribute("aria-pressed", "false");
  });

  it("explains a blocked microphone in plain words", async () => {
    setRecognition(true);
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    act(() => FakeRecognition.last!.onerror?.({ error: "not-allowed" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/cannot use the microphone/);
    expect(screen.getByRole("button", { name: "Dictate" })).toHaveAttribute("aria-pressed", "false");
  });

  it("says when no speech was heard", async () => {
    setRecognition(true);
    renderApp();
    await userEvent.click(await screen.findByRole("button", { name: "Dictate" }));
    act(() => FakeRecognition.last!.onerror?.({ error: "no-speech" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/No speech was heard/);
  });

  it("has no microphone button when the browser cannot dictate", async () => {
    renderApp();
    await screen.findByLabelText("Ask about your documents");
    expect(screen.queryByRole("button", { name: "Dictate" })).not.toBeInTheDocument();
  });
});

describe("Read aloud", () => {
  async function ask(resp: AskResponse) {
    renderApp({ api: (b) => ({ ...b, ai: { ...b.ai, ask: async () => resp } }) });
    await userEvent.type(await screen.findByLabelText("Ask about your documents"), "What is the hotel limit?");
    await userEvent.click(screen.getByRole("button", { name: "Ask" }));
  }

  it("reads the answer without citation marks and stops on request", async () => {
    const synth = setSynthesis();
    await ask(ANSWER);
    const read = await screen.findByRole("button", { name: "Read aloud" });
    expect(read).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(read);

    expect(synth.speak).toHaveBeenCalledTimes(1);
    const said = (synth.speak.mock.calls[0][0] as FakeUtterance).text;
    expect(said).toBe("You get 150 euros a night. Ask your manager first.");
    const stop = screen.getByRole("button", { name: "Stop reading" });
    expect(stop).toHaveAttribute("aria-pressed", "true");

    synth.cancel.mockClear();
    await userEvent.click(stop);
    expect(synth.cancel).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Read aloud" })).toHaveAttribute("aria-pressed", "false");
  });

  it("goes back to Read aloud when the reading ends", async () => {
    const synth = setSynthesis();
    await ask(ANSWER);
    await userEvent.click(await screen.findByRole("button", { name: "Read aloud" }));
    act(() => (synth.speak.mock.calls[0][0] as FakeUtterance).onend?.());
    expect(screen.getByRole("button", { name: "Read aloud" })).toBeInTheDocument();
  });

  it("is not offered on a refusal or without speech support", async () => {
    setSynthesis();
    await ask({ ...ANSWER, answer: "", refused: true, reason: "no_evidence", sources: [] });
    expect(await screen.findByText("Not in your documents")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Read aloud" })).not.toBeInTheDocument();
  });

  it("is hidden when the browser cannot speak", async () => {
    await ask(ANSWER);
    expect(await screen.findByRole("button", { name: "Copy answer" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Read aloud" })).not.toBeInTheDocument();
  });
});

describe("cleanForSpeech", () => {
  it("removes citations, bold marks, bullets and headings", () => {
    expect(cleanForSpeech("## Hotel\n* **Paid** hotel [2]\n1. First [1-3]")).toBe("Hotel. Paid hotel. 1. First.");
  });
});
