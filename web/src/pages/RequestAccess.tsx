import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { Api } from "../api";
import { AuthBrand } from "./SignIn";
import { ErrorNotice } from "../components/ErrorNotice";

export const RECEIVED_MESSAGE = "An administrator will review it and, if approved, send you an invite.";
export const MAX_FULL_NAME = 80;
export const MAX_DEPARTMENT = 80;
export const MAX_REASON = 500;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Control characters are refused, as in the API. Only the reason may hold a tab, a new line or a carriage return.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
// eslint-disable-next-line no-control-regex
const CONTROL_NO_NEWLINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

export interface RequestAccessForm {
  email: string;
  full_name: string;
  department: string;
  reason: string;
}

/** Same rules as the API (AdminEndpoints.SubmitAccessRequest). The API is still the real check. */
export function validateAccessRequest(f: RequestAccessForm): Record<string, string> {
  const errs: Record<string, string> = {};
  const email = f.email.trim();
  if (!email) errs.email = "Enter your work email address.";
  else if (email.length > 254 || !EMAIL_SHAPE.test(email) || CONTROL.test(email)) errs.email = "Enter a valid email address.";
  const name = f.full_name.trim();
  if (!name) errs.full_name = "Enter your full name.";
  else if (name.length > MAX_FULL_NAME) errs.full_name = `Use ${MAX_FULL_NAME} characters or fewer.`;
  else if (CONTROL.test(name)) errs.full_name = "Use letters, numbers and normal punctuation only.";
  const dept = f.department.trim();
  if (dept.length > MAX_DEPARTMENT) errs.department = `Use ${MAX_DEPARTMENT} characters or fewer.`;
  else if (CONTROL.test(dept)) errs.department = "Use letters, numbers and normal punctuation only.";
  const reason = f.reason.trim();
  if (reason.length > MAX_REASON) errs.reason = `Use ${MAX_REASON} characters or fewer.`;
  else if (CONTROL_NO_NEWLINE.test(reason)) errs.reason = "Use letters, numbers and normal punctuation only.";
  return errs;
}

/**
 * Public page (no sign-in). It asks an admin for an invite; it never creates an account. After sending, the same message is
 * shown whether or not the address is already known, so the page cannot be used to find out who has an account.
 */
export function RequestAccess({ api }: { api: Api }) {
  const [form, setForm] = useState<RequestAccessForm>({ email: "", full_name: "", department: "", reason: "" });
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState(false);
  const doneRef = useRef<HTMLDivElement>(null);
  // The form disappears on success; move focus to the confirmation so a keyboard or screen reader user is not left on the page top.
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  const set = (k: keyof RequestAccessForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const errs = showErrors ? validateAccessRequest(form) : {};
  const errList = Object.entries(errs);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setShowErrors(true);
    setError(null);
    if (Object.keys(validateAccessRequest(form)).length > 0) return;
    setBusy(true);
    try {
      await api.core.requestAccess({
        email: form.email.trim(),
        full_name: form.full_name.trim(),
        ...(form.department.trim() ? { department: form.department.trim() } : {}),
        ...(form.reason.trim() ? { reason: form.reason.trim() } : {}),
      });
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <main className="signin" id="main">
        <AuthBrand />
      <h1>Request access</h1>
        <div className="notice notice-success stack" role="status" tabIndex={-1} ref={doneRef}>
          <p className="notice-title">Request received</p>
          <p>{RECEIVED_MESSAGE}</p>
          <p className="muted small">Sending this form does not create an account.</p>
        </div>
        <p>
          <Link to="/">Back to sign in</Link>
        </p>
      </main>
    );

  return (
    <main className="signin" id="main">
      <AuthBrand />
      <h1>Request access</h1>
      <p>
        Atlas is invite-only. Tell us who you are and an admin will review your request. Sending this form does not create an
        account.
      </p>
      <form onSubmit={(e) => void submit(e)} noValidate className="card stack" aria-label="Request access">
        {errList.length > 0 && (
          <div className="notice notice-error" role="alert" tabIndex={-1}>
            <p className="notice-title">Fix the form</p>
            <ul>
              {errList.map(([k, m]) => (
                <li key={k}>{m}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="field">
          <label htmlFor="ra-email">Work email</label>
          <input
            id="ra-email"
            type="email"
            autoComplete="email"
            maxLength={254}
            value={form.email}
            onChange={set("email")}
            aria-invalid={errs.email ? true : undefined}
            aria-describedby={errs.email ? "ra-email-err" : undefined}
          />
          {errs.email && (
            <span id="ra-email-err" className="field-error">
              {errs.email}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="ra-name">Full name</label>
          <input
            id="ra-name"
            autoComplete="name"
            maxLength={MAX_FULL_NAME}
            value={form.full_name}
            onChange={set("full_name")}
            aria-invalid={errs.full_name ? true : undefined}
            aria-describedby={errs.full_name ? "ra-name-err" : undefined}
          />
          {errs.full_name && (
            <span id="ra-name-err" className="field-error">
              {errs.full_name}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="ra-dept">Department (optional)</label>
          <input
            id="ra-dept"
            maxLength={MAX_DEPARTMENT}
            value={form.department}
            onChange={set("department")}
            aria-invalid={errs.department ? true : undefined}
            aria-describedby={errs.department ? "ra-dept-err" : undefined}
          />
          {errs.department && (
            <span id="ra-dept-err" className="field-error">
              {errs.department}
            </span>
          )}
        </div>
        <div className="field">
          <label htmlFor="ra-reason">Why do you need access? (optional)</label>
          <textarea
            id="ra-reason"
            rows={4}
            maxLength={MAX_REASON}
            value={form.reason}
            onChange={set("reason")}
            aria-invalid={errs.reason ? true : undefined}
            aria-describedby={errs.reason ? "ra-reason-err" : "ra-reason-hint"}
          />
          <span id="ra-reason-hint" className="muted small">
            {form.reason.length} of {MAX_REASON} characters
          </span>
          {errs.reason && (
            <span id="ra-reason-err" className="field-error">
              {errs.reason}
            </span>
          )}
        </div>
        {error !== null && <ErrorNotice error={error} />}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Sending" : "Send request"}
        </button>
      </form>
      <p>
        <Link to="/">Back to sign in</Link>
      </p>
    </main>
  );
}
