import { Link, NavLink, useLocation } from "react-router-dom";
import type { NavItem } from "../App";
import { useAlerts } from "../lib/watch";
import { IconBack } from "./Icons";

/** The admin pages are one place. Wide screens: tabs. Phones: one way back to the list (the pages do not fit in a row). */
export function ManageTabs({ items, narrow }: { items: NavItem[]; narrow?: boolean }) {
  const alerts = useAlerts();
  const { pathname } = useLocation();
  if (narrow)
    return pathname === "/manage" ? null : (
      <nav className="manage-back" aria-label="Manage">
        <Link to="/manage">
          <IconBack size={18} /> Manage
        </Link>
      </nav>
    );
  return (
    <nav className="manage" aria-label="Manage">
      <ul>
        {[{ to: "/manage", label: "Overview" }, ...items].map((n) => (
          <li key={n.to}>
            <NavLink to={n.to}>
              {n.label}
              {n.to === "/admin/security" && alerts.length > 0 && (
                <span className="sb-count">
                  {alerts.length}
                  <span className="sr-only"> {alerts.length === 1 ? "alert" : "alerts"}</span>
                </span>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
