import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerText, markFresh, parseBlocks, useReveal } from "../components/AnswerText";

const SOURCES = [{ n: 1, document_id: "d1", title: "Travel policy", excerpt: "x", similarity: null }];

describe("AnswerText formatting", () => {
  it("splits paragraphs, bullet and numbered lists and headings", () => {
    expect(parseBlocks("Intro line.\n\n## Steps\n1. Ask\n2. Wait\n\n- a\n- b\nEnd.")).toEqual([
      { kind: "p", text: "Intro line." },
      { kind: "h", text: "Steps" },
      { kind: "ol", items: ["Ask", "Wait"], start: 1 },
      { kind: "ul", items: ["a", "b"] },
      { kind: "p", text: "End." },
    ]);
  });

  it("turns inline bullets from a flattened document into a heading and a list", () => {
    const text =
      "Lost or Stolen and Found Asset • If an asset is lost/stolen and is found later, the employee shall inform the asset manager. • After checking the condition, the asset manager takes charge of the laptop.";
    expect(parseBlocks(text)).toEqual([
      { kind: "h", text: "Lost or Stolen and Found Asset" },
      {
        kind: "ul",
        items: [
          "If an asset is lost/stolen and is found later, the employee shall inform the asset manager.",
          "After checking the condition, the asset manager takes charge of the laptop.",
        ],
      },
    ]);
  });

  it("leaves a normal sentence with no inline bullets alone", () => {
    expect(parseBlocks("Hotels are capped at 150 euros a night.")).toEqual([{ kind: "p", text: "Hotels are capped at 150 euros a night." }]);
  });

  it("renders lists, bold and code as elements, keeps citations as buttons, and never injects HTML", () => {
    render(
      <AnswerText
        text={"You get **150 euros** [1].\n\n- Use `receipt` form\n- <img src=x onerror=alert(1)>"}
        sources={SOURCES}
        onOpen={() => {}}
        openN={null}
      />,
    );
    expect(screen.getByText("150 euros").tagName).toBe("STRONG");
    expect(screen.getByText("receipt").tagName).toBe("CODE");
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Source 1: Travel policy" })).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
  });
});

function Reveal({ id, text }: { id: string; text: string }) {
  const { shown, done } = useReveal(id, text);
  return <p data-done={done}>{shown}</p>;
}

describe("useReveal", () => {
  afterEach(() => {
    (window as { __motion?: boolean }).__motion = false;
    vi.useRealTimers();
  });

  it("reveals a fresh answer word by word, then shows all of it", () => {
    (window as { __motion?: boolean }).__motion = true;
    vi.useFakeTimers();
    const text = Array.from({ length: 40 }, (_, i) => `w${i}`).join(" ");
    markFresh("r1");
    render(<Reveal id="r1" text={text} />);
    const p = document.querySelector("p")!;
    expect(p.dataset.done).toBe("false");
    act(() => vi.advanceTimersByTime(100));
    expect(p.textContent!.length).toBeGreaterThan(0);
    expect(p.textContent!.length).toBeLessThan(text.length);
    act(() => vi.advanceTimersByTime(2000));
    expect(p.textContent).toBe(text);
    expect(p.dataset.done).toBe("true");
  });

  it("shows a reopened answer (not fresh) and reduced-motion answers at once", () => {
    (window as { __motion?: boolean }).__motion = true;
    render(<Reveal id="old" text="All at once." />);
    expect(screen.getByText("All at once.")).toBeInTheDocument();
    (window as { __motion?: boolean }).__motion = false;
    markFresh("r2");
    render(<Reveal id="r2" text="Still at once." />);
    expect(screen.getByText("Still at once.")).toBeInTheDocument();
  });
});

import { splitInlineBullets as split2 } from "../components/AnswerText";
describe("splitInlineBullets edges", () => {
  it("keeps a single bullet in prose and does not double a heading", () => {
    expect(split2("Contact HR • hr@corp.com")).toEqual(["Contact HR • hr@corp.com"]);
    expect(split2("## Title • a • b")[0]).toBe("## Title");
    expect(split2("1. Report it • x • y")[0]).toBe("1. Report it");
    expect(split2("• a • b • c")).toEqual(["- a", "- b", "- c"]);
  });
});
