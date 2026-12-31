import { useCallback, useEffect, useState } from "react";
import type { AccessRequestItem, DepartmentRef, InviteCreated, Role } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate } from "../lib/format";
import "../pages.css";

const ROLES: Role[] = ["employee", "manager", "admin"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Pick the department whose name or slug matches what the person typed; else the first one. A guess the admin can change. */
export function guessDepartment(typed: string | null, departments: DepartmentRef[]): string {
  const t = (typed ?? "").trim().toLowerCase();
  const hit = t ? departments.find((d) => d.name.toLowerCase() === t || d.slug === t) : undefined;
  return (hit ?? departments[0])?.slug ?? "";
}

/**
 * Pending access requests (admin only). Everything in a request was typed by a stranger, so it is shown as plain text only.
 * Approve makes the normal invite with the role and department chosen here; the token comes back once, like any invite.
 */
export function AccessRequests({
  departments,
  onApproved,
}: {
  departments: DepartmentRef[];
  onApproved: (invite: InviteCreated) => void;
}) {
  const { api } = useApp();
  const [items, setItems] = useState<AccessRequestItem[] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // the admin's choice per request: role and department
  const [choice, setChoice] = useState<Record<string, { role: Role; dept: string }>>({});

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setItems((await api.core.listAccessRequests("pending")).items);
    } catch (e) {
      setLoadError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const pick = (r: AccessRequestItem) => choice[r.id] ?? { role: "employee" as Role, dept: guessDepartment(r.department, departments) };
  const setPick = (r: AccessRequestItem, patch: Partial<{ role: Role; dept: string }>) =>
    setChoice((c) => ({ ...c, [r.id]: { ...pick(r), ...patch } }));

  async function approve(r: AccessRequestItem) {
    const p = pick(r);
    if (!p.dept && p.role !== "admin") {
      setActionError(null);
      setNotice("Choose a department before approving.");
      return;
    }
    setBusy(r.id);
    setActionError(null);
    setNotice(null);
    try {
      const made = await api.core.approveAccessRequest(r.id, { role: p.role, departments: p.dept ? [p.dept] : [] });
      onApproved(made);
      setNotice(`Approved ${r.full_name}. Send them the invite link shown under "Invite a person" (${window.location.origin}/accept-invite#token=...). The token is shown once.`);
      await load();
    } catch (err) {
      setActionError(err);
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function reject(r: AccessRequestItem) {
    if (!window.confirm(`Reject the request from ${r.full_name}? No invite will be made.`)) return;
    setBusy(r.id);
    setActionError(null);
    setNotice(null);
    try {
      await api.core.rejectAccessRequest(r.id);
      setNotice(`Rejected the request from ${r.full_name}.`);
      await load();
    } catch (err) {
      setActionError(err);
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="access-h">
      <h2 id="access-h">Access requests</h2>
      <p className="muted small">
        People who asked for access on the sign-in page. A request is only a note: nobody gets an account until you approve it
        and they sign in with the invite.
      </p>
      {notice && (
        <p className="notice notice-success" role="status">
          {notice}
        </p>
      )}
      {actionError !== null && <ErrorNotice error={actionError} />}
      {loadError !== null && <ErrorNotice error={loadError} onRetry={() => void load()} />}
      {!items && !loadError && (
        <>
          <p role="status">Loading access requests</p>
          <div className="skeleton" aria-hidden="true" />
        </>
      )}
      {items && items.length === 0 && (
        <div className="card lv-empty">
          <h3>No pending requests.</h3>
          <p className="muted">When someone asks for access on the sign-in page, it shows up here.</p>
        </div>
      )}
      {items && items.length > 0 && (
        <ul className="cards" aria-label="Access requests">
          {items.map((r) => {
            const p = pick(r);
            return (
              <li key={r.id} className="card stack">
                <div className="document-head">
                  <h3 className="document-title">{r.full_name}</h3>
                  <span className="chip chip-pending">Status: Pending</span>
                </div>
                <dl className="document-meta">
                  <div>
                    <dt>Email</dt>
                    <dd>{r.email}</dd>
                  </div>
                  <div>
                    <dt>Department they typed</dt>
                    <dd>{r.department ?? "Not given"}</dd>
                  </div>
                  <div>
                    <dt>Asked on</dt>
                    <dd>{formatDate(r.created_at.slice(0, 10))}</dd>
                  </div>
                  <div>
                    <dt>Reason</dt>
                    <dd className="plain-text">{r.reason ?? "Not given"}</dd>
                  </div>
                </dl>
                <div className="row">
                  <div className="field">
                    <label htmlFor={`ar-role-${r.id}`}>Role for {r.full_name}</label>
                    <select id={`ar-role-${r.id}`} value={p.role} onChange={(e) => setPick(r, { role: e.target.value as Role })}>
                      {ROLES.map((x) => (
                        <option key={x} value={x}>
                          {cap(x)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor={`ar-dept-${r.id}`}>Department for {r.full_name}</label>
                    <select id={`ar-dept-${r.id}`} value={p.dept} onChange={(e) => setPick(r, { dept: e.target.value })}>
                      {p.role === "admin" && <option value="">No department</option>}
                      {departments.map((d) => (
                        <option key={d.slug} value={d.slug}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="document-actions">
                  <button
                    type="button"
                    className="btn btn-small btn-primary"
                    disabled={busy === r.id}
                    onClick={() => void approve(r)}
                    aria-label={`Approve request from ${r.full_name}`}
                  >
                    {busy === r.id ? "Saving" : "Approve"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-small btn-danger"
                    disabled={busy === r.id}
                    onClick={() => void reject(r)}
                    aria-label={`Reject request from ${r.full_name}`}
                  >
                    Reject
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
