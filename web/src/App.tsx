import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { SettingsDialog } from "./components/Settings";
import { NetBadge } from "./components/NetBadge";
import { Mark } from "./components/Mark";
import { Palette } from "./components/Palette";
import { readPrefs } from "./voice/prefs";
import { loadAtlasVoice } from "./voice/atlasVoice";
import { prepareLines } from "./voice/lines";
import { TalkMode } from "./components/TalkMode";
import { closeTalk, openTalk, setTalkUser, talkSupported, useTalkOpen } from "./lib/talkState";
import { forgetUnderstood } from "./lib/understand";
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import type { Api, Me } from "./api";
import type { AuthClient, Session } from "./auth/client";
import { ErrorNotice } from "./components/ErrorNotice";
import { AppContext } from "./context";
import { ChatProvider, clearChatStorage, useChats } from "./chat";
import { resetCodeJobs } from "./lib/codeJobs";
import {
  IconBoard,
  IconQuality,
  IconChat,
  IconCode,
  IconApps,
  IconCheck,
  IconClose,
  IconCompose,
  IconDoc,
  IconList,
  IconLog,
  IconLogout,
  IconPencil,
  IconSearch,
  IconTrash,
  IconSettings,
  IconShield,
  IconSidebar,
  IconTalk,
  IconUsers,
} from "./components/Icons";
import { AcceptInvite } from "./pages/AcceptInvite";
import { AdminUsers } from "./pages/AdminUsers";
import { AuditLog } from "./pages/AuditLog";
import { AiStatsPage } from "./pages/AiStats";
import { AppsPage } from "./pages/Apps";
import { Ask } from "./pages/Ask";
import { CodeContext } from "./code/context";
import { createMockCodeClient } from "./code/mock";
import type { CodeClient } from "./code/types";

// The Code page loads only when opened, so the rest of Atlas starts faster.
const Code = lazy(() => import("./pages/Code").then((m) => ({ default: m.Code })));
const Team = lazy(() => import("./pages/Team").then((m) => ({ default: m.Team })));
const TeamTaskPage = lazy(() => import("./pages/Team").then((m) => ({ default: m.TeamTaskPage })));
const Quality = lazy(() => import("./pages/Quality").then((m) => ({ default: m.Quality })));
const QualityProject = lazy(() => import("./pages/Quality").then((m) => ({ default: m.QualityProject })));
const QualityReview = lazy(() => import("./pages/Quality").then((m) => ({ default: m.QualityReview })));
const QualityDefect = lazy(() => import("./pages/Quality").then((m) => ({ default: m.QualityDefect })));
const later = (page: ReactNode, what: string) => (
  <Suspense
    fallback={
      <main id="main" className="center" aria-busy="true">
        <p role="status">Loading {what}</p>
      </main>
    }
  >
    {page}
  </Suspense>
);
import { Documents } from "./pages/Documents";
import { Gaps } from "./pages/Gaps";
import { Security } from "./pages/Security";
import { useBuildWatch } from "./lib/builds";
import { useSiteWatch } from "./lib/sites";
import { useDayWatch } from "./lib/day";
import { openHub, usePilotWatch, type HubTab } from "./lib/pilot";
import { Hub } from "./components/Hub";
import { Bell } from "./components/Bell";
import { useNotices, type Notices } from "./lib/notices";
import { setRemote } from "./lib/linked";
import { readLocalConfig } from "./lib/localAgent";
import { useApp } from "./context";
import { forgetDocCode } from "./components/DocCode";
import { ManageTabs } from "./components/ManageTabs";
import { TabBar } from "./components/TabBar";
import { useNarrow } from "./lib/useNarrow";
import { dropHandoffs } from "./lib/handoff";
import { Manage } from "./pages/Manage";
import { News } from "./components/News";
import { useAlerts, useWatch } from "./lib/watch";
import { RequestAccess } from "./pages/RequestAccess";
import { Setup } from "./pages/Setup";
import { SignIn } from "./pages/SignIn";
import { Compare } from "./pages/Compare";
import { Tasks } from "./pages/Tasks";

export interface AppProps {
  auth: AuthClient;
  api: Api;
  mock?: boolean;
  /** Atlas Code (the interactive coding agent). Defaults to the in-browser demo client. */
  code?: CodeClient;
}

type ThemeChoice = "system" | "light" | "dark";


