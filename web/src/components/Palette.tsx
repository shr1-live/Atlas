/**
 * One place to do anything: press Ctrl+K (Cmd+K on a Mac) anywhere in Atlas.
 *
 * Type a page name to go there, or type a whole sentence: the first two actions send it to Atlas
 * as a question about your documents, or to Atlas Code as a coding task. Nothing here does the work
 * itself; it only opens the right page with your words, so the usual rules and prompts still apply.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { NavItem } from "../App";
import { IconChat, IconClose, IconCode, IconCompose, IconMoon, IconSettings, IconSun } from "./Icons";

export type PaletteAction = {
  id: string;
  label: string;
  hint?: string;
  keywords?: string;
  icon?: JSX.Element;
  run: () => void;
};

/** Words that make "draft a leave request" worth offering. Only an offer: nothing is sent or decided from here. */
export const LEAVE_DRAFT_KEY = "atlas:leave-draft";
const LEAVE_WORDS = /\b(leave|vacation|holiday|time off|day off|days off|sick|off on|off from|pto)\b/i;

export function paletteActions(opts: {
  nav: NavItem[];
  text: string;
  theme: "light" | "dark";
  navigate: (to: string) => void;
  onTheme: () => void;
  onNewChat: () => void;
}): PaletteAction[] {
  const typed = opts.text.trim();
  const out: PaletteAction[] = [];
  if (typed.length > 2) {
    out.push({
      id: "ask",
      label: `Ask Atlas: “${typed}”`,
      hint: "Answers from your documents, with sources",
      icon: <IconChat size={18} />,
      run: () => {
        opts.navigate("/ask");
        window.dispatchEvent(new CustomEvent("atlas:ask", { detail: typed }));
      },
    });
    if (LEAVE_WORDS.test(typed) && opts.nav.some((n) => n.to === "/requests"))
      out.push({
        id: "leave",
        label: `Draft a leave request: “${typed}”`,
        hint: "Atlas proposes the dates. You press Send; a manager decides",
        icon: <IconCompose size={18} />,
        run: () => {
          try {
            sessionStorage.setItem(LEAVE_DRAFT_KEY, typed.slice(0, 500));   // the page may not be mounted yet: it reads this on mount
          } catch {
            /* storage can be blocked; the event below still reaches a page that is already open */
          }
          opts.navigate("/requests");
          setTimeout(() => window.dispatchEvent(new CustomEvent("atlas:leave-draft", { detail: typed })), 0);
        },
      });
    if (opts.nav.some((n) => n.to === "/code"))
      out.push({
        id: "code",
        label: `Code this: “${typed}”`,
        hint: "Atlas Code plans it, then asks before it changes anything",
        icon: <IconCode size={18} />,
        run: () => {
          opts.navigate("/code");
          window.dispatchEvent(new CustomEvent("atlas:code-task", { detail: typed }));
        },
      });
  }
  for (const n of opts.nav)
    out.push({
      id: `go:${n.to}`,
      label: `Go to ${n.label}`,
      keywords: n.label,
      hint: "Page",
      run: () => opts.navigate(n.to),
    });
  out.push(
    {
      id: "new-chat",
      label: "Start a new chat",
      icon: <IconCompose size={18} />,
      keywords: "new chat ask question",
      run: opts.onNewChat,
    },
    {
      id: "theme",
      label: opts.theme === "dark" ? "Switch to the light theme" : "Switch to the dark theme",
      keywords: "theme dark light appearance",
      icon: opts.theme === "dark" ? <IconSun size={18} /> : <IconMoon size={18} />,
      run: opts.onTheme,
    },
    {
      id: "settings",
      label: "Open settings",
      keywords: "settings voice preferences",
      icon: <IconSettings size={18} />,
      run: () => window.dispatchEvent(new CustomEvent("atlas:open-settings")),
    },
  );
  return out;
}

/** Keep the actions whose words all appear in what you typed (the two "do this" actions always stay). */
export function filterActions(actions: PaletteAction[], text: string): PaletteAction[] {
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return actions;
  return actions.filter((a) => {
    if (a.id === "ask" || a.id === "code" || a.id === "leave") return true;
    const hay = `${a.label} ${a.keywords ?? ""}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

type Props = {
  nav: NavItem[];
  theme: "light" | "dark";
  onTheme: () => void;
  onNewChat: () => void;
};

export function Palette({ nav, theme, onTheme, onNewChat }: Props) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        opener.current = document.activeElement;
        setText("");
        setCursor(0);
        setOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    const openIt = () => {
      opener.current = document.activeElement;
      setOpen(true);
    };
    window.addEventListener("atlas:open-palette", openIt);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("atlas:open-palette", openIt);
    };
  }, []);

  useEffect(() => {
    if (open) input.current?.focus();
    else (opener.current as HTMLElement | null)?.focus?.();
  }, [open]);

  const shown = useMemo(
    () => filterActions(paletteActions({ nav, text, theme, navigate, onTheme, onNewChat }), text),
    [nav, text, theme, navigate, onTheme, onNewChat],
  );
  const at = Math.min(cursor, Math.max(shown.length - 1, 0));

  if (!open) return null;

  function choose(a: PaletteAction | undefined) {
    if (!a) return;
    setOpen(false);
    a.run();
  }

  return (
    <div className="pal-scrim" onMouseDown={() => setOpen(false)}>
      <div
        className="pal"
        role="dialog"
        aria-modal="true"
        aria-label="What do you want to do?"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="pal-top">
          <input
            ref={input}
            className="pal-input"
            type="text"
            value={text}
            placeholder="Ask a question, describe a change, or jump to a page"
            aria-label="What do you want to do?"
            aria-controls="pal-list"
            aria-activedescendant={shown[at] ? `pal-${shown[at].id}` : undefined}
            role="combobox"
            aria-expanded="true"
            onChange={(e) => {
              setText(e.target.value);
              setCursor(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setCursor((c) => Math.min(c + 1, shown.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setCursor((c) => Math.max(c - 1, 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                choose(shown[at]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
              }
            }}
          />
          <button type="button" className="icon-btn" onClick={() => setOpen(false)} aria-label="Close">
            <IconClose size={18} />
          </button>
        </div>
        <ul className="pal-list" id="pal-list" role="listbox" aria-label="Actions">
          {shown.map((a, i) => (
            <li key={a.id}>
              <button
                type="button"
                id={`pal-${a.id}`}
                role="option"
                aria-selected={i === at}
                className={`pal-item${i === at ? " on" : ""}`}
                onMouseEnter={() => setCursor(i)}
                onClick={() => choose(a)}
              >
                <span className="pal-icon" aria-hidden="true">
                  {a.icon}
                </span>
                <span className="pal-text">
                  <span className="pal-label">{a.label}</span>
                  {a.hint ? <span className="pal-hint">{a.hint}</span> : null}
                </span>
              </button>
            </li>
          ))}
          {shown.length === 0 ? <li className="pal-empty">Nothing matches. Try other words.</li> : null}
        </ul>
        <p className="pal-foot">
          <kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to choose · <kbd>Esc</kbd> to close
        </p>
      </div>
    </div>
  );
}
