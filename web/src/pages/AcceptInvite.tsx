import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ApiError, describeError, type Api } from "../api";
import type { AuthClient, Session } from "../auth/client";
import { ErrorNotice } from "../components/ErrorNotice";
import { AuthBrand, SignIn } from "./SignIn";

const STASH = "atlas-invite-token";
const MAX_TOKEN = 200;

/** Read `#token=...` from a URL fragment. A fragment is never sent to a server, so it stays out of access logs. */
export function tokenFromHash(hash: string): string {
  const t = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  return (t ?? "").trim().slice(0, MAX_TOKEN);
}

/** The link an admin sends. The token goes after # so it is not part of the request the browser makes. */
export function acceptLink(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, "")}/accept-invite#token=${encodeURIComponent(token)}`;
}

function stash(token: string | null) {
  try {
    if (token) sessionStorage.setItem(STASH, token);
    else sessionStorage.removeItem(STASH);
  } catch {
    /* storage can be blocked */
  }
}
function unstash(): string {
  try {
    return sessionStorage.getItem(STASH) ?? "";
  } catch {
    return "";
  }
}

/**
 * Public page for a new person: sign in as the invited email first, then POST /api/v1/invites/accept with the one-time token.
 * The token is read from the fragment, removed from the address bar at once, and kept only in memory (plus this tab's
 * sessionStorage while the person waits for a magic link; cleared on success or a refusal). It is never logged and is sent
 * only in the body of that one request.
 */
export function AcceptInvite({
  auth,
  api,
  session,
  mock,
}: {
  auth: AuthClient;
  api: Api;
  session: Session | null;
  mock?: boolean;
}) {
  const loc = useLocation();
  const navigate = useNavigate();
  const [token, setToken] = useState(() => tokenFromHash(loc.hash) || unstash());
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Take the token out of the address bar (and the history entry) as soon as it has been read.
  useEffect(() => {
    if (loc.hash) navigate({ pathname: loc.pathname, search: loc.search }, { replace: true });
  }, [loc.hash, loc.pathname, loc.search, navigate]);

  const signInAuth = useMemo<AuthClient>(
    () => ({
      ...auth,
      sendMagicLink: (email) => {
        stash(token.trim() || null);
        return auth.sendMagicLink(email, "/accept-invite");
      },
    }),
    [auth, token],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const t = token.trim();
    if (!t) return setError(new ApiError({ status: 400, code: "bad_request", message: "Enter the invite token." }));
    if (name.trim().length > 80)
      return setError(new ApiError({ status: 400, code: "bad_request", message: "Your name must be 80 characters or fewer." }));
    setBusy(true);
    try {
      await api.core.acceptInvite({ token: t, ...(name.trim() ? { display_name: name.trim() } : {}) });
      stash(null);
      navigate("/ask", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) stash(null);
      setError(err);
      setBusy(false);
    }
  }

  const status = error instanceof ApiError ? error.status : 0;
  return (
    <main className="signin" id="main">
      <AuthBrand />
      <h1>Accept your invite</h1>
      <p>
        Two steps: sign in with the email address your admin invited, then enter the invite token. If you have no password yet,
        choose &quot;Email me a link&quot; and use that address.
      </p>

      <section aria-labelledby="ai-step1" className="card stack">
        <h2 id="ai-step1">Step 1. Sign in</h2>
        {session ? (
          <>
            <p role="status">
              Signed in as <strong>{session.email}</strong>.
            </p>
            <p className="small muted">This must be the address the invite was made for.</p>
            <div>
              <button type="button" className="btn btn-small" onClick={() => void auth.signOut()}>
                Sign in as someone else
              </button>
            </div>
          </>
        ) : (
          <SignIn auth={signInAuth} mock={mock} embedded returnPath="/accept-invite" />
        )}
      </section>

      <form onSubmit={submit} noValidate className="card stack" aria-labelledby="ai-step2">
        <h2 id="ai-step2">Step 2. Invite token</h2>
        <label className="field">
          <span>Invite token</span>
          <input
            type="text"
            autoComplete="off"
            spellCheck={false}
            maxLength={MAX_TOKEN}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            aria-invalid={error && status === 400 ? true : undefined}
          />
        </label>
        <label className="field">
          <span>Your name (optional)</span>
          <input type="text" autoComplete="name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {status === 404 && (
          <p className="notice notice-error" role="alert">
            This invite is not valid. The token may be mistyped, already used, revoked or expired, or you may be signed in with a
            different email than the one that was invited{session ? ` (you are signed in as ${session.email})` : ""}. Ask your
            admin for a new invite if it keeps failing.
          </p>
        )}
        {status === 409 && (
          <p className="notice notice-info" role="alert">
            You already have an Atlas account. <Link to="/ask">Go to Ask</Link>
          </p>
        )}
        {status === 401 && (
          <p className="notice notice-error" role="alert">
            Your session has ended. Sign in again, then accept the invite.
          </p>
        )}
        {status === 400 && (
          <p className="field-error" role="alert">
            {describeError(error)}
          </p>
        )}
        {error !== null && ![400, 401, 404, 409].includes(status) && <ErrorNotice error={error} />}
        {!session && <p className="small muted">Sign in first, then press Accept invite.</p>}
        <button type="submit" className="btn btn-primary" disabled={busy || !session}>
          {busy ? "Accepting" : "Accept invite"}
        </button>
      </form>
      {!session && (
        <p>
          <Link to="/">Back to sign in</Link>
        </p>
      )}
    </main>
  );
}
