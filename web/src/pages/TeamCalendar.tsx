import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TeamCalendar, TeamLeaveEntry } from "../api";
import { ErrorNotice } from "../components/ErrorNotice";
import { useApp } from "../context";
import { formatDate, formatDays, formatRange, todayIso } from "../lib/format";
import "../leave.css";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const DAY_MS = 86400000;
const toDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const toIso = (d: Date) => d.toISOString().slice(0, 10);

interface Cell {
  iso: string;
  day: number;
  inRange: boolean;
}

/** Month grids (Monday first) that cover from..to. Pure date maths on UTC, so no time zone surprises. */
export function buildMonths(from: string, to: string): { key: string; title: string; weeks: Cell[][] }[] {
  const a = toDate(from);
  const b = toDate(to);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) return [];
  const months: { key: string; title: string; weeks: Cell[][] }[] = [];
  let y = a.getUTCFullYear();
  let m = a.getUTCMonth();
  const endY = b.getUTCFullYear();
  const endM = b.getUTCMonth();
  while (y < endY || (y === endY && m <= endM)) {
    const first = new Date(Date.UTC(y, m, 1));
    const last = new Date(Date.UTC(y, m + 1, 0));
    const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
    const cells: Cell[] = [];
    for (let i = -lead; ; i += 1) {
      const d = new Date(first.getTime() + i * DAY_MS);
      if (d > last && cells.length % 7 === 0) break;
      const inMonth = d.getUTCMonth() === m && d >= first && d <= last;
      const iso = toIso(d);
      cells.push({ iso, day: d.getUTCDate(), inRange: inMonth && iso >= from && iso <= to });
    }
    const weeks: Cell[][] = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    months.push({ key: `${y}-${m}`, title: `${MONTH_NAMES[m]} ${y}`, weeks });
    m += 1;
    if (m > 11) {
      m = 0;
      y += 1;
    }
  }
  return months;
}

function MonthGrid({ title, weeks, monthKey, entries, today }: { title: string; weeks: Cell[][]; monthKey: string; entries: TeamLeaveEntry[]; today: string }) {
  const [yy, mm] = monthKey.split("-").map(Number) as [number, number];
  const onDay = (iso: string) => entries.filter((e) => e.start_date <= iso && iso <= e.end_date);
  return (
    <section className="lv-month" aria-label={title}>
      <h3>{title}</h3>
      <table className="lv-grid">
        <caption className="sr-only">Approved leave in {title}. Each day lists who is away.</caption>
        <thead>
          <tr>
            {WEEKDAYS.map((w) => (
              <th key={w} scope="col">
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]!.iso}>
              {week.map((c, i) => {
                const outMonth = Number(c.iso.slice(5, 7)) - 1 !== mm || Number(c.iso.slice(0, 4)) !== yy;
                if (outMonth) return <td key={c.iso} className="lv-out" aria-hidden="true" />;
                const away = c.inRange ? onDay(c.iso) : [];
                const isToday = c.iso === today;
                const cls = [!c.inRange ? "lv-out" : "", i >= 5 ? "lv-weekend" : "", isToday ? "lv-today" : ""].filter(Boolean).join(" ");
                return (
                  <td key={c.iso} className={cls || undefined}>
                    <span className="lv-daynum">
                      <time dateTime={c.iso}>
                        {c.day}
                        <span className="sr-only"> {formatDate(c.iso)}</span>
                      </time>
                      {isToday && <span className="lv-today-tag">Today</span>}
                    </span>
                    {away.map((e, k) => (
                      <span key={`${k}-${e.display_name}`} className={`lv-chip${e.is_me ? " lv-chip-me" : ""}`}>
                        {e.display_name}
                        {e.is_me ? " (you)" : ""}
                        {e.half_day ? (e.half_day === "am" ? " AM" : " PM") : ""}
                        <span className="sr-only">, {e.label}</span>
                      </span>
                    ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Read-only team calendar. The API returns approved leave of the caller's own department for 31 days; this page
 * filters and decides nothing. Meaning is always in words (status, half day); colleagues' leave type is never shown, never colour alone.
 * Month view is a grid of that same window. The list is the default on small screens.
 */
export function TeamCalendarPage() {
  const { api } = useApp();
  const [cal, setCal] = useState<TeamCalendar | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [view, setView] = useState<"month" | "list">(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(min-width: 900px)").matches ? "month" : "list",
  );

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

  const months = useMemo(() => (cal ? buildMonths(cal.from, cal.to) : []), [cal]);
  const team = cal?.departments.map((d) => d.name).join(", ");

  return (
    <main id="main" className="lv-page">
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
          <div className="lv-head">
            <h2 id="cal-h">
              {formatDate(cal.from)} to {formatDate(cal.to)}
            </h2>
            <div className="seg" role="group" aria-label="Calendar view">
              <button type="button" aria-pressed={view === "month"} onClick={() => setView("month")}>
                Month view
              </button>
              <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>
                List view
              </button>
            </div>
          </div>
          <p className="muted">
            {team ? `Team: ${team}. ` : "You are not in a department yet, so there is no team to show. "}
            This list shows approved leave only. Requests that wait for a decision are not shown.
          </p>
          <ul className="lv-legend" aria-label="Legend">
            <li>
              <span className="lv-swatch" aria-hidden="true" /> Away (approved leave)
            </li>
            <li>
              <span className="lv-swatch lv-swatch-me" aria-hidden="true" /> Your own leave, marked (you)
            </li>
            <li>
              <span className="lv-swatch lv-swatch-today" aria-hidden="true" /> Today
            </li>
          </ul>
          {cal.entries.length === 0 ? (
            <div className="card lv-empty">
              <h3>No one is away</h3>
              <p className="muted">No one in your team has approved leave in these 31 days.</p>
            </div>
          ) : view === "month" ? (
            months.map((mo) => (
              <MonthGrid key={mo.key} monthKey={mo.key} title={mo.title} weeks={mo.weeks} entries={cal.entries} today={todayIso()} />
            ))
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
