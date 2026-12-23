import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseBlocks } from "../components/AnswerText";
import { markEvidence, sentencesOf } from "../lib/evidence";
import { renderApp } from "./utils";

const hits = (e: string, a: string, n = 1) => markEvidence(e, a, n).filter((p) => p.hit).map((p) => p.text.trim());

describe("evidence highlighting", () => {
  const passage = "Staff get 25 leave days. Carry over is 5 days until March. Ask your manager first.";
  it("marks only the sentence the answer rests on", () => {
    expect(hits(passage, "You can carry over 5 days until March [1].")).toEqual(["Carry over is 5 days until March."]);
  });
  it("marks nothing for a claim that cites another source, or shares too little", () => {
    expect(hits(passage, "Carry over is 5 days until March [2].")).toEqual([]);
    expect(hits(passage, "Parking costs 40 euros [1].")).toEqual([]);
    expect(hits("", "Anything [1].")).toEqual([]);
  });
  it("reads the usual ending [1]. and does not take the next source's claim", () => {
    const p = "Taxi rides are paid up to 30 euros. Train tickets are booked in second class. Book flights 14 days ahead.";
    expect(hits(p, "Taxi rides are paid up to 30 euros [1]. Train tickets are second class [1]. Book flights 14 days ahead [1].")).toHaveLength(3);
    expect(hits(p, "Taxi rides are paid up to 30 euros [1]. Train tickets are booked in second class [2].")).toEqual(["Taxi rides are paid up to 30 euros."]);
  });
  it("never changes the passage text", () => {
    for (const t of [passage, "No full stop", "One.\n\nTwo?  Three! e.g. this one", "  ", "Ünïcode Ä. Ö."])
      expect(markEvidence(t, "x [1]", 1).map((p) => p.text).join("")).toBe(sentencesOf(t).join(""));
    expect(sentencesOf(passage).join("")).toBe(passage);
  });
});

describe("answers with several parts", () => {
  it("keeps each part's bullets under its own heading", () => {
    expect(parseBlocks("Travel:\n- a [1]\n\nLaptops:\n- b [2]").map((b) => b.kind)).toEqual(["p", "ul", "p", "ul"]);
  });
  it("shows what was searched, both sources, and names the part with no evidence", async () => {
    const user = userEvent.setup();
    renderApp({ email: "admin@example.com" });
    await user.type(await screen.findByRole("textbox", { name: /Ask about your documents/ }), "Compare contractor invoices and spaceship fuel{Enter}");
    const trail = await screen.findByRole("list", { name: "Searches for this question" }, { timeout: 5000 });
    expect(within(trail).getByText(/spaceship fuel/)).toHaveTextContent("nothing found");
    const src = await screen.findByRole("list", { name: "Sources" }, { timeout: 5000 });
    const chip = within(src).getAllByRole("button")[0];
    expect(chip).toHaveAttribute("aria-expanded", "false");
    await user.click(chip);
    expect(within(src).getByText(/Contractor invoices are paid/).tagName).toBe("MARK");
  });
});

describe("sources beside the answer on a wide screen", () => {
  afterEach(() => vi.unstubAllGlobals());
  const wide = () =>
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("min-width: 1200px"), media: q, addEventListener() {}, removeEventListener() {} }));
  const answer = (excerpt: string) => ({
    request_id: "r1", answer: "Taxi rides are paid up to 30 euros [1].", refused: false, reason: null, cited: 1,
    generator: "extractive" as const, fallback_reason: null,
    sources: [{ n: 1, document_id: "d", title: "Taxi policy", excerpt, similarity: 0.9 }],
  });
  const askWith = async (excerpt: string) => {
    wide();
    const user = userEvent.setup();
    renderApp({ email: "sam@example.com", api: (b) => ({ ...b, ai: { ...b.ai, askStream: async () => answer(excerpt) } }) });
    await user.type(await screen.findByRole("textbox", { name: /Ask about your documents/ }), "Taxi rides?{Enter}");
    return within(await screen.findByRole("list", { name: "Sources" }, { timeout: 5000 })).getByRole("button");
  };
  it("opens the first source at once", async () => {
    expect(await askWith("Taxi rides are paid up to 30 euros.")).toHaveAttribute("aria-expanded", "true");
  });
  it("keeps a source without text (a saved chat) closed, and says why when it is opened", async () => {
    const chip = await askWith("");
    expect(chip).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(chip);
    expect(screen.getByText(/Saved chats do not keep the source text/)).toBeInTheDocument();
  });
});
