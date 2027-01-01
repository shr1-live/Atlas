import { useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, type TeamStatus, type TeamTask } from "../api";
import { Back, Due, History, NoNames, Outcome, PersonSelect, Who } from "../components/Work";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { dueWords, notReady, useAct, useLive, usePeople, useReturn, useSeenRev, type Act, type People } from "../lib/work";
import { formatDate } from "../lib/format";
import "../pages.css";
import "../work.css";

const COLUMNS: { status: TeamStatus; label: string; none: string }[] = [
  { status: "todo", label: "To do", none: "Nothing waits here." },
  { status: "doing", label: "In work", none: "Nobody works on a task now." },
  { status: "done", label: "Done", none: "Nothing finished in the last 30 days." },
];
/** The next step of a task, as one button. */
const NEXT: Record<TeamStatus, { to: TeamStatus; label: string }> = {
  todo: { to: "doing", label: "Start" },
  doing: { to: "done", label: "Finish" },
  done: { to: "todo", label: "Open again" },
};
type View = "all" | "mine" | "given" | "late";

const late = (t: TeamTask) => t.status !== "done" && !!t.due && dueWords(t.due).late;
/** Late first, then by date, without a date last. Finished ones: the newest first. */
const inOrder = (tasks: TeamTask[], status: TeamStatus) =>
  tasks
    .filter((t) => t.status === status)
    .sort((a, b) => (status === "done" ? (b.done_at ?? b.updated_at).localeCompare(a.done_at ?? a.updated_at) : (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.created_at.localeCompare(b.created_at)));

function Card({ task, people, a, drag }: { task: TeamTask; people: People; a: Act; drag: (id: string | null) => void }) {
  const { api, me } = useApp();
  const next = NEXT[task.status];
  const mine = me.role === "admin" || task.assignee === me.id || task.created_by === me.id;
  const onDefect = !!task.defect_id; // it ends on the page of the defect
  return (
    <li
      className={late(task) ? "wk-card wk-late" : "wk-card"}
      draggable={mine && !onDefect && !a.busy}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        drag(task.id);
      }}
      onDragEnd={() => drag(null)}
    >
      <Link to={`/team/${task.id}`} className="wk-title">
        {task.title}
      </Link>
      <div className="wk-facts">
        <Who id={task.assignee} people={people} />
        <Due due={task.due} done={task.status === "done"} />
      </div>
      <p className="muted small">{task.created_by === task.assignee ? "Own task" : `Given by ${people.name(task.created_by) === "You" ? "you" : people.name(task.created_by)}`}</p>
      {mine && onDefect && task.status !== "todo" && (
        <Link className="btn btn-small" to={`/quality/defect/${task.defect_id}`} aria-label={`Open the defect: ${task.title}`}>
          Open the defect
        </Link>
      )}
      {mine && (!onDefect || task.status === "todo") && (
        <button
          type="button"
          className="btn btn-small"
          disabled={a.busy}
          aria-label={`${next.label}: ${task.title}`}
          onClick={() => void a.act(() => api.ai.team.change(task.id, { rev: task.rev, status: next.to }), `${next.to === "done" ? "Done" : next.to === "doing" ? "In work" : "Open again"}: ${task.title}`)}
        >
          {next.label}
        </button>
      )}
    </li>
  );
}

function AddTask({ people, a }: { people: People; a: Act }) {
  const { api } = useApp();
  const [title, setTitle] = useState("");
  const [who, setWho] = useState("");
  const [due, setDue] = useState("");
  const [details, setDetails] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const add = (e: FormEvent) => {
    e.preventDefault();
    const words = title.trim();
    if (!words || !who) return;
    void a.act(() => api.ai.team.add({ title: words, details: details.trim(), due: due || null, assignee: who }), `Given to ${people.name(who) === "You" ? "you" : people.name(who)}: ${words}`).then((ok) => {
      if (!ok) return;
      setTitle("");
      setDue("");
      setDetails("");
      first.current?.focus(); // the person stays the same: often several tasks go to one colleague
    });
  };
  return (
    <section className="card" aria-labelledby="wk-add">
      <h2 id="wk-add">Give a task</h2>
      <NoNames people={people} />
      <form className="todo-form" onSubmit={add}>
        <label className="field todo-title">
          <span>What is to do?</span>
          <input ref={first} value={title} maxLength={200} required onChange={(e) => setTitle(e.target.value)} />
        </label>
        <PersonSelect label="Who does it?" people={people.active} value={who} onChange={setWho} />
        <label className="field">
          <span>Until when (optional)</span>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary" disabled={a.busy || !title.trim() || !who}>
          Give task
        </button>
        <details className="wk-more">
          <summary>Add details</summary>
          <label className="field">
            <span>Details (optional)</span>
            <textarea rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
          </label>
        </details>
      </form>
    </section>
  );
}

