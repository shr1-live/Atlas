// Pieces of the Quality pages. Every word that an AI wrote is shown as text.
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { Colleague, Defect, DefectInput, QaComputer, QaProject, Severity } from "../api";
import { useApp } from "../context";
import { codeLink, COMPUTER, SETUP_URL, SEVERITY, STATUS, watchState } from "../lib/quality";
import { ago, type Act, type People } from "../lib/work";
import { NoNames, Who } from "./Work";

export function ComputerState({ state }: { state: QaComputer }) {
  const c = COMPUTER[state];
  return (
    <p className="qa-computer">
      <span className={c.chip}>{c.label}</span> <span className="muted">{c.why}</span>
    </p>
  );
}

export const SetupLink = () => (
  <a href={SETUP_URL} target="_blank" rel="noopener noreferrer">
    settings of Atlas Fixer
  </a>
);

/** Are new merges seen, and by whom? The silence of a project must never look like good news. */
export function WatchState({ p, computer, people }: { p: QaProject; computer: QaComputer; people: People }) {
  const state = watchState(p, computer);
  return (
    <>
      {state === "list" && (
        <p className="notice notice-warning">
          New merges are not seen now: {p.repo} is not in the list of the connected computer, or GitHub did not show it. Look in the <SetupLink /> on that computer.
        </p>
      )}
      {state === "late" && (
        <p className="notice notice-warning">
          The computer is connected, but {p.looked_at ? `it looked for merges the last time ${ago(p.looked_at)}` : "it has not looked for merges yet"}. Is GitHub signed in there? The window of Atlas Fixer says why.
        </p>
      )}
      {state === "ok" && <p className="muted small">{p.looked_at ? `Looked for merges ${ago(p.looked_at)}.` : "Not looked for merges yet."}</p>}
      {people.gone(p.qa_user) && (
        <p className="notice notice-warning">
          The QA person of this project has no account any more, so nobody gets the notices. {p.my_role === "admin" ? "Choose another person under People." : "Please tell an admin."}
        </p>
      )}
    </>
  );
}

export function Place({ repo, branch, file, line }: { repo: string; branch: string; file: string; line?: number | null }) {
  if (!file) return null;
  const words = line ? `${file}:${line}` : file;
  const to = codeLink(repo, branch, file, line);
  return to ? (
    <a className="qa-place" href={to} target="_blank" rel="noopener noreferrer">
      {words}
      <span className="sr-only"> (opens GitHub)</span>
    </a>
  ) : (
    <code className="qa-place">{words}</code>
  );
}

export function DefectCard({ d, people }: { d: Defect; people: People }) {
  return (
    <li className={d.severity === "high" && d.status !== "closed" && d.status !== "rejected" ? "wk-card wk-late" : "wk-card"}>
      <Link to={`/quality/defect/${d.id}`} className="wk-title">
        {d.title}
      </Link>
      <div className="wk-facts">
        <span className={SEVERITY[d.severity].chip}>{SEVERITY[d.severity].label}</span>
        <span className={STATUS[d.status].chip}>{STATUS[d.status].label}</span>
        {!d.sure && d.status === "found" && <span className="chip">Not sure</span>}
      </div>
      <div className="wk-facts">
        {d.fixer && <Who id={d.fixer === "atlas" ? null : d.fixer} people={people} />}
        <span className="muted small">{ago(d.created_at)}</span>
      </div>
    </li>
  );
}

/** Who is in the project: one list of boxes. The QA person is always in it. */
function Members({ people, qa, members, onChange }: { people: Colleague[]; qa: string; members: string[]; onChange: (m: string[]) => void }) {
  const others = people.filter((p) => p.id !== qa);
  return (
    <fieldset className="field qa-members">
      <legend>Who else works on it? They can be given a defect.</legend>
      {others.map((p) => (
        <label key={p.id} className="qa-box">
          <input type="checkbox" checked={members.includes(p.id)} onChange={(e) => onChange(e.target.checked ? [...members, p.id] : members.filter((m) => m !== p.id))} />
          <span>{p.name}</span>
        </label>
      ))}
    </fieldset>
  );
}

