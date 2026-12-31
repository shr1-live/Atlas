import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { TaskReply, TodoTask } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate, todayIso } from "../lib/format";
import { deleteTasks, didSomething, inOrder, replyLines, TASKS_CHANGED, tasksOff, taskWords } from "../lib/tasks";
import { goesTo, noAi, useLlmStatus } from "../lib/whichAi";
import "../pages.css";

const MAX_TITLE = 200;

function Row({ task, busy, onChange, onDelete }: { task: TodoTask; busy: boolean; onChange: (c: { title?: string; due?: string | null; done?: boolean }) => Promise<boolean>; onDelete: () => Promise<boolean> }) {
  const [mode, setMode] = useState<"show" | "edit" | "delete">("show");
  const [title, setTitle] = useState(task.title);
  const [due, setDue] = useState(task.due ?? "");
  const editBtn = useRef<HTMLButtonElement>(null);
  const moved = useRef(false);
  // the pressed button is gone after a change of mode: the focus goes back to a place that exists
  useEffect(() => {
    if (moved.current && mode === "show") editBtn.current?.focus();
    moved.current = true;
  }, [mode]);
  const late = !task.done && !!task.due && task.due < todayIso();

  if (mode === "edit")
    return (
      <li className="gap">
        <form
          className="todo-form"
          aria-label={`Edit: ${task.title}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) void onChange({ title: title.trim(), due: due || null }).then((ok) => ok && setMode("show"));
          }}
        >
          <label className="field todo-title">
            <span>Task</span>
            <input value={title} maxLength={MAX_TITLE} required autoFocus onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span>Due (optional)</span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy || !title.trim()}>
            Save
          </button>
          <button type="button" className="btn" onClick={() => setMode("show")}>
            Cancel
          </button>
        </form>
      </li>
    );
  return (
    <li className="gap">
      <label className="todo-check">
        <input type="checkbox" checked={task.done} disabled={busy} onChange={(e) => void onChange({ done: e.target.checked })} />
        <span className={task.done ? "todo-done" : undefined}>{task.title}</span>
      </label>
      {task.due && <span className={`chip${late ? " chip-warning" : ""}`}>{late ? `Late, was due ${formatDate(task.due)}` : `Due ${formatDate(task.due)}`}</span>}
      <div className="document-actions">
        {mode === "delete" ? (
          <>
            <span>Delete this task?</span>
            <button type="button" className="btn btn-small btn-danger" autoFocus disabled={busy} aria-label={`Yes, delete: ${task.title}`} onClick={() => void onDelete().then((ok) => ok || setMode("show"))}>
              Yes, delete
            </button>
            <button type="button" className="btn btn-small" onClick={() => setMode("show")}>
              Keep it
            </button>
          </>
        ) : (
          <>
            <button
              ref={editBtn}
              type="button"
              className="btn btn-small"
              disabled={busy}
              aria-label={`Edit: ${task.title}`}
              onClick={() => {
                setTitle(task.title);
                setDue(task.due ?? "");
                setMode("edit");
              }}
            >
              Edit
            </button>
            <button type="button" className="btn btn-small" disabled={busy} aria-label={`Delete: ${task.title}`} onClick={() => setMode("delete")}>
              Delete
            </button>
          </>
        )}
      </div>
    </li>
  );
}

/** The person's own to-do list. It works without any AI; with one, a sentence is enough. */
export function Tasks() {
  const { api } = useApp();
  const llm = useLlmStatus();
  const [tasks, setTasks] = useState<TodoTask[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [said, setSaid] = useState("");
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<TaskReply | null>(null);
  const [note, setNote] = useState("");
  const here = useRef(true);
  const lists = useRef<HTMLDivElement>(null);
  const sayIt = useRef<HTMLInputElement>(null);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  /** `quiet`: after something else failed. The reason for that stays on the page. */
  const load = useCallback(
    async (quiet = false) => {
      try {
        const all = await api.ai.listTasks();
        if (!here.current) return;
        setTasks(all);
        if (!quiet) setError(null);
      } catch (e) {
        if (here.current && !quiet) setError(e);
      }
    },
    [api],
  );
  useEffect(() => {
    void load();
    const again = () => void load();
    window.addEventListener(TASKS_CHANGED, again);
    return () => window.removeEventListener(TASKS_CHANGED, again);
  }, [load]);

  /** The pressed button or box is often gone after the work: a keyboard then starts again at the list and not at the top of the page. */
  const keepPlace = () =>
    window.setTimeout(() => {
      if (here.current && (!document.activeElement || document.activeElement === document.body)) lists.current?.focus({ preventScroll: true });
    });

  /** Do one thing, then show the list as the server has it. */
  async function act(work: () => Promise<unknown>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNote("");
    try {
      await work();
      await load();
      if (here.current) setNote(done);
      return true;
    } catch (e) {
      if (here.current) setError(e);
      await load(true); // a part of it can be done
      return false;
    } finally {
      if (here.current) setBusy(false);
      keepPlace();
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    const words = title.trim();
    if (!words) return;
    if (await act(() => api.ai.addTask(words, due || null), `Added: ${words}`)) {
      // what was typed meanwhile stays
      setTitle((now) => (now.trim() === words ? "" : now));
      setDue((now) => (now === due ? "" : now));
    }
  }

  async function ask(e: FormEvent) {
    e.preventDefault();
    const words = said.trim();
    if (words.length < 2 || asking) return;
    setAsking(true);
    setReply(null);
    setError(null);
    setNote("");
    try {
      const r = await api.ai.askTasks(words, todayIso());
      if (!here.current) return;
      setReply(r);
      if (didSomething(r)) setSaid((now) => (now.trim() === words ? "" : now));
      await load();
    } catch (err) {
      if (here.current) setError(err);
      await load(true);
    } finally {
      if (here.current) setAsking(false);
    }
  }

  async function deleteAsked(list: TodoTask[]) {
    if (await act(() => deleteTasks(api, list), list.length === 1 ? "Deleted 1 task." : `Deleted ${list.length} tasks.`)) setReply(null);
    keepPlace();
  }

  const { open, done } = inOrder(tasks ?? []);
  const rows = (items: TodoTask[], label: string) => (
    <ul className="gap-list" aria-label={label}>
      {items.map((t) => (
        <Row key={t.id} task={t} busy={busy} onChange={(c) => act(() => api.ai.changeTask(t.id, c), c.done === undefined ? "Saved." : c.done ? `Done: ${t.title}` : `Open again: ${t.title}`)} onDelete={() => act(() => deleteTasks(api, [t]), `Deleted: ${t.title}`)} />
      ))}
    </ul>
  );
  const off = tasksOff(error);
  const without = noAi(llm);

  return (
    <main id="main" className="lv-page">
      <h1>Tasks</h1>
      <p className="muted page-lead">Your own to-do list. Nobody else sees it in Atlas, not even an admin.</p>

      <section className="card" aria-labelledby="todo-ask">
        <h2 id="todo-ask">Say it in your words</h2>
        {without ? (
          <p className="muted">No AI is connected now, so this part is off. The form below works without one.</p>
        ) : (
          <>
            <form className="todo-form" onSubmit={(e) => void ask(e)}>
              <label className="field todo-title">
                <span>What should change on your list?</span>
                <input ref={sayIt} value={said} maxLength={500} placeholder="Send the report on Friday, and the invoice is done" aria-describedby="todo-ask-hint" onChange={(e) => setSaid(e.target.value)} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={asking || said.trim().length < 2}>
                {asking ? "Working" : "Do it"}
              </button>
            </form>
            <p id="todo-ask-hint" className="muted small">
              It can add, change and tick. It never deletes: you press the button for that. Your sentence and the titles on your list go to {goesTo(llm)}
            </p>
          </>
        )}
        <div role="status">
          {asking && <p>Atlas is working on your list</p>}
          {reply && (
            <div className="notice notice-info">
              {replyLines(reply).map((l, i) => (
                <p key={i}>{l}</p>
              ))}
              {!reply.trouble && !!reply.tasks?.length && (
                <ul>
                  {reply.tasks.map((t) => (
                    <li key={t.id}>
                      {taskWords(t)}
                      {t.done ? " (done)" : ""}
                    </li>
                  ))}
                </ul>
              )}
              {reply.confirm.length > 0 && <p>Delete {reply.confirm.length === 1 ? "this task" : `these ${reply.confirm.length} tasks`}? {reply.confirm.map(taskWords).join("; ")}</p>}
            </div>
          )}
        </div>
        {!!reply?.confirm.length && (
          <div className="document-actions">
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void deleteAsked(reply.confirm)}>
              Yes, delete
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setReply(null);
                sayIt.current?.focus();
              }}
            >
              Keep
            </button>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="todo-add">
        <h2 id="todo-add">Add a task yourself</h2>
        <form className="todo-form" onSubmit={(e) => void add(e)}>
          <label className="field todo-title">
            <span>Task</span>
            <input value={title} maxLength={MAX_TITLE} required onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="field">
            <span>Due (optional)</span>
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy || !title.trim()}>
            Add
          </button>
        </form>
      </section>

      {error !== null && (
        <ErrorNotice
          error={error}
          message={off}
          // "waking up, trying again" is true for the list only: a change is never sent again by itself
          onRetry={
            tasks || off
              ? undefined
              : () => {
                  setError(null);
                  void load();
                }
          }
        />
      )}
      <p role="status" className={note ? "muted" : "sr-only"}>
        {note}
      </p>
      <div ref={lists} role="group" aria-label="Your list" tabIndex={-1} className="todo-lists">
        {!tasks && error === null && <p role="status">Loading your tasks</p>}
        {tasks && open.length === 0 && (
          <div className="empty-state">
            <h2>Nothing to do</h2>
            <p className="muted">{without ? "Add a task with the form." : "Write a sentence above, or add a task with the form."}</p>
          </div>
        )}
        {open.length > 0 && (
          <section aria-labelledby="todo-open">
            <h2 id="todo-open">To do ({open.length})</h2>
            {rows(open, "Open tasks")}
          </section>
        )}
        {done.length > 0 && (
          <section aria-labelledby="todo-done">
            <h2 id="todo-done">Done ({done.length})</h2>
            {rows(done, "Done tasks")}
          </section>
        )}
      </div>
    </main>
  );
}
