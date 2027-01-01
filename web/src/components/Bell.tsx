import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import type { Notices } from "../lib/notices";
import { ago, safeLink } from "../lib/work";
import { IconBell, IconClose } from "./Icons";
import "../work.css";

/** The notices of Team tasks and Quality: a button with a number, and a list that opens beside it. */
export function Bell({ notices, onGo }: { notices: Notices; onGo?: () => void }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { unseen, items, known } = notices;

  const close = () => {
    setOpen(false);
    btn.current?.focus();
  };
  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const away = (e: PointerEvent) => {
      const to = e.target as Node;
      if (!panel.current?.contains(to) && !btn.current?.contains(to)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className="icon-btn bell"
        aria-label={unseen ? `Notices, ${unseen} new` : "Notices"}
        title="Notices"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          if (!open) notices.look();
          setOpen(!open);
        }}
      >
        <IconBell />
        {unseen > 0 && (
          <span className="bell-count" aria-hidden="true">
            {unseen > 99 ? "99+" : unseen}
          </span>
        )}
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            className="bell-panel"
            role="dialog"
            aria-label="Notices"
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation(); // the menu of a phone below it stays open
              close();
            }}
            onBlur={(e) => {
              if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node) && e.relatedTarget !== btn.current) setOpen(false);
            }}
          >
            <div className="bell-head">
              <h2>Notices</h2>
              {unseen > 0 && (
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => {
                    notices.seen(items.filter((n) => !n.seen).map((n) => n.id)); // what is on the screen: one that came a second ago stays new
                    panel.current?.focus();
                  }}
                >
                  Mark all as read
                </button>
              )}
              <button type="button" className="icon-btn" aria-label="Close notices" title="Close" onClick={close}>
                <IconClose />
              </button>
            </div>
            {items.length === 0 ? (
              <p className="muted bell-none">{known ? "Nothing yet. Atlas tells you here when somebody gives you a task, or when a merged change was reviewed." : "The notices could not be read just now."}</p>
            ) : (
              <ul className="bell-list">
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      className={n.seen ? "bell-item" : "bell-item bell-new"}
                      onClick={() => {
                        if (!n.seen) notices.seen([n.id]);
                        setOpen(false);
                        onGo?.();
                        const to = safeLink(n.link);
                        if (to) navigate(to);
                      }}
                    >
                      <span>
                        {!n.seen && <span className="sr-only">New: </span>}
                        {n.words}
                      </span>
                      <span className="muted small">{ago(n.at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
