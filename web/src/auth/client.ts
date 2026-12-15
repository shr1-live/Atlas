import { createClient } from "@supabase/supabase-js";

export interface Session {
  email: string;
  accessToken: string;
}

export type AuthFailureKind = "invalid" | "rate_limited" | "network" | "not_configured" | "other";

export class AuthFailure extends Error {
  readonly kind: AuthFailureKind;
  constructor(kind: AuthFailureKind, message: string) {
    super(message);
    this.name = "AuthFailure";
    this.kind = kind;
  }
}

export interface AuthClient {
  /** False when the Supabase settings are missing (sign-in shows a clear notice). */
  readonly configured: boolean;
  getSession(): Promise<Session | null>;
  onChange(cb: (s: Session | null) => void): () => void;
  signInWithPassword(email: string, password: string): Promise<void>;
  /** redirectPath: where the link lands (same site only, default /ask). Never put a secret in it. */
  sendMagicLink(email: string, redirectPath?: string): Promise<void>;
  /** Signed in: set or change your password, so you can sign in without an email link next time. */
  setPassword(password: string): Promise<void>;
  signOut(): Promise<void>;
}

/** Real client. Keys come only from VITE_ env vars. The session lives in localStorage (D-038). */
export function createSupabaseAuth(url: string | undefined, anonKey: string | undefined): AuthClient {
  if (!url || !anonKey) {
    const fail = async (): Promise<never> => {
      throw new AuthFailure("not_configured", "Sign-in is not set up for this site yet.");
    };
    return {
      configured: false,
      getSession: async () => null,
      onChange: () => () => {},
      signInWithPassword: fail,
      sendMagicLink: fail,
      setPassword: fail,
      signOut: async () => {},
    };
  }
  const sb = createClient(url, anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  const toSession = (s: { access_token: string; user: { email?: string | null } } | null): Session | null =>
    s ? { accessToken: s.access_token, email: s.user.email ?? "" } : null;
  const toFailure = (e: { status?: number; message?: string; name?: string }): AuthFailure => {
    if (e.status === 429) return new AuthFailure("rate_limited", "Too many tries. Wait a minute and try again.");
    if (e.status === 400 || e.status === 401 || /invalid/i.test(e.message ?? ""))
      return new AuthFailure("invalid", "That email or password is not right.");
    if (e.name === "AuthRetryableFetchError" || e.status === 0)
      return new AuthFailure("network", "We could not reach the sign-in service. Try again.");
    return new AuthFailure("other", "Sign-in failed. Try again.");
  };
  return {
    configured: true,
    getSession: async () => toSession((await sb.auth.getSession()).data.session),
    onChange: (cb) => {
      const { data } = sb.auth.onAuthStateChange((_e, s) => cb(toSession(s)));
      return () => data.subscription.unsubscribe();
    },
    signInWithPassword: async (email, password) => {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw toFailure(error);
    },
    sendMagicLink: async (email, redirectPath) => {
      const path = redirectPath && /^\/[A-Za-z0-9\-_/]*$/.test(redirectPath) ? redirectPath : "/ask";
      const { error } = await sb.auth.signInWithOtp({
        email,
        // An uninvited address must never get an account from the sign-in page (A-093). Do not remove.
        options: { shouldCreateUser: false, emailRedirectTo: window.location.origin + path },
      });
      if (error) {
        // Only Supabase's "signups not allowed" refusal (an address that is not invited) looks like success, so the page
        // never tells who is invited (A-093). Any other fault (mail sending, redirect, rate limit) is still shown.
        const e = error as { status?: number; code?: string; message?: string };
        const unknownAddress = e.code === "otp_disabled" || e.code === "signup_disabled" ||
          (e.status === 422 && /signups? not allowed/i.test(e.message ?? ""));
        if (unknownAddress) return;
        throw toFailure(error);
      }
    },
    setPassword: async (password) => {
      const { error } = await sb.auth.updateUser({ password });
      if (!error) return;
      const code = (error as { code?: string }).code;
      if (code === "same_password") throw new AuthFailure("invalid", "That is already your password.");
      if (code === "weak_password" || error.status === 422)
        throw new AuthFailure("invalid", "Choose a longer password: at least 8 characters, not a common one.");
      throw toFailure(error);
    },
    signOut: async () => {
      await sb.auth.signOut();
    },
  };
}

/** Mock auth for VITE_MOCK=1 and tests: any email with a non-empty password signs in. */
export function createMockAuth(initial: Session | null = null): AuthClient & { current(): Session | null } {
  let session = initial;
  const subs = new Set<(s: Session | null) => void>();
  const set = (s: Session | null) => {
    session = s;
    subs.forEach((cb) => cb(s));
  };
  return {
    configured: true,
    current: () => session,
    getSession: async () => session,
    onChange: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    signInWithPassword: async (email, password) => {
      if (!password) throw new AuthFailure("invalid", "That email or password is not right.");
      set({ email, accessToken: "mock-token" });
    },
    sendMagicLink: async () => {},
    setPassword: async (password) => {
      if (password.length < 8) throw new AuthFailure("invalid", "Choose a longer password: at least 8 characters, not a common one.");
    },
    signOut: async () => set(null),
  };
}
