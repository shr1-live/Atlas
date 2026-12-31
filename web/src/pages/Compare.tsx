import { useEffect, useRef, useState, type FormEvent } from "react";
import { MAX_DOCUMENT_BYTES, type CompareItem, type CompareKind, type CompareMet, type CompareResult } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { ACCEPT } from "../lib/upload";
import { EXAMPLES } from "../lib/compareExamples";
import { KEY_REFUSED } from "../lib/refusals";
import { goesTo, noAi, useLlmStatus } from "../lib/whichAi";
import "../pages.css";

const MAX_ITEMS = 5;
const MAX_TEXT = 8000;
const MAX_LINES = 12;

const MET: Record<CompareMet, { words: string; chip: string }> = {
  yes: { words: "Yes", chip: "chip-approved" },
  partly: { words: "Partly", chip: "chip-warning" },
  no: { words: "No", chip: "chip-rejected" },
  not_stated: { words: "Not stated", chip: "" },
  unclear: { words: "Read it yourself", chip: "chip-warning" },
};
const ITEM_TROUBLE: Record<string, string> = {
  empty: "There was no text to read.",
  timeout: "The AI took too long for this one. Try again.",
  key_rejected: KEY_REFUSED,
  model_error: "The AI did not answer for this one. Try again in a minute.",
  quota: "The AI limit for today is used up.",
};
const TROUBLE: Record<string, string> = {
  no_model: "No AI is connected now, so Atlas cannot compare. An admin can add an AI key.",
  nothing_to_check: "None of these lines can be checked. Write what you need from the work or the offer.",
};

interface Item {
  key: number;
  name: string;
  text: string;
  cut?: boolean;
  /** Just added with the button: its first box gets the focus. */
  fresh?: boolean;
}
const count = (n: number) => n.toLocaleString("en");

