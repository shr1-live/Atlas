import { useCallback, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { Api, Me } from "./api";
import type { AuthClient, Session } from "./auth/client";
import { ErrorNotice } from "./components/ErrorNotice";
import { AppContext } from "./context";
import { AcceptInvite } from "./pages/AcceptInvite";
import { AdminUsers } from "./pages/AdminUsers";
import { AuditLog } from "./pages/AuditLog";
import { Approvals } from "./pages/Approvals";
import { Ask } from "./pages/Ask";
import { Documents } from "./pages/Documents";
import { MyRequests } from "./pages/MyRequests";
import { TeamCalendarPage } from "./pages/TeamCalendar";
import { RequestAccess } from "./pages/RequestAccess";
import { Setup } from "./pages/Setup";
import { SignIn } from "./pages/SignIn";

export interface AppProps {
  auth: AuthClient;
  api: Api;
  mock?: boolean;
}

type ThemeChoice = "system" | "light" | "dark";


/** Sign out and forget the question history kept for this tab (it can hold personal details). */
function signOutAndClear(auth: { signOut: () => Promise<unknown> | void }) {
  try {
    sessionStorage.removeItem("atlas-ask-history");
  } catch {
    /* storage may be blocked; nothing to clear */
  }
  return auth.signOut();
}

function applyTheme(t: ThemeChoice) {
  const root = document.documentElement;
  if (t === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", t);
  try {
    if (t === "system") localStorage.removeItem("atlas-theme");
    else localStorage.setItem("atlas-theme", t);
  } catch {
    /* storage can be blocked */
  }
}

function readTheme(): ThemeChoice {
  try {
    const t = localStorage.getItem("atlas-theme");
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

/** Role-based navigation hides what a role cannot do. The API is still the real guard. */
export function navFor(me: Me): { to: string; label: string; group?: "admin" }[] {
  const items: { to: string; label: string; group?: "admin" }[] = [
    { to: "/ask", label: "Ask" },
    { to: "/requests", label: "My requests" },
    { to: "/calendar", label: "Team calendar" },
  ];
  if (me.role === "manager" || me.role === "admin") items.push({ to: "/approvals", label: "Approvals" });
  if (me.role === "admin") {
    items.push({ to: "/documents", label: "Documents" });
    items.push({ to: "/admin/setup", label: "Setup", group: "admin" });
    items.push({ to: "/admin/users", label: "Users", group: "admin" });
    items.push({ to: "/admin/audit", label: "Audit log", group: "admin" });
  }
  return items;
}

const NARROW = "(max-width: 760px)";

/** True on phone widths. Where matchMedia does not exist (tests) the full menu is always shown. */
function useNarrow(): boolean {
  const get = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(NARROW).matches;
  const [narrow, setNarrow] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

const ROLE_LABEL: Record<string, string> = { employee: "Employee", manager: "Manager", admin: "Admin" };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function Shell({ auth, api, session }: { auth: AuthClient; api: Api; session: Session }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  const narrow = useNarrow();
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMenuOpen(false), [pathname]);

  const loadMe = useCallback(async () => {
    setError(null);
    try {
      setMe(await api.core.me());
    } catch (e) {
      setError(e);
    }
  }, [api]);

  useEffect(() => {
    void api.wake();
  }, [api]);
  useEffect(() => {
    void loadMe();
  }, [loadMe, session.accessToken]);

  if (error)
    return (
      <main id="main" className="center">
        <ErrorNotice error={error} onRetry={() => void loadMe()} />
        <button type="button" className="btn" onClick={() => void signOutAndClear(auth)}>
          Sign out
        </button>
      </main>
    );
  if (!me)
    return (
      <main id="main" className="center" aria-busy="true">
        <p role="status">Loading your account</p>
      </main>
    );

  return (
    <AppContext.Provider value={{ api, auth, me }}>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <header className="topbar">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true">A</span>
          Atlas
        </span>
        {narrow && (
          <button
            type="button"
            className="btn btn-small menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="site-menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            {menuOpen ? "Close menu" : "Menu"}
          </button>
        )}
        <div id="site-menu" className="site-menu" hidden={narrow && !menuOpen}>
          <nav aria-label="Main">
            <ul className="nav">
              {navFor(me)
                .filter((n) => !n.group)
                .map((n) => (
                  <li key={n.to}>
                    <NavLink to={n.to}>{n.label}</NavLink>
                  </li>
                ))}
              {navFor(me).some((n) => n.group === "admin") && (
                <li className="nav-group">
                  <span id="nav-admin-label" className="nav-label">
                    Admin
                  </span>
                  <ul className="nav" aria-labelledby="nav-admin-label">
                    {navFor(me)
                      .filter((n) => n.group === "admin")
                      .map((n) => (
                        <li key={n.to}>
                          <NavLink to={n.to}>{n.label}</NavLink>
                        </li>
                      ))}
                  </ul>
                </li>
              )}
            </ul>
          </nav>
          <div className="tools">
            <label className="theme">
              <span className="sr-only">Theme</span>
              <select
                value={theme}
                onChange={(e) => {
                  const t = e.target.value as ThemeChoice;
                  setTheme(t);
                  applyTheme(t);
                }}
              >
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <span className="user">
              <span className="avatar" aria-hidden="true">{initials(me.display_name)}</span>
              <span className="user-text">
                <span className="who">{me.display_name}</span>
                <span className="role small muted">{ROLE_LABEL[me.role] ?? me.role}</span>
              </span>
            </span>
            <button type="button" className="btn btn-small" onClick={() => void signOutAndClear(auth)}>
              Sign out
            </button>
          </div>
        </div>
      </header>
      <Routes>
        <Route path="/ask" element={<Ask />} />
        <Route path="/requests" element={<MyRequests />} />
        <Route path="/calendar" element={<TeamCalendarPage />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/admin/setup" element={<Setup />} />
        <Route path="/admin/users" element={<AdminUsers />} />
        <Route path="/admin/audit" element={<AuditLog />} />
        <Route path="*" element={<Navigate to="/ask" replace />} />
      </Routes>
    </AppContext.Provider>
  );
}

export function App({ auth, api, mock }: AppProps) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const { pathname } = useLocation();

  useEffect(() => {
    let live = true;
    void auth.getSession().then((s) => live && setSession((cur) => (cur === undefined ? s : cur)));
    const off = auth.onChange((s) => live && setSession(s));
    return () => {
      live = false;
      off();
    };
  }, [auth]);

  if (session === undefined)
    return (
      <main id="main" className="center" aria-busy="true">
        <p role="status">Loading</p>
      </main>
    );
  // One element for both states, so the token read from the fragment survives the sign-in (the page is public, but a new
  // person is signed in without an account yet, so the Shell that loads /me must not run here).
  if (pathname === "/accept-invite") return <AcceptInvite auth={auth} api={api} session={session} mock={mock} />;
  if (session === null)
    return (
      <Routes>
        <Route path="/request-access" element={<RequestAccess api={api} />} />
        <Route path="*" element={<SignIn auth={auth} mock={mock} />} />
      </Routes>
    );
  return <Shell auth={auth} api={api} session={session} />;
}
