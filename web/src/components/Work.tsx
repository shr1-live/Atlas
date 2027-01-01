// Small pieces that Team tasks and Quality share.
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Colleague, TeamEvent } from "../api";
import { useApp } from "../context";
import { ago, dueWords, eventNote, eventWords, initialsOf, useAct, type Act, type People } from "../lib/work";
import { ErrorNotice } from "./ErrorNotice";
import { IconBack } from "./Icons";

export function Who({ id, people }: { id: string | null; people: People }) {
  const { me } = useApp();
  const name = people.name(id);
  return (
    <span className="wk-who">
      <span className={id === null ? "wk-face wk-face-atlas" : "wk-face"} aria-hidden="true">
        {initialsOf(id === me.id ? me.display_name : name)}
      </span>
      {name}
    </span>
  );
}

export function Due({ due, done }: { due: string | null; done?: boolean }) {
  if (!due) return null;
  const { words, late, soon } = dueWords(due, done);
  return <span className={late ? "chip chip-failed" : soon ? "chip chip-warning" : "chip"}>{words}</span>;
}

/** The way back to the list, above the title. */
export const Back = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="wk-back">
    <IconBack size={18} />
    <span>
      <span className="sr-only">Back to </span>
      {children}
    </span>
  </Link>
);

/** What the last action did, or why it did not work. */
export function Outcome({ a }: { a: Act }) {
  return (
    <>
      {a.error !== null && <ErrorNotice error={a.error} />}
      <p ref={a.saidRef} role="status" tabIndex={-1} className={a.said ? "wk-said" : "sr-only"}>
        {a.said}
      </p>
    </>
  );
}

/** Without the names nobody can be chosen: say so, and let the person try again. */
export function NoNames({ people }: { people: People }) {
  if (people.error === null || people.all.length > 0) return null;
  return (
    <p className="notice notice-warning" role="alert">
      The names of your colleagues could not be loaded.{" "}
      <button type="button" className="btn btn-small" onClick={people.again}>
        Load the names again
      </button>
    </p>
  );
}

export function PersonSelect({ label, people, value, onChange, none, hint }: { label: string; people: Colleague[]; value: string; onChange: (id: string) => void; none?: string; hint?: string }) {
  const { me } = useApp();
  const hintId = useId();
  const field = (
    <label className="field">
      <span>{label}</span>
      <select value={value} required={none === undefined} aria-describedby={hint ? hintId : undefined} onChange={(e) => onChange(e.target.value)}>
        <option value="">{none ?? "Choose a person"}</option>
        {people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.id === me.id ? `${p.name} (you)` : p.name}
          </option>
        ))}
      </select>
    </label>
  );
  if (!hint) return field;
  return (
    <div>
      {field}
      <p id={hintId} className="muted small">
        {hint}
      </p>
    </div>
  );
}

/** Everything that happened, the oldest first, and the field for a comment. */
export function History({ events, people, again, onComment }: { events: TeamEvent[]; people: People; again: (quiet?: boolean) => Promise<void>; onComment: (text: string) => Promise<unknown> }) {
  const a = useAct(again); // its own: the message shows up here and not at the top of the page
  const [text, setText] = useState("");
  const send = (e: FormEvent) => {
    e.preventDefault();
    const words = text.trim();
    if (words) void a.act(() => onComment(words), "Sent.").then((ok) => ok && setText((now) => (now.trim() === words ? "" : now)));
  };
  return (
    <section className="card" aria-labelledby="wk-history">
      <h2 id="wk-history">What happened</h2>
      <ol className="wk-history">
        {events.map((e, i) => (
          <li key={i} className={e.what === "comment" ? "wk-event wk-comment" : "wk-event"}>
            <p>
              <b>{people.name(e.by_user)}</b> {people.name(e.by_user) === "You" ? eventWords(e).replace(/^says /, "say ").replace(/^has /, "have ") : eventWords(e)} <span className="muted small">{ago(e.at)}</span>
            </p>
            {eventNote(e) && <p className="wk-words">{eventNote(e)}</p>}
          </li>
        ))}
      </ol>
      <form className="wk-write" onSubmit={send}>
        <label className="field">
          <span>Write a comment</span>
          <textarea rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="submit" className="btn" disabled={a.busy || !text.trim()}>
          Send
        </button>
        <Outcome a={a} />
      </form>
    </section>
  );
}