/** Sign out and forget the conversations kept for this tab (they can hold personal details). */
async function signOutAndClear(auth: { signOut: () => Promise<unknown> | void }) {
  resetCodeJobs();
  clearChatStorage();
  try {
    return await auth.signOut();
  } finally {
    // again after the session is gone: an answer that arrived in between may have saved a chat
    clearChatStorage();
  }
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

/** "home": a page that is opened from the home screen, Quick actions or by voice, and is no entry of the menu (web/DESIGN.md, Shell). */
type NavGroup = "main" | "home" | "admin";
export interface NavItem {
  to: string;
  label: string;
  group: NavGroup;
}

/** Role-based navigation hides what a role cannot do. The API is still the real guard. */
export function navFor(me: Me): NavItem[] {
  const items: NavItem[] = [
    { to: "/documents", label: "Documents", group: "main" },
    { to: "/tasks", label: "Tasks", group: "home" },
    { to: "/compare", label: "Compare", group: "home" },
    { to: "/team", label: "Team tasks", group: "main" },
    { to: "/quality", label: "Quality", group: "main" },
    { to: "/code", label: "Code", group: "main" },
  ];
  if (me.role === "admin") {
    items.push({ to: "/admin/setup", label: "Setup", group: "admin" });
    items.push({ to: "/admin/users", label: "Users", group: "admin" });
    items.push({ to: "/admin/audit", label: "Audit log", group: "admin" });
    items.push({ to: "/admin/stats", label: "AI quality", group: "admin" });
    items.push({ to: "/admin/gaps", label: "Missing topics", group: "admin" });
    items.push({ to: "/admin/security", label: "Security", group: "admin" });
    items.push({ to: "/apps", label: "Apps", group: "admin" });
  }
  return items;
}

const NAV_ICON: Record<string, ReactNode> = {
  "/ask": <IconChat />,
  "/documents": <IconDoc />,
  "/team": <IconBoard />,
  "/quality": <IconQuality />,
  "/code": <IconCode />,
  "/admin/setup": <IconSettings />,
  "/admin/users": <IconUsers />,
  "/admin/audit": <IconLog />,
  "/admin/stats": <IconCheck />,
  "/admin/gaps": <IconList />,
  "/admin/security": <IconShield />,
  "/apps": <IconApps />,
};

const ROLE_LABEL: Record<string, string> = { employee: "Employee", manager: "Manager", admin: "Admin" };

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

const SIDEBAR_KEY = "atlas-sidebar";
function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) === "collapsed";
  } catch {
    return false;
  }
}
function writeCollapsed(v: boolean) {
  try {
    if (v) localStorage.setItem(SIDEBAR_KEY, "collapsed");
    else localStorage.removeItem(SIDEBAR_KEY);
  } catch {
    /* storage can be blocked */
  }
}

function Brand() {
  return (
    <span className="brand">
      <Mark />
      Atlas
    </span>
  );
}

interface SidebarProps {
  me: Me;
  narrow: boolean;
  theme: ThemeChoice;
  onTheme: (t: ThemeChoice) => void;
  onSignOut: () => void;
  /** Phone drawer: close it. Desktop: collapse the sidebar. */
  onHide: () => void;
  onNewChat: () => void;
  closeRef: RefObject<HTMLButtonElement>;
  notices: Notices;
}

