import type { RefObject } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAlerts } from "../lib/watch";
import { IconCode, IconDoc, IconHome, IconMenu, IconSettings } from "./Icons";

/** Phones: the places of Atlas, always in reach of the thumb. "More" opens the drawer with the chats and the account. */
export function TabBar({ admin, managing, menuOpen, onMenu, menuRef }: { admin: boolean; managing: boolean; menuOpen: boolean; onMenu: () => void; menuRef: RefObject<HTMLButtonElement> }) {
  const { pathname } = useLocation();
  const alerts = useAlerts();
  const tab = (to: string, label: string, icon: JSX.Element, on: boolean, count = 0) => (
    <li>
      <Link to={to} aria-current={on ? "page" : undefined}>
        <span className="tab-icon">
          {icon}
          {count > 0 && (
            <span className="place-count">
              {count}
              <span className="sr-only"> {count === 1 ? "alert" : "alerts"}</span>
            </span>
          )}
        </span>
        <span>{label}</span>
      </Link>
    </li>
  );
  return (
    <nav className="tabbar" aria-label="Places">
      <ul>
        {tab("/ask", "Home", <IconHome />, pathname === "/ask")}
        {tab("/documents", "Documents", <IconDoc />, pathname === "/documents")}
        {tab("/code", "Code", <IconCode />, pathname === "/code")}
        {admin && tab("/manage", "Manage", <IconSettings />, managing, alerts.length)}
        <li>
          <button type="button" ref={menuRef} aria-expanded={menuOpen} aria-controls="sidebar" onClick={onMenu}>
            <span className="tab-icon">
              <IconMenu />
            </span>
            <span>More</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
