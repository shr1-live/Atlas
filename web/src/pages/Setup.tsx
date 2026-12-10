import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Api, LeaveType, SetupDepartment, SetupHoliday, SetupOverview } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate, formatDays } from "../lib/format";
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

/* ===== Leave types ===== */
function parseMaxDays(raw: string): number | null {
  const n = Number(raw);
  return raw.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 60 ? n : null;
}

function LeaveTypeFields({
  prefix,
  name,
  setName,
  max,
  setMax,
  approval,
  setApproval,
  errs,
}: {
  prefix: string;
  name: string;
  setName: (v: string) => void;
  max: string;
  setMax: (v: string) => void;
  approval: boolean;
  setApproval: (v: boolean) => void;
  errs: { name?: string; max?: string };
}) {
  return (
    <>
      <div className="field">
        <label htmlFor={`${prefix}-name`}>Name</label>
        <input
          id={`${prefix}-name`}
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={errs.name ? true : undefined}
          aria-describedby={errs.name ? `${prefix}-name-err` : undefined}
        />
        {errs.name && (
          <span id={`${prefix}-name-err`} className="field-error" role="alert">
            {errs.name}
          </span>
        )}
      </div>
      <div className="field field-narrow">
        <label htmlFor={`${prefix}-max`}>Most days in one request</label>
        <input
          id={`${prefix}-max`}
          type="number"
          inputMode="numeric"
          min={1}
          max={60}
          step={1}
          value={max}
          onChange={(e) => setMax(e.target.value)}
          aria-invalid={errs.max ? true : undefined}
          aria-describedby={errs.max ? `${prefix}-max-err` : `${prefix}-max-hint`}
        />
        {errs.max ? (
          <span id={`${prefix}-max-err`} className="field-error" role="alert">
            {errs.max}
          </span>
        ) : (
          <span id={`${prefix}-max-hint`} className="muted small">
            1 to 60
          </span>
        )}
      </div>
      <label className="setup-check-field" htmlFor={`${prefix}-approval`}>
        <input
          id={`${prefix}-approval`}
          type="checkbox"
          checked={approval}
          onChange={(e) => setApproval(e.target.checked)}
        />
        Needs a manager's approval
      </label>
    </>
  );
}

function validateType(name: string, max: string): { name?: string; max?: string } {
  const errs: { name?: string; max?: string } = {};
  const n = name.trim();
  if (n.length < 1 || n.length > 60) errs.name = "Give a name of 1 to 60 characters.";
  if (parseMaxDays(max) === null) errs.max = "Give a whole number of days from 1 to 60.";
  return errs;
}

