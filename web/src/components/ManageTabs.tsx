import { NavLink } from "react-router-dom";
import type { NavItem } from "../App";
import { useAlerts } from "../lib/watch";

/** The admin pages are one place with tabs, so the sidebar stays short. */
export function ManageTabs({ items }: { items: NavItem[] }) {
  const alerts = useAlerts();
  return (
    <nav className="manage" aria-label="Manage">
      <ul>
        {items.map((n) => (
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
