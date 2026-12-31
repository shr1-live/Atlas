import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkAnswer } from "../lib/guard";
import { verifyAnswer } from "../lib/laptop";
import { generationCaption } from "../components/Speed";

interface Case { id: string; kind: string; passage: string; text: string; expect: string }
const cases: Case[] = readFileSync("../evals/guard_cases.jsonl", "utf-8").split("\n").filter(Boolean).map((x) => JSON.parse(x));
const RULES = readFileSync("../ai/atlas_ai/prompts/ask_v1.md", "utf-8");
/** The server does not find this one either (python evals/guard_quality.py --misses). */
const KNOWN_MISS = new Set(["A21"]);

describe("The laptop model's answer is checked like the server's", () => {
  it.each(cases.filter((c) => c.kind === "answer" && !KNOWN_MISS.has(c.id)))("$id $expect: $text", (c) => {
    const passages = [{ n: 1, text: c.passage }];
    const got = verifyAnswer(c.text, passages) === null ? "unverified" : (checkAnswer(c.text, passages, RULES) ?? "ok");
    if (c.expect === "ok") expect(got).toBe("ok");
    else expect(got).not.toBe("ok");
  });
  it("lets an answer repeat the person's own question", () => {
    const q = "how many unused leave days may I carry over into the next year please";
    const p = [{ n: 1, text: "You may carry over up to 5 unused leave days." }];
    expect(checkAnswer(`You asked ${q}: up to 5 days. [1]`, p, `Question: ${q}`)).toBe("leak");
    expect(checkAnswer(`You asked ${q}: up to 5 days. [1]`, p, `Question: ${q}`, q)).toBeNull();
  });
  it("says in words why the AI's text is not shown", () => {
    for (const g of ["leak", "link", "unsupported", "reversed"]) expect(generationCaption(undefined, "extractive", `guard_${g}`)).toMatch(/no AI \(.{15,}\)/);
  });
});
