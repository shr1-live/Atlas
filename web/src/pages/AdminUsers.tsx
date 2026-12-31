import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { AdminUser, DepartmentRef, Invite, InviteCreated, Role } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { acceptLink } from "./AcceptInvite";
import { AccessRequests } from "./AccessRequests";
import { useApp } from "../context";
import { formatDate } from "../lib/format";
import "../pages.css";

export const MAX_EXPIRY_DAYS = 30;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES: Role[] = ["employee", "manager", "admin"];

export interface InviteForm {
  email: string;
  role: Role;
  departments: string[];
  expires: string;
}

/** Same rules as the API (AdminEndpoints.CreateInvite). The API is still the real check. */
export function validateInvite(f: InviteForm): Record<string, string> {
  const errs: Record<string, string> = {};
  const email = f.email.trim();
  if (!email) errs.email = "Enter an email address.";
  else if (email.length > 254 || !EMAIL_SHAPE.test(email)) errs.email = "Enter a valid email address.";
  if (f.departments.length === 0 && f.role !== "admin") errs.departments = "Choose at least one department.";
  if (f.expires.trim() !== "") {
    const n = Number(f.expires);
    if (!Number.isInteger(n) || n < 1 || n > MAX_EXPIRY_DAYS)
      errs.expires = `Enter a whole number from 1 to ${MAX_EXPIRY_DAYS}.`;
  }
  return errs;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function AdminUsers() {
  const { api, me } = useApp();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [invites, setInvites] = useState<Invite[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("employee");
  const [depts, setDepts] = useState<string[]>([]);
  const [managerId, setManagerId] = useState("");
  const [expires, setExpires] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<unknown>(null);
  const [created, setCreated] = useState<InviteCreated | null>(null);
  const createdRef = useRef<HTMLDivElement>(null);
  // The button that made the invite (or approved a request) may be gone; focus the one-time token notice.
  useEffect(() => {
    if (created) createdRef.current?.focus();
  }, [created]);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  const isAdmin = me.role === "admin";

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoadError(null);
    try {
      const [u, i] = await Promise.all([api.core.listAdminUsers(), api.core.listInvites()]);
      setUsers(u.items);
      setInvites(i.items);
    } catch (e) {
      setLoadError(e);
    }
  }, [api, isAdmin]);

  useEffect(() => {
    void load();
  }, [load]);

  const departments = useMemo<DepartmentRef[]>(() => {
    const m = new Map<string, DepartmentRef>();
    for (const d of me.departments) m.set(d.slug, d);
    for (const u of users ?? []) for (const d of u.departments) m.set(d.slug, d);
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [users, me.departments]);

  const managers = useMemo(
    () => (users ?? []).filter((u) => u.status === "active" && (u.role === "manager" || u.role === "admin")),
    [users],
  );

  if (!isAdmin) {
    return (
      <main id="main">
        <h1>Users</h1>
        <p className="notice notice-forbidden" role="alert">
          Managing users is for admins. You are not allowed to open this page.
        </p>
      </main>
    );
  }

  const form: InviteForm = { email, role, departments: depts, expires };
  const errs = showErrors ? validateInvite(form) : {};
  const errList = Object.entries(errs);

  async function invite(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    if (Object.keys(validateInvite(form)).length > 0) return;
    setCreating(true);
    setCreateError(null);
    setNotice(null);
    try {
      const made = await api.core.createInvite({
        email: email.trim(),
        role,
        departments: depts,
        manager_id: managerId || null,
        ...(expires.trim() ? { expires_in_days: Number(expires) } : {}),
      });
      setCreated(made);
      setCopyState("idle");
      setEmail("");
      setRole("employee");
      setDepts([]);
      setManagerId("");
      setExpires("");
      setShowErrors(false);
      await load();
    } catch (err) {
      setCreateError(err);
    } finally {
      setCreating(false);
    }
  }

  async function copyToken() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  async function copyLink() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(acceptLink(window.location.origin, created.token));
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  async function revoke(inv: Invite) {
    if (!window.confirm(`Revoke the invite for ${inv.email}? The token will stop working.`)) return;
    setBusy(inv.id);
    setActionError(null);
    setNotice(null);
    try {
      await api.core.revokeInvite(inv.id);
      if (created?.id === inv.id) setCreated(null);
      setNotice(`Revoked the invite for ${inv.email}.`);
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  async function toggle(u: AdminUser) {
    const next = u.status === "active" ? "disabled" : "active";
    const q =
      next === "disabled"
        ? `Disable ${u.display_name}? They will not be able to use Atlas until you enable them again.`
        : `Enable ${u.display_name}? They will be able to use Atlas again.`;
    if (!window.confirm(q)) return;
    setBusy(u.id);
    setActionError(null);
    setNotice(null);
    try {
      await api.core.setUserStatus(u.id, next);
      setNotice(`${u.display_name} is now ${next === "disabled" ? "disabled" : "active"}.`);
      await load();
    } catch (err) {
      setActionError(err);
    } finally {
      setBusy(null);
    }
  }

  const toggleDept = (slug: string) =>
    setDepts((cur) => (cur.includes(slug) ? cur.filter((s) => s !== slug) : [...cur, slug]));

  return (
    <main id="main" className="docs-page people-page">
      <h1>Users</h1>
      <p className="muted page-lead">
        Invite people, approve access requests and set roles. Everyone you add can ask questions as soon as documents exist.
      </p>
      <a className="btn btn-primary docs-jump" href="#inv-email">
        Invite a person
      </a>

      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {actionError !== null && <ErrorNotice error={actionError} />}
      {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}

      <AccessRequests
        departments={departments}
        onApproved={(made) => {
          setCreated(made);
          setCopyState("idle");
          void load();
        }}
      />

      <section aria-labelledby="users-h">
        <h2 id="users-h">People</h2>
        {!users && !loadError && (
          <>
            <p role="status">Loading people</p>
            <div className="skeleton" aria-hidden="true" />
          </>
        )}
        {users && users.length === 0 && (
          <div className="card lv-empty">
            <h3>No people yet</h3>
            <p className="muted">Use "Invite a person" on this page to add the first one.</p>
          </div>
        )}
        {users && users.length > 0 && (
          <ul className="cards" aria-label="People">
            {users.map((u) => {
              const self = u.id === me.id;
              return (
                <li key={u.id} className="card">
                  <div className="document-head">
                    <h3 className="document-title">{u.display_name}</h3>
                    <span className={`chip ${u.status === "active" ? "chip-active" : "chip-disabled"}`}>
                      Status: {cap(u.status)}
                    </span>
                  </div>
                  <dl className="document-meta">
                    <div>
                      <dt>Email</dt>
                      <dd>{u.email}</dd>
                    </div>
                    <div>
                      <dt>Role</dt>
                      <dd>
                        <span className={`chip chip-role-${u.role}`}>{cap(u.role)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Departments</dt>
                      <dd>{u.departments.length ? u.departments.map((d) => d.name).join(", ") : "None"}</dd>
                    </div>
                  </dl>
                  <div className="document-actions">
                    <button
                      type="button"
                      className={`btn btn-small ${u.status === "active" ? "btn-danger" : ""}`}
                      disabled={busy === u.id || (self && u.status === "active")}
                      onClick={() => void toggle(u)}
                      aria-label={`${u.status === "active" ? "Disable" : "Enable"} ${u.display_name}`}
                      aria-describedby={self ? `self-${u.id}` : undefined}
                    >
                      {busy === u.id ? "Saving" : u.status === "active" ? "Disable" : "Enable"}
                    </button>
                    {self && (
                      <span id={`self-${u.id}`} className="muted small">
                        This is you. You cannot disable your own account.
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="invites-h">
        <h2 id="invites-h">Invites</h2>
        {!invites && !loadError && <div className="skeleton" aria-hidden="true" />}
        {invites && invites.length === 0 && (
          <div className="card lv-empty">
            <h3>No invites yet</h3>
            <p className="muted">Invites you create show here with their status.</p>
          </div>
        )}
        {invites && invites.length > 0 && (
          <ul className="cards" aria-label="Invites">
            {invites.map((i) => (
              <li key={i.id} className="card">
                <div className="document-head">
                  <h3 className="document-title">{i.email}</h3>
                  <span
                    className={`chip ${i.status === "pending" ? "chip-pending" : i.status === "accepted" ? "chip-approved" : "chip-" + i.status}`}
                  >
                    Status: {cap(i.status)}
                  </span>
                </div>
                <dl className="document-meta">
                  <div>
                    <dt>Role</dt>
                    <dd>
                      <span className={`chip chip-role-${i.role}`}>{cap(i.role)}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>Departments</dt>
                    <dd>{i.departments.length ? i.departments.map((d) => d.name).join(", ") : "None"}</dd>
                  </div>
                  <div>
                    <dt>Expires</dt>
                    <dd>{formatDate(i.expires_at.slice(0, 10))}</dd>
                  </div>
                </dl>
                {i.status === "pending" && (
                  <div className="document-actions">
                    <button
                      type="button"
                      className="btn btn-small btn-danger"
                      disabled={busy === i.id}
                      onClick={() => void revoke(i)}
                      aria-label={`Revoke invite for ${i.email}`}
                    >
                      {busy === i.id ? "Revoking" : "Revoke"}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="invite-h" className="card docs-add">
        <h2 id="invite-h">Invite a person</h2>
        <form onSubmit={(e) => void invite(e)} aria-label="Invite a person" className="stack" noValidate>
          {errList.length > 0 && (
            <div className="notice notice-error" role="alert" tabIndex={-1}>
              <p className="notice-title">Fix the invite form</p>
              <ul>
                {errList.map(([k, m]) => (
                  <li key={k}>{m}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="row row-wide">
            <div className="field">
              <label htmlFor="inv-email">Email</label>
              <input
                id="inv-email"
                type="email"
                autoComplete="off"
                value={email}
                maxLength={254}
                onChange={(e) => setEmail(e.target.value)}
                aria-invalid={errs.email ? true : undefined}
                aria-describedby={errs.email ? "inv-email-err" : undefined}
              />
              {errs.email && (
                <span id="inv-email-err" className="field-error">
                  {errs.email}
                </span>
              )}
            </div>
            <div className="field">
              <label htmlFor="inv-role">Role</label>
              <select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {cap(r)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <fieldset className="field" aria-describedby={errs.departments ? "inv-dept-err" : undefined}>
            <legend>Departments</legend>
            <div className="row">
              {departments.map((d) => (
                <label key={d.slug} className="radio">
                  <input type="checkbox" checked={depts.includes(d.slug)} onChange={() => toggleDept(d.slug)} />
                  {d.name}
                </label>
              ))}
            </div>
            {errs.departments && (
              <span id="inv-dept-err" className="field-error">
                {errs.departments}
              </span>
            )}
          </fieldset>
          <div className="row row-wide">
            <div className="field">
              <label htmlFor="inv-manager">Manager (optional)</label>
              <select id="inv-manager" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
                <option value="">No manager</option>
                {managers.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="inv-expires">Expires in days (optional)</label>
              <input
                id="inv-expires"
                inputMode="numeric"
                value={expires}
                placeholder="7"
                onChange={(e) => setExpires(e.target.value)}
                aria-invalid={errs.expires ? true : undefined}
                aria-describedby={errs.expires ? "inv-expires-err" : "inv-expires-hint"}
              />
              <span id="inv-expires-hint" className="muted small">
                1 to {MAX_EXPIRY_DAYS} days. Empty means 7.
              </span>
              {errs.expires && (
                <span id="inv-expires-err" className="field-error">
                  {errs.expires}
                </span>
              )}
            </div>
          </div>
          {createError !== null && <ErrorNotice error={createError} />}
          <button type="submit" className="btn btn-primary" disabled={creating}>
            {creating ? "Creating" : "Create invite"}
          </button>
        </form>

        {created && (
          <div className="notice notice-warning stack" role="status" aria-label="New invite token" tabIndex={-1} ref={createdRef}>
            <p className="notice-title">Invite created for {created.email}</p>
            <p>
              <strong>This token is shown only once.</strong> It is not shown again and cannot be looked up later. Copy
              it now and send it to the person yourself. No email is sent.
            </p>
            <p>
              Send them this link (the token after the # is not sent to any server when they open it):
            </p>
            <p>
              <code className="token" data-testid="invite-link">
                {acceptLink(window.location.origin, created.token)}
              </code>
            </p>
            <p>
              <code className="token" data-testid="invite-token">
                {created.token}
              </code>
            </p>
            <div className="row">
              <button type="button" className="btn" onClick={() => void copyLink()}>
                Copy invite link
              </button>
              <button type="button" className="btn" onClick={() => void copyToken()}>
                Copy token
              </button>
              <button type="button" className="btn" onClick={() => setCreated(null)}>
                I have saved the token
              </button>
            </div>
            {copyState === "copied" && <p role="status">Copied to the clipboard.</p>}
            {copyState === "failed" && <p role="status">Could not copy. Select the token above and copy it by hand.</p>}
          </div>
        )}
      </section>
    </main>
  );
}
