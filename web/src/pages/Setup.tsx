import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Api, SetupDepartment, SetupOverview } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import "../setup.css";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One write at a time per card: busy key, then a success line or the API error, shown inside that card. */
function useAction(reload: () => Promise<void>) {
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const run = useCallback(
    async (key: string, fn: () => Promise<string>): Promise<boolean> => {
      setBusy(key);
      setNotice(null);
      setError(null);
      try {
        const text = await fn();
        await reload();
        setNotice(text);
        return true;
      } catch (e) {
        setError(e);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [reload],
  );
  const feedback = (
    <>
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {error !== null && <ErrorNotice error={error} />}
    </>
  );
  return { busy, run, feedback };
}

interface CardProps {
  data: SetupOverview;
  api: Api;
  reload: () => Promise<void>;
}

function Card({ id, title, intro, children }: { id: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="card setup-card" aria-labelledby={`${id}-h`} tabIndex={-1}>
      <h2 id={`${id}-h`}>{title}</h2>
      {intro && <p className="muted">{intro}</p>}
      {children}
    </section>
  );
}

/* ===== Company ===== */
function CompanyCard({ data, api, reload }: CardProps) {
  const [name, setName] = useState(data.org.name);
  const [err, setErr] = useState<string | null>(null);
  const { busy, run, feedback } = useAction(reload);
  useEffect(() => setName(data.org.name), [data.org.name]);

  async function save(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (n.length < 1 || n.length > 80) return setErr("Give a company name of 1 to 80 characters.");
    setErr(null);
    await run("org", async () => {
      const org = await api.core.setup.renameOrg(n);
      return `Saved. The company is now called ${org.name}.`;
    });
  }

  return (
    <Card id="setup-company" title="Company" intro="The name people see in Atlas.">
      <form className="setup-form" onSubmit={(e) => void save(e)} noValidate aria-label="Company name">
        <div className="field">
          <label htmlFor="org-name">Company name</label>
          <input
            id="org-name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? "org-name-err" : undefined}
          />
          {err && (
            <span id="org-name-err" className="field-error" role="alert">
              {err}
            </span>
          )}
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy !== null}>
          {busy ? "Saving" : "Save name"}
        </button>
      </form>
      {feedback}
    </Card>
  );
}

/* ===== Departments ===== */
function DepartmentsCard({ data, api, reload }: CardProps) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editErr, setEditErr] = useState<string | null>(null);
  const { busy, run, feedback } = useAction(reload);
  const lastEdit = useRef<string | null>(null);

  // Keyboard users: the Rename button is swapped for a form, so focus moves on purpose and comes back after.
  useEffect(() => {
    if (editing) {
      lastEdit.current = editing;
      document.getElementById(`dept-rename-${editing}`)?.focus();
    } else if (lastEdit.current) {
      document.getElementById(`dept-rename-btn-${lastEdit.current}`)?.focus();
      lastEdit.current = null;
    }
  }, [editing]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const n = name.trim();
    if (n.length < 1 || n.length > 60) return setErr("Give a department name of 1 to 60 characters.");
    setErr(null);
    const ok = await run("add", async () => {
      const d = await api.core.setup.createDepartment(n);
      return `Added the ${d.name} department.`;
    });
    if (ok) setName("");
  }

  async function rename(e: FormEvent, d: SetupDepartment) {
    e.preventDefault();
    const n = editName.trim();
    if (n.length < 1 || n.length > 60) return setEditErr("Give a name of 1 to 60 characters.");
    setEditErr(null);
    const ok = await run(d.id, async () => {
      const out = await api.core.setup.renameDepartment(d.id, n);
      return `Renamed ${d.name} to ${out.name}.`;
    });
    if (ok) setEditing(null);
  }

  return (
    <Card
      id="setup-departments"
      title="Departments"
      intro="People and documents belong to departments. Departments cannot be deleted, but you can rename them."
    >
      {data.departments.length === 0 ? (
        <p className="setup-empty">No departments yet. Add the first one below.</p>
      ) : (
        <ul className="setup-list" aria-label="Departments">
          {data.departments.map((d) => (
            <li key={d.id} className="setup-item">
              {editing === d.id ? (
                <form className="setup-form" onSubmit={(e) => void rename(e, d)} noValidate aria-label={`Rename ${d.name}`}>
                  <div className="field">
                    <label htmlFor={`dept-rename-${d.id}`}>New name for {d.name}</label>
                    <input
                      id={`dept-rename-${d.id}`}
                      value={editName}
                      maxLength={60}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-invalid={editErr ? true : undefined}
                      aria-describedby={editErr ? "dept-rename-err" : undefined}
                    />
                    {editErr && (
                      <span id="dept-rename-err" className="field-error" role="alert">
                        {editErr}
                      </span>
                    )}
                  </div>
                  <div className="setup-actions">
                    <button type="submit" className="btn btn-primary" disabled={busy !== null}>
                      {busy === d.id ? "Saving" : "Save"}
                    </button>
                    <button type="button" className="btn" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div>
                    <h3>{d.name}</h3>
                    <p className="muted small">{plural(d.people, "person", "people")}</p>
                  </div>
                  <button
                    type="button"
                    id={`dept-rename-btn-${d.id}`}
                    className="btn btn-small"
                    aria-label={`Rename ${d.name}`}
                    disabled={busy !== null}
                    onClick={() => {
                      setEditing(d.id);
                      setEditName(d.name);
                      setEditErr(null);
                    }}
                  >
                    Rename
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <h3 className="setup-sub">Add a department</h3>
      <form className="setup-form" onSubmit={(e) => void add(e)} noValidate aria-label="Add a department">
        <div className="field">
          <label htmlFor="dept-name">Department name</label>
          <input
            id="dept-name"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? "dept-name-err" : undefined}
          />
          {err && (
            <span id="dept-name-err" className="field-error" role="alert">
              {err}
            </span>
          )}
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy !== null}>
          {busy === "add" ? "Adding" : "Add department"}
        </button>
      </form>
      {feedback}
    </Card>
  );
}

/* ===== Checklist ===== */
export function checklist(d: SetupOverview): { id: string; label: string; done: boolean; detail: string }[] {
  return [
    {
      id: "setup-company",
      label: "Company named",
      done: d.org.name.trim().length > 0,
      detail: d.org.name.trim() ? `Called ${d.org.name}.` : "Give the company a name.",
    },
    {
      id: "setup-departments",
      label: "Departments added",
      done: d.departments.length > 0,
      detail: d.departments.length > 0 ? `${plural(d.departments.length, "department", "departments")}.` : "Add at least one.",
    },
  ];
}

export function Setup() {
  const { api, me } = useApp();
  const [data, setData] = useState<SetupOverview | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [, setLoading] = useState(false);

  const latest = useRef(0);
  const load = useCallback(async () => {
    if (me.role !== "admin") return;
    const token = ++latest.current; // an older answer must never overwrite a newer one
    setLoadError(null);
    setLoading(true);
    try {
      const d = await api.core.setup.overview();
      if (token === latest.current) setData(d);
    } catch (e) {
      if (token === latest.current) setLoadError(e);
    } finally {
      if (token === latest.current) setLoading(false);
    }
  }, [api, me.role]);

  useEffect(() => {
    void load();
  }, [load]);

  if (me.role !== "admin") {
    return (
      <main id="main">
        <h1>Setup</h1>
        <p className="notice notice-forbidden" role="alert">
          Setup is for admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  const items = data ? checklist(data) : [];
  const open = items.filter((i) => !i.done).length;
  const props = data ? { data, api, reload: load } : null;

  return (
    <main id="main" className="setup">
      <div>
        <h1>Setup</h1>
        <p className="setup-lead">
          Set Atlas up for your company here, without any database work. Go through the steps below in order. You can come
          back and change things at any time.
        </p>
      </div>

      {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}
      {!data && !loadError && (
        <div>
          <p role="status">Loading setup</p>
          <div className="skeleton" aria-hidden="true" />
        </div>
      )}

      {data && props && (
        <>
          <section className="card" aria-labelledby="setup-check-h">
            <h2 id="setup-check-h">Checklist</h2>
            <p className="muted">
              {open === 0 ? "Everything is set up." : `${plural(open, "step needs", "steps need")} attention.`}
            </p>
            <ul className="setup-check" aria-label="Setup checklist">
              {items.map((i) => (
                <li key={i.id}>
                  <a href={`#${i.id}`}>{i.label}</a>
                  <span className={`chip ${i.done ? "setup-chip-done" : "setup-chip-todo"}`}>
                    {i.done ? "Done" : "Needs attention"}
                  </span>
                  <p className="muted small">{i.detail}</p>
                </li>
              ))}
            </ul>
          </section>
          <CompanyCard {...props} />
          <DepartmentsCard {...props} />
        </>
      )}
    </main>
  );
}