function Outcome({ item, result }: { item: CompareItem; result: CompareResult }) {
  return (
    <section className="card" aria-label={item.name}>
      <h3 className="cmp-name">{item.name}</h3>
      {item.trouble && <p className="notice notice-warning">{ITEM_TROUBLE[item.trouble] ?? ITEM_TROUBLE.model_error}</p>}
      {item.left_out.includes("orders") && <p className="notice notice-warning">This text has lines that give orders to an AI. They were left out. Read the text yourself.</p>}
      {item.left_out.includes("secrets") && <p className="notice notice-warning">This text has a password or a key in it. That part was not sent to the AI.</p>}
      {item.results.length > 0 && (
        <ul className="cmp-list">
          {item.results.map((r) => {
            const m = MET[r.met] ?? MET.unclear;
            return (
              <li key={r.n}>
                <div className="cmp-line">
                  <span className="cmp-need">{result.requirements[r.n - 1]}</span>
                  <span className={`chip ${m.chip}`}>{m.words}</span>
                </div>
                {r.quote ? <blockquote>{r.quote}</blockquote> : <p className="muted small">{r.met === "not_stated" ? "The AI found nothing about this in the text." : "Atlas has no sentence that proves an answer."}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** Check up to five texts against the same list. Every answer has a sentence from the text. No score, no winner: a person decides. */
export function Compare() {
  const { api } = useApp();
  const llm = useLlmStatus();
  const addBtn = useRef<HTMLButtonElement>(null);
  const next = useRef(3);
  const [kind, setKind] = useState<CompareKind>("documents");
  const [needs, setNeeds] = useState("");
  const [items, setItems] = useState<Item[]>([
    { key: 1, name: "", text: "" },
    { key: 2, name: "", text: "" },
  ]);
  const [problem, setProblem] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState<"" | "compare" | "read">("");
  const [result, setResult] = useState<{ kind: CompareKind; r: CompareResult } | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  useEffect(() => {
    if (result) heading.current?.focus();
  }, [result]);

  const change = (key: number, c: Partial<Item>) => setItems((all) => all.map((x) => (x.key === key ? { ...x, ...c } : x)));

  function example() {
    const e = EXAMPLES[kind];
    setNeeds(e.requirements);
    setItems(e.items.map(({ name, text }) => ({ name, text, key: next.current++ })));
    setProblem("");
    setResult(null);
  }
  /** Nothing of the person's own is in the form: an example cannot wipe it out. */
  const own = [needs, ...items.map((x) => x.text), ...items.map((x) => x.name)]
    .map((x) => x.trim())
    .some((x) => x && !Object.values(EXAMPLES).some((e) => e.requirements === x || e.items.some((i) => i.text === x || i.name === x)));

  async function read(key: number, file: File | undefined) {
    if (!file) return;
    setError(null);
    setProblem("");
    if (file.size > MAX_DOCUMENT_BYTES) return setProblem("The file must be 2 MB or smaller.");
    const c = new AbortController();
    ctrl.current = c;
    setBusy("read");
    try {
      const f = await api.ai.readForCompare(file, { signal: c.signal });
      if (c.signal.aborted) return;
      setItems((all) => all.map((x) => (x.key === key ? { ...x, name: x.name.trim() || f.name, text: f.text, cut: f.cut } : x)));
    } catch (e) {
      if (!c.signal.aborted) setError(e);
    } finally {
      if (!c.signal.aborted) setBusy("");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const lines = needs.split("\n").map((x) => x.trim()).filter(Boolean);
    const filled = items.filter((x) => x.text.trim());
    setResult(null);
    setError(null);
    if (!lines.length) return setProblem("Write at least one line of what you need.");
    if (lines.length > MAX_LINES) return setProblem(`Use at most ${MAX_LINES} lines (you have ${lines.length}).`);
    if (lines.some((x) => x.length > 200)) return setProblem("Keep each line under 200 characters.");
    if (!filled.length) return setProblem("Add at least one text to check.");
    const long = items.find((x) => x.text.length > MAX_TEXT);
    if (long) return setProblem(`Text ${items.indexOf(long) + 1} is too long: ${count(long.text.length)} of ${count(MAX_TEXT)} characters. Keep the part that matters.`);
    setProblem("");
    const c = new AbortController();
    ctrl.current = c;
    setBusy("compare");
    try {
      const r = await api.ai.compare(kind, lines.join("\n"), filled.map((x) => ({ name: x.name.trim() || `Text ${items.indexOf(x) + 1}`, text: x.text })), { signal: c.signal });
      if (!c.signal.aborted) setResult({ kind, r });
    } catch (err) {
      if (!c.signal.aborted) setError(err);
    } finally {
      if (!c.signal.aborted) setBusy("");
    }
  }

  const r = result?.r;
  return (
    <main id="main" className="lv-page">
      <h1>Compare</h1>
      <p className="muted page-lead">Write what you need. Atlas checks each text against it and shows the sentence that proves the answer. It gives no score and no winner: you decide.</p>
      {noAi(llm) && <p className="notice notice-warning">{TROUBLE.no_model}</p>}

      <form className="card cmp-form" onSubmit={(e) => void submit(e)} noValidate>
        <fieldset className="field">
          <legend>What do you compare?</legend>
          <div className="seg" role="group" aria-label="What do you compare?">
            <button type="button" aria-pressed={kind === "documents"} onClick={() => setKind("documents")}>
              Offers or documents
            </button>
            <button type="button" aria-pressed={kind === "people"} onClick={() => setKind("people")}>
              People for a job
            </button>
          </div>
        </fieldset>
        {kind === "people" && (
          <p className="notice notice-info">
            Atlas never says who is better and rejects nobody. Lines about age, gender, religion, health and the like are left out when Atlas knows the word, so do not write such lines. The Name box is not sent to the AI. A name inside the text is: take it out when it must not count. A person must read the texts before a decision.
          </p>
        )}
        <label className="field">
          <span>What you need, one per line (up to {MAX_LINES})</span>
          <textarea rows={5} value={needs} onChange={(e) => setNeeds(e.target.value)} />
        </label>
        {items.map((it, i) => (
          <fieldset key={it.key} className="field cmp-item">
            <legend>Text {i + 1}</legend>
            <label className="field">
              <span>Name</span>
              <input value={it.name} maxLength={80} autoFocus={it.fresh} placeholder={kind === "people" ? "Person A" : "Offer A"} onChange={(e) => change(it.key, { name: e.target.value })} />
            </label>
            <label className="field">
              <span>Paste the text</span>
              <textarea rows={5} value={it.text} onChange={(e) => change(it.key, { text: e.target.value, cut: false })} />
            </label>
            {it.text.length > MAX_TEXT && (
              <p className="notice notice-warning">
                This text is too long: {count(it.text.length)} of {count(MAX_TEXT)} characters. Keep the part that matters.
              </p>
            )}
            {it.cut && <p className="notice notice-warning">This file is long. Only the first {count(MAX_TEXT)} characters are here, and only they are checked.</p>}
            <div className="document-actions">
              <label className="field">
                <span>Or take it from a file (.txt, .md, .pdf, .docx, up to 2 MB)</span>
                <input
                  type="file"
                  accept={ACCEPT}
                  disabled={busy !== ""}
                  onChange={(e) => {
                    void read(it.key, e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {items.length > 1 && (
                <button type="button" className="btn btn-small" disabled={busy !== ""} aria-label={`Remove text ${i + 1}`} onClick={() => {
                  setItems((all) => all.filter((x) => x.key !== it.key));
                  window.setTimeout(() => addBtn.current?.focus()); // this button is gone, and that one is there again
                }}>
                  Remove
                </button>
              )}
            </div>
          </fieldset>
        ))}
        <div className="document-actions">
          {items.length < MAX_ITEMS && (
            <button ref={addBtn} type="button" className="btn" disabled={busy !== ""} onClick={() => setItems((all) => [...all, { key: next.current++, name: "", text: "", fresh: true }])}>
              Add another text
            </button>
          )}
          {!own && (
            <button type="button" className="btn" disabled={busy !== ""} onClick={example}>
              Fill in an example
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy !== ""}>
            {busy === "compare" ? "Comparing" : "Compare"}
          </button>
        </div>
        {problem && (
          <p role="alert" className="field-error">
            {problem}
          </p>
        )}
        {!noAi(llm) && <p className="muted small">The texts go to {goesTo(llm)}</p>}
      </form>

      <p role="status" className={busy ? "" : "sr-only"}>
        {busy === "compare" ? "Atlas reads the texts. This can take half a minute." : busy === "read" ? "Reading the file" : ""}
      </p>
      {error !== null && <ErrorNotice error={error} />}

      {r && (
        <section aria-labelledby="cmp-result" className="lv-page">
          <h2 id="cmp-result" ref={heading} tabIndex={-1}>
            Result
          </h2>
          {r.trouble ? (
            <p className="notice notice-warning">{TROUBLE[r.trouble] ?? ITEM_TROUBLE.model_error}</p>
          ) : (
            <p className="muted">In the order you added them, not by who fits best. An AI can be wrong: read the sentence before you decide.</p>
          )}
          {r.not_checked.length > 0 && (
            <div className="notice notice-info">
              <p>Not checked. Atlas leaves out personal traits of people, passwords or keys, and lines that give orders to an AI:</p>
              <ul>
                {r.not_checked.map((n) => (
                  <li key={n}>{r.requirements[n - 1]}</li>
                ))}
              </ul>
            </div>
          )}
          {!r.trouble && (
            <div className="cmp-grid">
              {r.items.map((it, i) => (
                <Outcome key={i} item={it} result={r} />
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