function LeaveTypesCard({ data, api, reload }: CardProps) {
  const [name, setName] = useState("");
  const [max, setMax] = useState("20");
  const [approval, setApproval] = useState(true);
  const [errs, setErrs] = useState<{ name?: string; max?: string }>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [eName, setEName] = useState("");
  const [eMax, setEMax] = useState("");
  const [eApproval, setEApproval] = useState(true);
  const [eErrs, setEErrs] = useState<{ name?: string; max?: string }>({});
  const { busy, run, feedback } = useAction(reload);
  const lastEdit = useRef<string | null>(null);

  useEffect(() => {
    if (editing) {
      lastEdit.current = editing;
      document.getElementById(`lt-edit-${editing}-name`)?.focus();
    } else if (lastEdit.current) {
      document.getElementById(`lt-edit-btn-${lastEdit.current}`)?.focus();
      lastEdit.current = null;
    }
  }, [editing]);

  async function add(e: FormEvent) {
    e.preventDefault();
    const v = validateType(name, max);
    setErrs(v);
    if (Object.keys(v).length > 0) return;
    const ok = await run("add", async () => {
      const t = await api.core.setup.createLeaveType({
        name: name.trim(),
        max_days_per_request: parseMaxDays(max) as number,
        needs_approval: approval,
      });
      return `Added the ${t.name} leave type.`;
    });
    if (ok) {
      setName("");
      setMax("20");
      setApproval(true);
    }
  }

  async function save(e: FormEvent, t: LeaveType) {
    e.preventDefault();
    const v = validateType(eName, eMax);
    setEErrs(v);
    if (Object.keys(v).length > 0) return;
    const ok = await run(t.id, async () => {
      const out = await api.core.setup.updateLeaveType(t.id, {
        name: eName.trim(),
        max_days_per_request: parseMaxDays(eMax) as number,
        needs_approval: eApproval,
      });
      return `Saved ${out.name}.`;
    });
    if (ok) setEditing(null);
  }

  return (
    <Card
      id="setup-leave-types"
      title="Leave types"
      intro="The kinds of leave people can ask for. Leave types cannot be deleted, but you can change them."
    >
      {data.leave_types.length === 0 ? (
        <p className="setup-empty">No leave types yet. Add the first one below, for example Annual leave.</p>
      ) : (
        <ul className="setup-list" aria-label="Leave types">
          {data.leave_types.map((t) => (
            <li key={t.id} className="setup-item">
              {editing === t.id ? (
                <form className="setup-form" onSubmit={(e) => void save(e, t)} noValidate aria-label={`Change ${t.name}`}>
                  <LeaveTypeFields
                    prefix={`lt-edit-${t.id}`}
                    name={eName}
                    setName={setEName}
                    max={eMax}
                    setMax={setEMax}
                    approval={eApproval}
                    setApproval={setEApproval}
                    errs={eErrs}
                  />
                  <div className="setup-actions">
                    <button type="submit" className="btn btn-primary" disabled={busy !== null}>
                      {busy === t.id ? "Saving" : "Save"}
                    </button>
                    <button type="button" className="btn" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div>
                    <h3>{t.name}</h3>
                    <p className="muted small">
                      {t.max_days_per_request ? `Up to ${formatDays(t.max_days_per_request)} in one request` : "No limit per request"}
                      {". "}
                      {t.needs_approval ? "Needs a manager's approval." : "No approval needed."}
                    </p>
                  </div>
                  <button
                    type="button"
                    id={`lt-edit-btn-${t.id}`}
                    className="btn btn-small"
                    aria-label={`Change ${t.name}`}
                    disabled={busy !== null}
                    onClick={() => {
                      setEditing(t.id);
                      setEName(t.name);
                      setEMax(t.max_days_per_request ? String(t.max_days_per_request) : "");
                      setEApproval(t.needs_approval);
                      setEErrs({});
                    }}
                  >
                    Change
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <h3 className="setup-sub">Add a leave type</h3>
      <form className="setup-form" onSubmit={(e) => void add(e)} noValidate aria-label="Add a leave type">
        <LeaveTypeFields
          prefix="lt-new"
          name={name}
          setName={setName}
          max={max}
          setMax={setMax}
          approval={approval}
          setApproval={setApproval}
          errs={errs}
        />
        <button type="submit" className="btn btn-primary" disabled={busy !== null}>
          {busy === "add" ? "Adding" : "Add leave type"}
        </button>
      </form>
      {feedback}
    </Card>
  );
}

/* ===== Yearly allowance ===== */
function AllowanceRow({ t, data, api, reload }: CardProps & { t: LeaveType }) {
  const [days, setDays] = useState(t.code === "annual" ? "25" : "10");
  const [err, setErr] = useState<string | null>(null);
  const { busy, run, feedback } = useAction(reload);
  const a = data.allowance.find((x) => x.leave_type_id === t.id);
  const total = a ? a.people_with_balance + a.people_without_balance : data.people.active;
  const id = `allow-${t.id}`;

  async function give(e: FormEvent) {
    e.preventDefault();
    const n = Number(days);
    if (days.trim() === "" || !Number.isFinite(n) || n < 0 || n > 365 || !Number.isInteger(n * 2))
      return setErr("Give 0 to 365 days, in steps of half a day.");
    setErr(null);
    const year = data.year;
    await run("give", async () => {
      const r = await api.core.setup.applyAllowance({ leave_type_id: t.id, year, entitled_days: n });
      return (
        `${plural(r.created, "person", "people")} got ${formatDays(n)} of ${t.name} for ${year}. ` +
        `${plural(r.skipped, "person", "people")} already had a balance and ${r.skipped === 1 ? "was" : "were"} not changed.`
      );
    });
  }

  return (
    <li className="setup-item">
      <div>
        <h3>{t.name}</h3>
        <p className="muted small">
          {a
            ? a.people_without_balance === 0
              ? `Everyone (${plural(total, "person", "people")}) has a balance for ${data.year}.`
              : `${a.people_with_balance} of ${plural(total, "person", "people")} have a balance for ${data.year}. ${a.people_without_balance} still need one.`
            : `No numbers for ${data.year} yet.`}
        </p>
      </div>
      <form className="setup-form" onSubmit={(e) => void give(e)} noValidate aria-label={`Yearly allowance for ${t.name}`}>
        <div className="field field-narrow">
          <label htmlFor={`${id}-days`}>Days for each person</label>
          <input
            id={`${id}-days`}
            type="number"
            inputMode="decimal"
            min={0}
            max={365}
            step={0.5}
            value={days}
            onChange={(e) => setDays(e.target.value)}
            aria-invalid={err ? true : undefined}
            aria-describedby={err ? `${id}-err` : undefined}
          />
          {err && (
            <span id={`${id}-err`} className="field-error" role="alert">
              {err}
            </span>
          )}
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy !== null}
          aria-label={`Give to everyone without one: ${t.name}`}
        >
          {busy ? "Giving" : "Give to everyone without one"}
        </button>
      </form>
      <div className="setup-feedback">{feedback}</div>
    </li>
  );
}

function AllowanceCard(props: CardProps) {
  const { data } = props;
  return (
    <Card
      id="setup-allowance"
      title={`Yearly allowance for ${data.year}`}
      intro="Give each person their leave days for the year. This only adds a balance for people who have none for that leave type and year. It never changes a balance someone already has."
    >
      {data.leave_types.length === 0 ? (
        <p className="setup-empty">Add a leave type first. Then you can give everyone their days.</p>
      ) : (
        <ul className="setup-list" aria-label="Yearly allowance">
          {data.leave_types.map((t) => (
            <AllowanceRow key={t.id} t={t} {...props} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/* ===== Holidays ===== */
function HolidaysCard({ data, api, reload }: CardProps) {
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [errs, setErrs] = useState<{ date?: string; name?: string }>({});
  const { busy, run, feedback } = useAction(reload);

  async function add(e: FormEvent) {
    e.preventDefault();
    const v: { date?: string; name?: string } = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) v.date = "Choose a date.";
    const n = name.trim();
    if (n.length < 1 || n.length > 80) v.name = "Give a holiday name of 1 to 80 characters.";
    setErrs(v);
    if (Object.keys(v).length > 0) return;
    const ok = await run("add", async () => {
      const h = await api.core.setup.addHoliday(date, n);
      return `Added ${h.name} on ${formatDate(h.date)}.`;
    });
    if (ok) {
      setDate("");
      setName("");
    }
  }

  async function remove(h: SetupHoliday) {
    if (!window.confirm(`Remove ${h.name} on ${formatDate(h.date)}? People will need a leave day for it again.`)) return;
    await run(h.date, async () => {
      await api.core.setup.removeHoliday(h.date);
      return `Removed ${h.name} on ${formatDate(h.date)}.`;
    });
  }

  return (
    <Card
      id="setup-holidays"
      title={`Holidays in ${data.year}`}
      intro="Public holidays are not counted as leave days."
    >
      {data.holidays.length === 0 ? (
        <p className="setup-empty">No holidays for {data.year} yet. Add them below.</p>
      ) : (
        <ul className="setup-list" aria-label={`Holidays in ${data.year}`}>
          {data.holidays.map((h) => (
            <li key={h.date} className="setup-item">
              <div>
                <h3>{h.name}</h3>
                <p className="muted small">{formatDate(h.date)}</p>
              </div>
              <button
                type="button"
                className="btn btn-small btn-danger"
                disabled={busy !== null}
                aria-label={`Remove ${h.name} on ${formatDate(h.date)}`}
                onClick={() => void remove(h)}
              >
                {busy === h.date ? "Removing" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h3 className="setup-sub">Add a holiday</h3>
      <form className="setup-form" onSubmit={(e) => void add(e)} noValidate aria-label="Add a holiday">
        <div className="field field-narrow">
          <label htmlFor="hol-date">Date</label>
          <input
            id="hol-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-invalid={errs.date ? true : undefined}
            aria-describedby={errs.date ? "hol-date-err" : undefined}
          />
          {errs.date && (
            <span id="hol-date-err" className="field-error" role="alert">
              {errs.date}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="hol-name">Holiday name</label>
          <input
            id="hol-name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={errs.name ? true : undefined}
            aria-describedby={errs.name ? "hol-name-err" : undefined}
          />
          {errs.name && (
            <span id="hol-name-err" className="field-error" role="alert">
              {errs.name}
            </span>
          )}
        </div>
        <button type="submit" className="btn btn-primary" disabled={busy !== null}>
          {busy === "add" ? "Adding" : "Add holiday"}
        </button>
      </form>
      {feedback}
    </Card>
  );
}

/* ===== Checklist ===== */
export function checklist(d: SetupOverview): { id: string; label: string; done: boolean; detail: string }[] {
  const missing = d.allowance.reduce((n, a) => n + a.people_without_balance, 0);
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
    {
      id: "setup-leave-types",
      label: "Leave types added",
      done: d.leave_types.length > 0,
      detail: d.leave_types.length > 0 ? `${plural(d.leave_types.length, "leave type", "leave types")}.` : "Add at least one.",
    },
    {
      id: "setup-allowance",
      label: `Yearly allowance given to everyone for ${d.year}`,
      done: d.leave_types.length > 0 && missing === 0,
      detail:
        d.leave_types.length === 0
          ? "Add a leave type first."
          : missing === 0
            ? "Everyone has a balance for every leave type."
            : `${plural(missing, "balance is", "balances are")} missing.`,
    },
    {
      id: "setup-holidays",
      label: `Holidays added for ${d.year}`,
      done: d.holidays.length > 0,
      detail: d.holidays.length > 0 ? `${plural(d.holidays.length, "holiday", "holidays")}.` : "None yet.",
    },
    {
      id: "setup-people",
      label: "People have a manager",
      done: d.people.without_manager === 0,
      detail:
        d.people.without_manager === 0
          ? "Everyone has a manager."
          : `${plural(d.people.without_manager, "person has", "people have")} no manager. Set managers on the Users page; the most senior people may have none.`,
    },
  ];
}

export function Setup() {
  const { api, me } = useApp();
  const thisYear = new Date().getUTCFullYear();
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState<SetupOverview | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);

  const latest = useRef(0);
  const load = useCallback(async () => {
    if (me.role !== "admin") return;
    const token = ++latest.current; // an older answer must never overwrite a newer one
    setLoadError(null);
    setLoading(true);
    try {
      const d = await api.core.setup.overview(year);
      if (token === latest.current) setData(d);
    } catch (e) {
      if (token === latest.current) setLoadError(e);
    } finally {
      if (token === latest.current) setLoading(false);
    }
  }, [api, me.role, year]);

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

      <div className="setup-year">
        <div className="field">
          <label htmlFor="setup-year">Year</label>
          <select id="setup-year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            <option value={thisYear}>{thisYear} (this year)</option>
            <option value={thisYear + 1}>{thisYear + 1} (next year)</option>
          </select>
        </div>
        <p className="muted small setup-busy" role="status">
          {loading && data ? "Loading" : ""}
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
                  {i.id === "setup-people" ? (
                    <span className="setup-check-label">{i.label}</span>
                  ) : (
                    <a href={`#${i.id}`}>{i.label}</a>
                  )}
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
          <LeaveTypesCard {...props} />
          <AllowanceCard {...props} />
          <HolidaysCard {...props} />
        </>
      )}
    </main>
  );
}
