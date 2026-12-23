import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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
