import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Mark } from "../components/Mark";
import { AuthFailure, type AuthClient } from "../auth/client";

type Mode = "password" | "magic";

/** The Atlas mark at the top of the public pages, and beside it (wide screens) one example of what Atlas does. */
export function AuthBrand() {
  return (
    <>
      <p className="auth-brand">
        <Mark size={32} />
        Atlas
      </p>
      <div className="auth-panel" aria-hidden="true">
        <p className="auth-line">Every answer shows the line it came from.</p>
        <div className="auth-sample">
          <p className="auth-q">How soon do I have to book a flight?</p>
          <p className="auth-a">
            At least 14 days before you travel. <span className="cite">1</span>
          </p>
          <p className="auth-slip">
            <span className="auth-slip-title">Travel and expenses policy</span>
            <mark>Book flights at least 14 days before you travel</mark>, and keep every receipt for 90 days.
          </p>
        </div>
      </div>
    </>
  );
}
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * embedded: shown inside another page (Accept invite) with no heading of its own, no "invite-only" text and no links away.
 * The magic link then comes back to `returnPath`.
 */
export function SignIn({
  auth,
  mock,
  embedded,
  returnPath,
}: {
  auth: AuthClient;
  mock?: boolean;
  embedded?: boolean;
  returnPath?: string;
}) {
  const [mode, setMode] = useState<Mode>("password");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSent(false);
    if (!EMAIL_RE.test(email.trim())) return setError("Enter a valid email address.");
    if (mode === "password" && !password) return setError("Enter your password.");
    setBusy(true);
    try {
      if (mode === "password") await auth.signInWithPassword(email.trim(), password);
      else {
        if (returnPath) await auth.sendMagicLink(email.trim(), returnPath);
        else await auth.sendMagicLink(email.trim());
        setSent(true);
      }
    } catch (err) {
      // The auth client already turns the "address is not invited" refusal into success (A-093), so anything that
      // reaches here is a real problem and is shown.
      setError(err instanceof AuthFailure ? err.message : "Sign-in failed. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const Wrap = embedded ? "div" : "main";
  return (
    <Wrap className={embedded ? "stack" : "signin"} {...(embedded ? {} : { id: "main" })}>
      {!embedded && (
        <>
          <AuthBrand />
          <h1>Welcome back</h1>
          <p className="lead">Sign in to Atlas to continue.</p>
        </>
      )}
      {mock && !embedded && (
        <p className="notice notice-info" role="note">
          Demo mode with fake data. Use any email at example.com and any password. Start the address with
          &quot;priya&quot; for a manager.
        </p>
      )}
      {!auth.configured && (
        <p className="notice notice-error" role="alert">
          Sign-in is not set up for this site yet. The site owner needs to add the sign-in settings.
        </p>
      )}
      <div className="seg" role="group" aria-label="Sign-in method">
        <button type="button" aria-pressed={mode === "password"} onClick={() => setMode("password")}>
          Password
        </button>
        <button type="button" aria-pressed={mode === "magic"} onClick={() => setMode("magic")}>
          Email me a link
        </button>
      </div>
      <form onSubmit={submit} noValidate className={embedded ? "stack" : "card stack"}>
        <label className="field">
          <span>Email</span>
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={error ? true : undefined}
          />
        </label>
        {mode === "password" && (
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
        {sent && (
          <p className="notice notice-success" role="status">
            Check your email. If {email.trim()} is invited to Atlas, a sign-in link is on its way.
          </p>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy || !auth.configured}>
          {busy ? "Signing in" : mode === "password" ? "Sign in" : "Send the link"}
        </button>
      </form>
      {!embedded && (
        <div className="auth-links">
          <p>Atlas is invite-only.</p>
          <p>
            New here? <Link to="/request-access">Request access</Link>
          </p>
          <p>
            Have an invite token? <Link to="/accept-invite">Accept invite</Link>
          </p>
        </div>
      )}
    </Wrap>
  );
}