/** Bring a project into Quality, or change who is in it. */
export function ProjectForm({ offers, project, people, a, onEnd, onCancel }: { offers?: string[]; project?: QaProject; people: People; a: Act; onEnd: () => void; onCancel: () => void }) {
  const { api, me } = useApp();
  const [repo, setRepo] = useState(project?.repo ?? offers?.[0] ?? "");
  const [name, setName] = useState(project?.name ?? "");
  const [chosen, setQa] = useState(project?.qa_user ?? "");
  const [members, setMembers] = useState<string[]>(project?.members ?? []);
  const gone = !!chosen && people.gone(chosen);
  const qa = gone ? "" : chosen;
  const first = useRef<HTMLFormElement>(null);
  useEffect(() => first.current?.querySelector<HTMLElement>("select, input")?.focus(), []);
  const ready = !!qa && !!repo && people.all.length > 0; // without the names, members would be lost
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const body = { name: name.trim() || repo.split("/")[1], qa_user: qa, members: members.filter((m) => m !== qa && !people.gone(m)) };
    void a.act(() => (project ? api.ai.quality.changeProject(project.id, body) : api.ai.quality.addProject({ ...body, repo })), project ? "Saved." : `${body.name} is in Quality now. Atlas reads the project first.`).then((ok) => ok && onEnd());
  };
  return (
    <form ref={first} className="wk-form" onSubmit={save} aria-label={project ? "Change the project" : "Add a project"}>
      <NoNames people={people} />
      {gone && <p className="notice notice-warning">The QA person has no account any more. Choose somebody else.</p>}
      {!project && (
        <label className="field">
          <span>Repository on GitHub</span>
          <select value={repo} required onChange={(e) => setRepo(e.target.value)}>
            {offers!.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      )}
      <label className="field">
        <span>Name in Atlas</span>
        <input value={name} maxLength={60} placeholder={repo.split("/")[1]} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span>Who is the QA person? They get a notice for every merge, and only they or an admin can close a defect.</span>
        <select value={qa} required onChange={(e) => setQa(e.target.value)}>
          <option value="">Choose a person</option>
          {people.active.map((p) => (
            <option key={p.id} value={p.id}>
              {p.id === me.id ? `${p.name} (you)` : p.name}
            </option>
          ))}
        </select>
      </label>
      <Members people={people.active} qa={qa} members={members} onChange={setMembers} />
      <div className="document-actions">
        <button type="submit" className="btn btn-primary" disabled={a.busy || !ready}>
          {project ? "Save" : "Add project"}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A defect that a person saw. */
export function ReportForm({ a, onSend, onEnd, onCancel }: { a: Act; onSend: (d: DefectInput) => Promise<boolean>; onEnd: () => void; onCancel: () => void }) {
  const [title, setTitle] = useState("");
  const [severity, setSeverity] = useState<Severity>("medium");
  const [reason, setReason] = useState("");
  const [steps, setSteps] = useState("");
  return (
    <form
      className="card wk-form"
      aria-label="Report a defect"
      onSubmit={(e) => {
        e.preventDefault();
        const list = steps.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10);
        if (title.trim()) void onSend({ title: title.trim(), severity, reason: reason.trim(), steps: list, file: "" }).then((ok) => ok && onEnd());
      }}
    >
      <h2>Report a defect</h2>
      <label className="field">
        <span>What is wrong?</span>
        <input value={title} maxLength={200} required autoFocus onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="field">
        <span>How bad is it?</span>
        <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
          <option value="high">High: people cannot work, or data is at risk</option>
          <option value="medium">Medium: something does not work, there is a way around it</option>
          <option value="low">Low: small or only looks wrong</option>
        </select>
      </label>
      <label className="field">
        <span>How can somebody see it? One step per line (optional)</span>
        <textarea rows={3} maxLength={3000} value={steps} onChange={(e) => setSteps(e.target.value)} />
      </label>
      <label className="field">
        <span>What should happen instead? (optional)</span>
        <textarea rows={2} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="document-actions">
        <button type="submit" className="btn btn-primary" disabled={a.busy || !title.trim()}>
          Report
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** A list to tick while testing. Kept in this window only. */
export function TryList({ items }: { items: string[] }) {
  const [done, setDone] = useState<Set<number>>(new Set());
  const key = items.join("\n");
  const before = useRef(key);
  useEffect(() => {
    if (before.current !== key) setDone(new Set()); // another list: the ticks belong to the old one
    before.current = key;
  }, [key]);
  return (
    <ul className="qa-try">
      {items.map((t, i) => (
        <li key={i}>
          <label className="todo-check">
            <input
              type="checkbox"
              checked={done.has(i)}
              onChange={() =>
                setDone((s) => {
                  const next = new Set(s);
                  if (!next.delete(i)) next.add(i);
                  return next;
                })
              }
            />
            <span className={done.has(i) ? "todo-done" : undefined}>{t}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