function Sidebar({ me, narrow, theme, onTheme, onSignOut, onHide, onNewChat, closeRef, notices }: SidebarProps) {
  const chats = useChats();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const items = navFor(me);
  const alerts = useAlerts();
  const group = (g: NavGroup) =>
    items
      .filter((n) => n.group === g)
      .map((n) => (
        <li key={n.to}>
          <NavLink to={n.to}>
            {NAV_ICON[n.to]}
            <span>{n.label}</span>
          </NavLink>
        </li>
      ));
  const admin = items.filter((n) => n.group === "admin");
  const [query, setQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined);
  // Other parts of the app (the Code composer) can ask for Settings on a given tab.
  useEffect(() => {
    const open = (e: Event) => {
      setSettingsTab(typeof (e as CustomEvent).detail === "string" ? (e as CustomEvent<string>).detail : undefined);
      setSettingsOpen(true);
    };
    window.addEventListener("atlas:open-settings", open);
    return () => window.removeEventListener("atlas:open-settings", open);
  }, []);
  const settingsBtn = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const q = query.trim().toLowerCase();
  const shown = q ? chats.chats.filter((c) => c.title.toLowerCase().includes(q)) : chats.chats;

  function openChat(id: string) {
    chats.openChat(id);
    navigate("/ask");
    if (narrow) onHide();
  }
  function saveRename(id: string) {
    const t = draft.trim();
    if (t) chats.setTitle(id, t);
    setEditing(null);
  }
  function remove(id: string, title: string) {
    if (window.confirm(`Delete the chat "${title}"? This cannot be undone.`)) chats.removeChat(id);
  }

  return (
    <>
      <div className="sb-top">
        <Brand />
        {/* On a phone the bell is in the bar at the top, always in sight */}
        {!narrow && <Bell notices={notices} />}
        <button
          type="button"
          ref={closeRef}
          className="icon-btn"
          aria-label={narrow ? "Close menu" : "Hide sidebar"}
          title={narrow ? "Close menu" : "Hide sidebar"}
          aria-expanded="true"
          aria-controls="sidebar"
          onClick={onHide}
        >
          {narrow ? <IconClose /> : <IconSidebar />}
        </button>
      </div>
      <button type="button" className="sb-item sb-new" onClick={onNewChat}>
        <IconCompose />
        <span>New chat</span>
      </button>
      <button
        type="button"
        className="sb-item sb-do"
        onClick={() => window.dispatchEvent(new CustomEvent("atlas:open-palette"))}
      >
        <IconSearch size={20} />
        <span>Quick actions</span>
        <kbd className="sb-kbd">Ctrl K</kbd>
      </button>

      {me.role === "admin" && talkSupported() && (
        <button type="button" className="sb-item" onClick={() => {
          openTalk();
          if (narrow) onHide();
        }}>
          <IconTalk size={20} />
          <span>Talk with Atlas</span>
        </button>
      )}

      {chats.chats.length > 0 && (
        <div className="sb-search">
          <IconSearch size={16} />
          <label htmlFor="chat-search" className="sr-only">
            Search chats
          </label>
          <input
            id="chat-search"
            type="search"
            placeholder="Search chats"
            autoComplete="off"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}

      {/* ChatGPT-style: the middle scrolls (pages, then chats); the account row stays at the bottom. */}
      <div className="sb-scroll">
      <nav aria-label="Main" className="sb-nav">
        <ul className="sb-list">
          {group("main")}
          {admin.length > 0 && (
            <li>
              <Link to="/manage" aria-current={pathname === "/manage" || admin.some((n) => n.to === pathname) ? "page" : undefined}>
                <IconSettings />
                <span>Manage</span>
                {alerts.length > 0 && (
                  <span className="sb-count">
                    {alerts.length}
                    <span className="sr-only"> {alerts.length === 1 ? "alert" : "alerts"}</span>
                  </span>
                )}
              </Link>
            </li>
          )}
        </ul>
      </nav>

      <p className="sb-label" id="recent-label">
        Recent
      </p>
      {chats.chats.length === 0 ? (
        <p className="sb-empty">Your chats in this tab show here.</p>
      ) : shown.length === 0 ? (
        <p className="sb-empty" role="status">
          No chats match.
        </p>
      ) : (
        <ul className="sb-list sb-recent" aria-labelledby="recent-label">
          {shown.map((c) => (
            <li key={c.id} className="sb-chat">
              {editing === c.id ? (
                <input
                  className="sb-rename"
                  aria-label="Chat name"
                  value={draft}
                  maxLength={120}
                  autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => saveRename(c.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      saveRename(c.id);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setEditing(null);
                    }
                  }}
                />
              ) : (
                <>
                  <button
                    type="button"
                    aria-current={pathname === "/ask" && c.id === chats.currentId ? "true" : undefined}
                    title={c.title}
                    onClick={() => openChat(c.id)}
                  >
                    <span>{c.title}</span>
                  </button>
                  <span className="sb-chat-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Rename ${c.title}`}
                      title="Rename"
                      onClick={() => {
                        setDraft(c.title);
                        setEditing(c.id);
                      }}
                    >
                      <IconPencil size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${c.title}`}
                      title="Delete"
                      onClick={() => remove(c.id, c.title)}
                    >
                      <IconTrash size={16} />
                    </button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      </div>

      <div className="sb-bottom">
        <NetBadge />
        <div className="user">
          <button
            type="button"
            ref={settingsBtn}
            className="user-btn"
            aria-label={`${me.display_name}: settings`}
            title="Settings"
            aria-haspopup="dialog"
            onClick={() => setSettingsOpen(true)}
          >
            <span className="avatar" aria-hidden="true">
              {initials(me.display_name)}
            </span>
            <span className="user-text">
              <span className="who">{me.display_name}</span>
              <span className="role small">{ROLE_LABEL[me.role] ?? me.role}</span>
            </span>
          </button>
          <button type="button" className="icon-btn" aria-label="Sign out" title="Sign out" onClick={onSignOut}>
            <IconLogout />
          </button>
        </div>
      </div>
      {settingsOpen &&
        createPortal(
          <SettingsDialog
            me={me}
            roleLabel={ROLE_LABEL[me.role] ?? me.role}
            initialTab={settingsTab}
            theme={theme}
            onTheme={onTheme}
            onSignOut={onSignOut}
            onClose={() => {
              setSettingsOpen(false);
              settingsBtn.current?.focus();
            }}
          />,
          document.body,
        )}
    </>
  );
}

function Shell({ auth, api, session }: { auth: AuthClient; api: Api; session: Session }) {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<unknown>(null);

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
      <ChatProvider key={me.id} userId={me.id}>
        <Frame auth={auth} me={me} />
      </ChatProvider>
    </AppContext.Provider>
  );
}

function Frame({ auth, me }: { auth: AuthClient; me: Me }) {
  const [theme, setTheme] = useState<ThemeChoice>(readTheme);
  const narrow = useNarrow();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const chats = useChats();
  const menuBtn = useRef<HTMLButtonElement>(null);
  const showBtn = useRef<HTMLButtonElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => {
    if (!narrow) setMenuOpen(false);
  }, [narrow]);

  // Phone drawer: focus moves in when it opens and back to Menu when it closes. Escape closes it.
  useEffect(() => {
    if (!narrow) return;
    if (menuOpen) closeBtn.current?.focus();
    else if (wasOpen.current) menuBtn.current?.focus();
    wasOpen.current = menuOpen;
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen, narrow]);

  const newChat = () => {
    chats.newChat();
    setMenuOpen(false);
    navigate("/ask");
  };
  const hide = () => {
    if (narrow) {
      setMenuOpen(false);
      menuBtn.current?.focus();
      return;
    }
    setCollapsed(true);
    writeCollapsed(true);
    window.setTimeout(() => showBtn.current?.focus(), 0);
  };
  const show = () => {
    setCollapsed(false);
    writeCollapsed(false);
    window.setTimeout(() => closeBtn.current?.focus(), 0);
  };
  const notices = useNotices(); // Team tasks and Quality
  const talking = useTalkOpen();
  useBuildWatch(me.role === "admin"); // apps that are being built on this computer
  const { api } = useApp();
  useEffect(() => {
    // On a phone there is no Atlas Fixer: is the own computer connected to the server?
    if (me.role !== "admin" || !api.ai.remote) return;
    const ask = () => void (!readLocalConfig() && document.visibilityState !== "hidden" && api.ai.remote!.online().then(setRemote, () => setRemote(false)));
    ask();
    const t = window.setInterval(ask, 60_000);
    return () => {
      window.clearInterval(t);
      setRemote(false);
    };
  }, [api, me.role]);
  usePilotWatch(me.role === "admin"); // self-repair of the owner's projects
  const [hub, setHub] = useState<HubTab | null>(null);
  useEffect(() => {
    if (me.role !== "admin") return;
    const open = (e: Event) => setHub(((e as CustomEvent).detail as HubTab) || "all");
    window.addEventListener("atlas:open-hub", open);
    return () => window.removeEventListener("atlas:open-hub", open);
  }, [me.role]);
  useDayWatch(me.role === "admin"); // the own calendar: a meeting that starts soon
  useSiteWatch(me.role === "admin"); // the owner's web sites, when Atlas Fixer watches some
  useWatch(me.role === "admin"); // security alerts and reminders, on every page
  const talks = me.role === "admin"; // typed words need no microphone
  const canTalk = me.role === "admin" && talkSupported(); // the owner wants talk and the briefing for admins only
  useEffect(() => {
    setTalkUser(me.id);
    return () => {
      // Signing out ends it, and forgets what was typed: the next person in this tab must not see it
      setTalkUser("");
      forgetUnderstood();
      dropHandoffs();
      forgetDocCode();
    };
  }, [me.id]);
  // The Atlas voice is made ready before somebody taps Talk (only from this computer, nothing is downloaded here)
  useEffect(() => {
    if (!canTalk || readPrefs().engine !== "atlas") return;
    const t = window.setTimeout(() => void loadAtlasVoice(false).then((ok) => ok && prepareLines(me.display_name)), 2500);
    return () => window.clearTimeout(t);
  }, [canTalk, me.display_name]);
  const setThemeTo = (t: ThemeChoice) => {
    setTheme(t);
    applyTheme(t);
  };
  const manageItems = navFor(me).filter((n) => n.group === "admin");
  const managing = manageItems.length > 0 && (pathname === "/manage" || manageItems.some((n) => n.to === pathname));
  const sidebarHidden = narrow ? !menuOpen : collapsed;

  return (
    <>
      <a href="#main" className="skip">
        Skip to content
      </a>
      <div className="app">
        {narrow && (
          <header className="mobilebar">
            <Brand />
            <span className="mobilebar-end">
              <Bell notices={notices} />
              <button type="button" className="icon-btn" aria-label="New chat" title="New chat" onClick={newChat}>
                <IconCompose />
              </button>
            </span>
          </header>
        )}
        {!narrow && collapsed && (
          <div className="rail">
            <button
              type="button"
              ref={showBtn}
              className="icon-btn"
              aria-label="Show sidebar"
              title="Show sidebar"
              aria-expanded="false"
              aria-controls="sidebar"
              onClick={show}
            >
              <IconSidebar />
            </button>
            <button type="button" className="icon-btn" aria-label="New chat" title="New chat" onClick={newChat}>
              <IconCompose />
            </button>
            <Bell notices={notices} />
          </div>
        )}
        <Palette
          onHub={me.role === "admin" ? openHub : undefined}
          nav={navFor(me)}
          theme={theme === "dark" ? "dark" : "light"}
          onTheme={() => {
            const next: ThemeChoice = theme === "dark" ? "light" : "dark";
            setTheme(next);
            applyTheme(next);
          }}
          onNewChat={newChat}
          onTalk={canTalk ? openTalk : undefined}
        />
        {hub && <Hub key={hub} start={hub} onClose={() => setHub(null)} />}
        {narrow && menuOpen && <div className="scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
        <aside id="sidebar" className="sidebar" aria-label="Sidebar" hidden={sidebarHidden}>
          <Sidebar
            me={me}
            narrow={narrow}
            theme={theme}
            onTheme={(t) => {
              setTheme(t);
              applyTheme(t);
            }}
            onSignOut={() => void signOutAndClear(auth)}
            onHide={hide}
            onNewChat={newChat}
            closeRef={closeBtn}
            notices={notices}
          />
        </aside>
        <div className="app-main">
          {/* At the top of the page, in the middle: it moves the page down and covers nothing */}
          {talks && talking && <TalkMode nav={navFor(me)} onTheme={setThemeTo} onNewChat={newChat} onClose={closeTalk} />}
          {managing && <ManageTabs items={manageItems} narrow={narrow} />}
          {/* In the page, not over it: a message never covers what the person reads. The home screen shows the same things in its board. */}
          {me.role === "admin" && !(pathname === "/ask" && !chats.current) && <News />}
          <Routes>
            <Route path="/ask" element={<Ask />} />
            <Route path="/documents" element={<Documents />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/compare" element={<Compare />} />
            <Route
              path="/code"
              element={later(<Code />, "Atlas Code")}
            />
            <Route path="/team" element={later(<Team />, "Team tasks")} />
            <Route path="/team/:id" element={later(<TeamTaskPage />, "the task")} />
            <Route path="/quality" element={later(<Quality />, "Quality")} />
            <Route path="/quality/project/:id" element={later(<QualityProject />, "the project")} />
            <Route path="/quality/review/:id" element={later(<QualityReview />, "the review")} />
            <Route path="/quality/defect/:id" element={later(<QualityDefect />, "the defect")} />
            <Route path="/manage" element={<Manage />} />
            <Route path="/admin/setup" element={<Setup />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/audit" element={<AuditLog />} />
            <Route path="/admin/stats" element={<AiStatsPage />} />
            <Route path="/admin/gaps" element={<Gaps />} />
            <Route path="/admin/security" element={<Security />} />
            <Route path="/apps" element={<AppsPage />} />
            <Route path="*" element={<Navigate to="/ask" replace />} />
          </Routes>
        </div>
        {narrow && <TabBar admin={me.role === "admin"} managing={managing} menuOpen={menuOpen} onMenu={() => setMenuOpen(true)} menuRef={menuBtn} />}
      </div>
    </>
  );
}

export function App({ auth, api, mock, code }: AppProps) {
  const [codeClient] = useState<CodeClient>(() => code ?? createMockCodeClient());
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
  return (
    <CodeContext.Provider value={codeClient}>
      <Shell auth={auth} api={api} session={session} />
    </CodeContext.Provider>
  );
}
