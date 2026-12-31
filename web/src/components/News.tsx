import { Link, useLocation } from "react-router-dom";
import { useApp } from "../context";
import { dismissNews, useNews } from "../lib/news";
import { IconClose } from "./Icons";


/** A strip at the top of the page: a new security alert, a due reminder or a finished app. It stays until the person closes it, and covers nothing. */
export function News() {
  const { api } = useApp();
  const { pathname } = useLocation();
  // The Security page shows the alerts itself
  const all = useNews().filter((n) => !(n.alert && pathname === "/admin/security"));
  const news = [...all].sort((a, b) => Number(!!b.project) - Number(!!a.project)); // a finished app was waited for: never behind old alerts
  // At most one of each kind: a reminder or a finished app, and an alert. Neither can hide the other.
  const shown = [news.find((n) => !n.alert), news.find((n) => n.alert)].filter((n) => n !== undefined);
  return (
    <div className="news" role="status">
      {shown.map((n, i) => (
        <div key={n.id} className={n.alert ? "news-item news-alert" : "news-item"}>
          <p>
            {n.text[0].toUpperCase() + n.text.slice(1)}
            {i === shown.length - 1 && news.length > shown.length && <small className="news-more">{news.length - shown.length} more after this</small>}
          </p>
          {n.alert && (
            <Link to={n.to ?? "/admin/security"} onClick={() => dismissNews(n.id)}>
              Show me
            </Link>
          )}
          {n.project && (
            <button type="button" className="btn btn-small" onClick={() => void api.local?.openProject?.(n.project!).then(() => dismissNews(n.id), () => {})}>
              Open it
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Close this message" title="Close" onClick={() => dismissNews(n.id)}>
            <IconClose />
          </button>
        </div>
      ))}
    </div>
  );
}