/** Who has how much: for somebody who sees the work of several people. */
function Load({ tasks, people, who, onWho }: { tasks: TeamTask[]; people: People; who: string; onWho: (id: string) => void }) {
  const rows = useMemo(() => {
    const open = new Map<string, TeamTask[]>();
    for (const t of tasks) if (t.status !== "done") open.set(t.assignee, [...(open.get(t.assignee) ?? []), t]);
    return [...open].map(([id, own]) => ({ id, own: own.sort((a, b) => Number(late(b)) - Number(late(a))), late: own.filter(late).length })).sort((a, b) => b.late - a.late || b.own.length - a.own.length);
  }, [tasks]);
  if (rows.length < 2) return null;
  return (
    <section className="card" aria-labelledby="wk-load">
      <h2 id="wk-load">Who has what</h2>
      <ul className="wk-load">
        {rows.map((r) => (
          <li key={r.id}>
            <button type="button" aria-label={`${people.name(r.id)}: ${r.own.length} open${r.late ? `, ${r.late} late` : ""}`} aria-pressed={who === r.id} onClick={() => onWho(who === r.id ? "" : r.id)}>
              <Who id={r.id} people={people} />
              <span className="wk-dots" aria-hidden="true">
                {r.own.slice(0, 16).map((t) => (
                  <span key={t.id} className={late(t) ? "wk-dot wk-dot-late" : t.status === "doing" ? "wk-dot wk-dot-on" : "wk-dot"} />
                ))}
              </span>
              <span>
                {r.own.length} open{r.late > 0 && <b className="wk-red">, {r.late} late</b>}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">Press a name to see only the tasks of this person.</p>
    </section>
  );
}

/** Tasks between colleagues. The own private list is another page (Tasks). */
export function Team() {
  const { api, me } = useApp();
  const people = usePeople();
  const { data: tasks, error, again } = useLive(
    useCallback(() => api.ai.team.list(), [api]),
    () => 60,
  );
  const a = useAct(again);
  const [view, setView] = useState<View>("all");
  const [who, setWho] = useState("");
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<TeamStatus | null>(null);

  const all = tasks ?? [];
  const inView: Record<View, TeamTask[]> = {
    all,
    mine: all.filter((t) => t.assignee === me.id),
    given: all.filter((t) => t.created_by === me.id && t.assignee !== me.id),
    late: all.filter(late),
  };
  const shown = inView[view].filter((t) => !who || t.assignee === who);
  const openIn = (v: View) => inView[v].filter((t) => t.status !== "done").length;
  const tabs: [View, string][] = [
    ["all", "All"],
    ["mine", "For me"],
    ["given", "Given by me"],
    ["late", "Late"],
  ];
  const drop = (to: TeamStatus) => {
    const t = all.find((x) => x.id === dragged);
    setDragged(null);
    setOver(null);
    if (t && t.status !== to) void a.act(() => api.ai.team.change(t.id, { rev: t.rev, status: to }), `${COLUMNS.find((c) => c.status === to)!.label}: ${t.title}`);
  };

  return (
    <main id="main" className="lv-page">
      <h1>Team tasks</h1>
      <p className="muted page-lead">Give a task to a colleague and see what is late. A task is seen by the person who gave it, the person who has it, that person's manager and the admins.</p>

      <AddTask people={people} a={a} />
      <Outcome a={a} />
      {error !== null && <ErrorNotice error={error} message={notReady(error, "Team tasks")} onRetry={tasks || notReady(error, "") ? undefined : () => void again()} />}
      {!tasks && error === null && <p role="status">Loading the tasks</p>}

      {tasks && tasks.length === 0 && (
        <div className="empty-state">
          <h2>No team tasks yet</h2>
          <p className="muted">Write above what is to do and choose who does it. That person gets a notice.</p>
        </div>
      )}
      {tasks && tasks.length > 0 && (
        <>
          <Load tasks={tasks} people={people} who={who} onWho={setWho} />
          <div className="wk-bar">
            <div className="seg" role="group" aria-label="Which tasks">
              {tabs.map(([v, label]) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                  {label} <span className={v === "late" && openIn(v) > 0 ? "wk-n wk-n-late" : "wk-n"}>{openIn(v)}</span>
                </button>
              ))}
            </div>
            {who && (
              <button type="button" className="btn btn-small" onClick={() => setWho("")}>
                Only {people.name(who) === "You" ? "your tasks" : people.name(who)}. Show everybody
              </button>
            )}
          </div>
          {view === "late" && shown.length === 0 ? (
            <div className="empty-state">
              <h2>Nothing is late</h2>
              <p className="muted">Every task with a date is still in time.</p>
            </div>
          ) : (
            <div className="wk-board">
              {COLUMNS.filter((c) => view !== "late" || c.status !== "done").map((c) => {
                const list = inOrder(shown, c.status);
                return (
                  <section
                    key={c.status}
                    className={over === c.status ? "wk-col wk-over" : "wk-col"}
                    aria-labelledby={`wk-${c.status}`}
                    onDragOver={(e) => {
                      if (!dragged) return;
                      e.preventDefault();
                      if (over !== c.status) setOver(c.status);
                    }}
                    onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      drop(c.status);
                    }}
                  >
                    <h2 id={`wk-${c.status}`}>
                      {c.label} <span className="wk-n">{list.length}</span>
                    </h2>
                    {list.length === 0 ? (
                      <p className="muted small">{c.none}</p>
                    ) : (
                      <ul className="wk-cards">
                        {list.map((t) => (
                          <Card key={t.id} task={t} people={people} a={a} drag={setDragged} />
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </main>
  );
}

function EditTask({ task, people, a, onEnd, onCancel }: { task: TeamTask; people: People; a: Act; onEnd: () => void; onCancel: () => void }) {
  const { api } = useApp();
  const [title, setTitle] = useState(task.title);
  const [who, setWho] = useState(task.assignee);
  const [due, setDue] = useState(task.due ?? "");
  const [details, setDetails] = useState(task.details);
  const rev = useSeenRev(task.rev, a.error);
  return (
    <form
      className="wk-form"
      aria-label="Change the task"
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim() && who) void a.act(() => api.ai.team.change(task.id, { rev, title: title.trim(), details: details.trim(), due: due || null, ...(who !== task.assignee ? { assignee: who } : {}) }), "Saved.").then((ok) => ok && onEnd());
      }}
    >
      <label className="field">
        <span>What is to do?</span>
        <input value={title} maxLength={200} required autoFocus onChange={(e) => setTitle(e.target.value)} />
      </label>
      <NoNames people={people} />
      <div className="row">
        {!task.defect_id && <PersonSelect label="Who does it?" people={people.active} value={who} onChange={setWho} />}
        <label className="field">
          <span>Until when (optional)</span>
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
      <label className="field">
        <span>Details (optional)</span>
        <textarea rows={5} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      <div className="document-actions">
        <button type="submit" className="btn btn-primary" disabled={a.busy || !title.trim() || !who}>
          Save
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** One team task: how far it is, what it is about, and what happened. */
export function TeamTaskPage() {
  const { id = "" } = useParams();
  return <OneTask key={id} id={id} />; // another task starts anew: an open question about deleting must not move on to it
}

function OneTask({ id }: { id: string }) {
  const { api, me } = useApp();
  const people = usePeople();
  const navigate = useNavigate();
  const { data: t, error, again } = useLive(
    useCallback(() => api.ai.team.get(id), [api, id]),
    () => 30,
  );
  const a = useAct(again);
  const [mode, setMode] = useState<"show" | "edit" | "delete">("show");
  const last = useRef<"edit" | "delete">("edit");
  const ret = useReturn();
  const open = (to: "edit" | "delete") => {
    last.current = to;
    setMode(to);
  };
  const cancel = () => {
    ret.back();
    setMode("show");
  };

  if (!t)
    return (
      <main id="main" className="lv-page">
        <Back to="/team">Team tasks</Back>
        {error !== null ? (
          <ErrorNotice error={error} message={notReady(error, "Team tasks")} onRetry={error instanceof ApiError && error.status === 404 ? undefined : () => void again()} />
        ) : (
          <p role="status">Loading the task</p>
        )}
      </main>
    );
  const owner = me.role === "admin" || t.created_by === me.id;
  const mine = owner || t.assignee === me.id;
  const onDefect = !!t.defect_id;
  return (
    <main id="main" className="lv-page">
      <Back to="/team">Team tasks</Back>
      <div className="wk-head">
        <h1>{t.title}</h1>
        <div className="wk-facts">
          <Due due={t.due} done={t.status === "done"} />
          {t.due && dueWords(t.due).late && t.status !== "done" && <span className="muted small">was due {formatDate(t.due)}</span>}
        </div>
      </div>
      <Outcome a={a} />

      <div className="wk-two">
        <section className="card" aria-labelledby="wk-about">
            <h2 id="wk-about">About this task</h2>
            {mode === "edit" ? (
              <EditTask task={t} people={people} a={a} onEnd={() => setMode("show")} onCancel={cancel} />
            ) : (
              <>
                <dl className="lv-facts">
                  <div>
                    <dt>Who does it</dt>
                    <dd>
                      <Who id={t.assignee} people={people} />
                    </dd>
                  </div>
                  <div>
                    <dt>Given by</dt>
                    <dd>
                      <Who id={t.created_by} people={people} />
                    </dd>
                  </div>
                  <div>
                    <dt>Until</dt>
                    <dd>{t.due ? formatDate(t.due) : "No date"}</dd>
                  </div>
                </dl>
                {t.details ? <p className="wk-words">{t.details}</p> : <p className="muted">No details.</p>}
                {onDefect && (
                  <p>
                    This task came from a defect. {mine && <><Link to={`/quality/defect/${t.defect_id}`}>Open the defect</Link>. </>}It is finished there, or given to somebody else there.
                  </p>
                )}
                {owner && (
                  <div className="document-actions">
                    {mode === "delete" ? (
                      <>
                        <span>Delete this task and its history?</span>
                        <button type="button" className="btn btn-danger" autoFocus disabled={a.busy} onClick={() => void a.act(() => api.ai.team.remove(t.id), "Deleted.").then((ok) => ok && navigate("/team"))}>
                          Yes, delete
                        </button>
                        <button type="button" className="btn" onClick={cancel}>
                          Keep it
                        </button>
                      </>
                    ) : (
                      <>
                        <button ref={last.current === "edit" ? ret.btn : undefined} type="button" className="btn" onClick={() => open("edit")}>
                          Change
                        </button>
                        {(!onDefect || t.status === "done") && (
                          <button ref={last.current === "delete" ? ret.btn : undefined} type="button" className="btn" onClick={() => open("delete")}>
                            Delete
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </>
            )}
        </section>

        <section className="card" aria-labelledby="wk-far">
          <h2 id="wk-far">How far is it?</h2>
          {mine && onDefect && t.status === "done" ? (
            <p>Done. It ended together with the defect.</p>
          ) : mine ? (
            <div className="wk-steps" role="group" aria-label="How far is it?">
              {COLUMNS.filter((c) => !onDefect || c.status !== "done").map((c) => (
                <button key={c.status} type="button" className="wk-step" aria-pressed={t.status === c.status} disabled={a.busy} onClick={() => t.status !== c.status && void a.act(() => api.ai.team.change(t.id, { rev: t.rev, status: c.status }), `Set to: ${c.label}`)}>
                  {c.label}
                </button>
              ))}
            </div>
          ) : (
            <p>{COLUMNS.find((c) => c.status === t.status)!.label}. You can read this task and write a comment.</p>
          )}
        </section>
        <History events={t.history} people={people} again={again} onComment={(text) => api.ai.team.comment(t.id, text)} />
      </div>
    </main>
  );
}
