import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Briefing } from "../api";
import { IconApps, IconCheck, IconList, IconLog, IconSettings, IconShield, IconUsers } from "../components/Icons";
import { useApp } from "../context";
import { refreshAlerts, useAlerts } from "../lib/watch";
import "../pages.css";

/** The first page of Manage: every admin page with one line about it, and what waits there. */
export function Manage() {
  const { api, me } = useApp();
  const isAdmin = me.role === "admin";
  const alerts = useAlerts();
  const [brief, setBrief] = useState<Briefing | null>(null);
  const [requests, setRequests] = useState<number | null>(null);
  const [missed, setMissed] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    const c = new AbortController();
    const failed = () => !c.signal.aborted && setMissed(true);
    api.ai.briefing({ signal: c.signal }).then((b) => !c.signal.aborted && setBrief(b), failed);
    api.core.listAccessRequests("pending", { signal: c.signal }).then((p) => !c.signal.aborted && setRequests(p.items.length), failed);
    void refreshAlerts(api).then((ok) => !ok && failed());
    return () => c.abort();
  }, [api, isAdmin]);

  if (!isAdmin)
    return (
      <main id="main">
        <h1>Manage</h1>
        <p className="notice notice-forbidden" role="alert">
          Manage is for admins. You are not allowed to open this page.
        </p>
      </main>
    );

  const topics = brief?.missing_topics?.count ?? 0;
  const groups = [
    {
      title: "People and access",
      rows: [
        { to: "/admin/users", name: "Users", text: "Invite people, approve requests, switch accounts off", icon: <IconUsers />, waits: requests ? `${requests} waiting` : "" },
        { to: "/admin/setup", name: "Setup", text: "Company name and departments", icon: <IconSettings />, waits: "" },
        { to: "/apps", name: "Apps", text: "Other websites that use Atlas", icon: <IconApps />, waits: "" },
      ],
    },
    {
      title: "Better answers",
      rows: [
        { to: "/admin/gaps", name: "Missing topics", text: "Questions no document answered", icon: <IconList />, waits: topics ? `${topics} open` : "" },
        { to: "/admin/stats", name: "AI quality", text: "Answered, refused, errors and speed", icon: <IconCheck />, waits: "" },
      ],
    },
    {
      title: "Safety",
      rows: [
        { to: "/admin/security", name: "Security", text: "Refused sign-ins and blocked addresses", icon: <IconShield />, waits: alerts.length ? `${alerts.length} ${alerts.length === 1 ? "alert" : "alerts"}` : "", hot: alerts.length > 0 },
        { to: "/admin/audit", name: "Audit log", text: "Who did what, and when", icon: <IconLog />, waits: "" },
      ],
    },
  ];
  return (
    <main id="main" className="manage-page">
      <h1>Manage</h1>
      {missed && (
        <p className="notice notice-info" role="status">
          Some counts could not be loaded. The pages themselves still open.
        </p>
      )}
      <div className="mg-groups">
        {groups.map((g) => (
          <section key={g.title} aria-label={g.title}>
            <h2>{g.title}</h2>
            <ul className="mg-list">
              {g.rows.map((r) => (
                <li key={r.to}>
                  <Link to={r.to}>
                    {r.icon}
                    <span className="mg-text">
                      <b>{r.name}</b>
                      <small>{r.text}</small>
                    </span>
                    {r.waits && <span className={`mg-waits${"hot" in r && r.hot ? " is-hot" : ""}`}>{r.waits}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}
