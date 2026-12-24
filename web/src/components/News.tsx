import { Link } from "react-router-dom";
import { useApp } from "../context";
import { dismissNews, useNews } from "../lib/news";
import { IconClose } from "./Icons";


/** Small messages in the corner: a new security alert, a due reminder or a finished app. They stay until the person closes them. */
export function News() {
  const { api } = useApp();
  const all = useNews();
  // At most one of each kind, so that they do not cover the page: a reminder or a finished app, and an alert
  const news = [...all].sort((a, b) => Number(!!b.project) - Number(!!a.project)); // a finished app was waited for: never behind old alerts
  const shown = [news.find((n) => !n.alert), news.find((n) => n.alert)].filter((n) => n !== undefined);
  return (
    <div className="news" role="status">
      {shown.map((n) => (
        <div key={n.id} className={n.alert ? "news-item news-alert" : "news-item"}>
          <p>{n.text[0].toUpperCase() + n.text.slice(1)}</p>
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
      {news.length > shown.length && <p className="news-item news-more">{news.length - shown.length} more. Close one to see the next.</p>}
    </div>
  );
}
