import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { Source } from "../api";
import { motionOn, notifyAnswerReady } from "../lib/prefs";

/**
 * Answer text formatted: paragraphs, bullet and numbered lists, short headings, **bold** and `code`,
 * with [n] citation markers as buttons. Everything is built as React elements: no HTML from the answer is ever injected.
 */

type Block =
  | { kind: "p"; text: string }
  | { kind: "h"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[]; start: number };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,4}\s+(.*)$/;

/**
 * Policy documents often come out of PDFs as one line with inline bullets:
 * "Lost or Stolen Asset • If an asset is lost ... • After checking ...".
 * Put each inline bullet on its own line, and make a short lead-in before the first bullet a heading.
 */
export function splitInlineBullets(line: string): string[] {
  const lone = BULLET.exec(line);
  const text = lone ? lone[1] : line;
  const parts = text.split(/\s+•\s+/);
  if (parts.length < (lone ? 2 : 3)) return [line];     // one "•" in a sentence stays a sentence
  const [lead, ...items] = lone ? ["", ...parts] : parts;
  const out: string[] = [];
  if (lead.trim()) {
    const isTitle = lead.length <= 80 && !/[.!?:]$/.test(lead.trim()) && !HEADING.test(lead) && !NUMBERED.test(lead);
    out.push(isTitle ? `## ${lead.trim()}` : lead.trim());
  }
  for (const it of items) if (it.trim()) out.push(`- ${it.trim()}`);
  return out;
}

/** Split answer text into blocks. Exported for tests. */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ kind: "p", text: para.join("\n") });
    para = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n").flatMap(splitInlineBullets)) {
    const b = BULLET.exec(line);
    const n = NUMBERED.exec(line);
    const h = HEADING.exec(line);
    // Text waiting in `para` comes before this line, so a bullet after it starts a new list (not the list above it).
    const last = para.length ? undefined : blocks[blocks.length - 1];
    if (!line.trim()) flush();
    else if (h) {
      flush();
      blocks.push({ kind: "h", text: h[1] });
    } else if (b) {
      flush();
      if (last?.kind === "ul" && !para.length) last.items.push(b[1]);
      else blocks.push({ kind: "ul", items: [b[1]] });
    } else if (n) {
      flush();
      if (last?.kind === "ol" && !para.length) last.items.push(n[2]);
      else blocks.push({ kind: "ol", items: [n[2]], start: Number(n[1]) });
    } else if (!para.length && (last?.kind === "ul" || last?.kind === "ol") && /^\s{2,}\S/.test(line)) {
      // An indented line continues the last list item.
      last.items[last.items.length - 1] += ` ${line.trim()}`;
    } else para.push(line);
  }
  flush();
  return blocks;
}

interface CiteProps {
  sources: Source[];
  onOpen: (n: number) => void;
  openN: number | null;
}

function Inline({ text, sources, onOpen, openN }: { text: string } & CiteProps) {
  const parts = text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`|\[\d+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        if (!p) return null;
        if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
        if (p.startsWith("`") && p.endsWith("`") && p.length > 2) return <code key={i}>{p.slice(1, -1)}</code>;
        const m = /^\[(\d+)\]$/.exec(p);
        const src = m ? sources.find((s) => s.n === Number(m[1])) : undefined;
        if (!m || !src) return <Fragment key={i}>{p}</Fragment>;
        return (
          <button
            key={i}
            type="button"
            className="cite"
            aria-label={`Source ${src.n}: ${src.title}`}
            aria-expanded={openN === src.n}
            onClick={() => onOpen(src.n)}
          >
            {src.n}
          </button>
        );
      })}
    </>
  );
}

export function AnswerText({ text, ...cite }: { text: string } & CiteProps) {
  const blocks = parseBlocks(text);
  const out: ReactNode[] = blocks.map((b, i) => {
    switch (b.kind) {
      case "h":
        return (
          <p key={i} className="answer-h">
            <Inline text={b.text} {...cite} />
          </p>
        );
      case "ul":
        return (
          <ul key={i}>
            {b.items.map((t, j) => (
              <li key={j}>
                <Inline text={t} {...cite} />
              </li>
            ))}
          </ul>
        );
      case "ol":
        return (
          <ol key={i} start={b.start === 1 ? undefined : b.start}>
            {b.items.map((t, j) => (
              <li key={j}>
                <Inline text={t} {...cite} />
              </li>
            ))}
          </ol>
        );
      default:
        return (
          <p key={i} className={b.text.length <= 90 && b.text.endsWith(":") && blocks[i + 1]?.kind === "ul" ? "answer-h" : undefined}>
            <Inline text={b.text} {...cite} />
          </p>
        );
    }
  });
  return <div className="answer-text">{out}</div>;
}

/** Answers that arrived in this page view; only these are revealed word by word (a reopened chat shows at once). */
const fresh = new Set<string>();
export function markFresh(id: string) {
  fresh.add(id);
  notifyAnswerReady();
}

const prefersReducedMotion = () =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Reveal `text` a few words at a time, like a streamed answer, in about 1.5 s at most. Returns the visible text and
 * whether it is complete. Unfinished markup at the cut (half a **bold** or a [1 marker) is hidden until it is whole.
 */
export function useReveal(id: string, text: string): { shown: string; done: boolean } {
  const [animate] = useState(() => fresh.has(id) && motionOn() && !prefersReducedMotion());
  const words = text.split(/(\s+)/); // keeps the spaces and line breaks
  const total = words.length;
  const [count, setCount] = useState(animate ? 0 : total);

  useEffect(() => {
    fresh.delete(id);
    if (!animate) return;
    const step = Math.max(2, Math.ceil(total / 60)); // at most about 60 ticks of 25 ms
    const t = window.setInterval(() => {
      setCount((c) => {
        const next = Math.min(total, c + step);
        if (next >= total) window.clearInterval(t);
        return next;
      });
    }, 25);
    return () => window.clearInterval(t);
  }, [animate, id, total]);

  if (count >= total) return { shown: text, done: true };
  let shown = words.slice(0, count).join("");
  if ((shown.match(/\*\*/g)?.length ?? 0) % 2 === 1) shown = shown.slice(0, shown.lastIndexOf("**"));
  shown = shown.replace(/\[\d*$/, "");
  return { shown, done: false };
}
