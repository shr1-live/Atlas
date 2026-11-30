import { useCallback, useEffect, useRef, useState } from "react";
import type { TeamCalendar } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate, formatDays, formatRange } from "../lib/format";

/**
 * Read-only team calendar. The API returns approved leave of the caller's own department for 31 days; this page
 * filters and decides nothing. Meaning is always in words (status, half day); colleagues' leave type is never shown, never colour alone.
 */
export function TeamCalendarPage() {
  const { api } = useApp();
  const [cal, setCal] = useState<TeamCalendar | null>(null);
  const [error, setError] = useState<unknown>(null);

  // Only the newest request may change the page: a slow older answer must not overwrite a newer one.
  const latest = useRef(0);

  const load = useCallback(async () => {
    const id = ++latest.current;
    setError(null);
    setCal(null);
    try {
      const c = await api.core.teamCalendar();
      if (id !== latest.current) return;
      setCal(c);
    } catch (e) {
      if (id !== latest.current) return;
      setError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
    return () => {
      latest.current += 1; // ignore an answer that arrives after the page is gone or the api changed
    };
  }, [load]);

  const team = cal?.departments.map((d) => d.name).join(", ");

  return (
    <main id="main">
      <h1>Team calendar</h1>
      {error ? <ErrorNotice error={error} onRetry={() => void load()} /> : null}
      {!cal && !error && (
        <div className="skeleton" aria-hidden="true">
          <span className="sr-only" role="status">
            Loading the team calendar
          </span>
        </div>
      )}
      {cal && (
        <section aria-labelledby="cal-h" className="stack">
          <h2 id="cal-h">
            {formatDate(cal.from)} to {formatDate(cal.to)}
          </h2>
          <p className="muted">
            {team ? `Team: ${team}. ` : "You are not in a department yet, so there is no team to show. "}
            This list shows approved leave only. Requests that wait for a decision are not shown.
          </p>
          {cal.entries.length === 0 ? (
            <p className="muted">No one in your team has approved leave in these 31 days.</p>
          ) : (
            <ul className="cards" aria-label="Approved leave in the next 31 days">
              {cal.entries.map((e, i) => (
                <li key={`${i}-${e.start_date}-${e.end_date}-${e.half_day ?? "full"}`} className="card">
                  <p>
                    <strong>{e.display_name}</strong>
                    {e.is_me ? " (you)" : ""} <span className="chip chip-approved">Approved</span>
                  </p>
                  <p>
                    {e.label}: {formatRange(e.start_date, e.end_date, e.half_day)} (
                    {formatDays(e.working_days)})
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
