import { useCallback, useEffect, useState } from "react";
import type { LeaveType, TeamCalendar } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate, formatDays, formatRange } from "../lib/format";

/**
 * Read-only team calendar. The API returns approved leave of the caller's own department for 31 days; this page
 * filters and decides nothing. Meaning is always in words (leave type, status, half day), never colour alone.
 */
export function TeamCalendarPage() {
  const { api, me } = useApp();
  const [cal, setCal] = useState<TeamCalendar | null>(null);
  const [types, setTypes] = useState<LeaveType[]>([]);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [c, t] = await Promise.all([api.core.teamCalendar(), api.core.leaveTypes()]);
      setCal(c);
      setTypes(t);
    } catch (e) {
      setError(e);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const typeName = (code: string) => types.find((t) => t.code === code)?.name ?? code;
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
              {cal.entries.map((e) => (
                <li key={`${e.user_id}-${e.start_date}-${e.end_date}-${e.half_day ?? "full"}`} className="card">
                  <p>
                    <strong>{e.display_name}</strong>
                    {e.user_id === me.id ? " (you)" : ""} <span className="chip chip-approved">Approved</span>
                  </p>
                  <p>
                    {typeName(e.leave_type)}: {formatRange(e.start_date, e.end_date, e.half_day)} (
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
