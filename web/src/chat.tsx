import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Api, AskResponse } from "./api";
import { ApiError } from "./api/errors";
import { AppContext } from "./context";
import { resetCodeJobs } from "./lib/codeJobs";
import { syncOn } from "./lib/prefs";

/** One line in a conversation. Errors stay in memory only; everything else is kept for this tab (sessionStorage). */
export type ThreadItem =
  | { kind: "user"; id: string; text: string }
  /** doc: the one document it was asked about. alone: the person asked not to read it with the question before. */
  | { kind: "answer"; id: string; resp: AskResponse; doc?: string; alone?: boolean }
  | { kind: "stopped"; id: string }
  | { kind: "error"; id: string; question: string; error: unknown }
  | { kind: "note"; id: string; text: string; tone: "progress" | "ready" | "info" | "local" }
  | { kind: "upload-error"; id: string; error: unknown; message?: string }
  /** An Atlas Fixer code job. Its live state is in memory (lib/codeJobs.ts); never saved to the account chats. */
  | { kind: "code-job"; id: string; jobId: string; summary: string }
  /** An app that Atlas Fixer builds (components/BuildView.tsx). Kept in this tab; never saved to the account chats. */
  | { kind: "build"; id: string; buildId: string; title: string };

export interface Chat {
  id: string;
  title: string;
  /** True once the title came from a question (a chat opened by an upload gets the first question as title later). */
  titled: boolean;
  items: ThreadItem[];
  /** The one document this chat asks about ("this document"); unset means all readable documents. */
  doc?: ChatDocument | null;
  /** Saved on the server, but its lines are not loaded yet (they load when the chat is opened). */
  stub?: boolean;
  updatedAt?: string;
}

export interface ChatDocument {
  id: string;
  title: string;
}

export const CHAT_MAX = 20;
const PREFIX = "atlas-chats:";
const OLD_HISTORY_KEY = "atlas-ask-history";

let seq = 0;
export const newId = () => `${Date.now().toString(36)}-${(++seq).toString(36)}`;

/** Forget every conversation kept in this tab (on sign-out: they can hold personal details). */
export function clearChatStorage() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && (k.startsWith(PREFIX) || k === OLD_HISTORY_KEY)) keys.push(k);
    }
    keys.forEach((k) => sessionStorage.removeItem(k));
    localStorage.removeItem("atlas-build-ends"); // how builds ended (lib/builds.ts): names of apps, not for the next person
  } catch {
    /* storage may be blocked; nothing to clear */
  }
}

/** Largest body sent for one chat, a little under the server's 200 KB limit for the items. */
const BODY_MAX = 180_000;

/** The body saved for a chat: within the API limits, and without the source excerpts (those are only kept in this tab,
 *  so a person who later loses access to a document does not keep reading its text from old chats). */
export function saveBody(c: Chat) {
  const strip = (it: ThreadItem): ThreadItem =>
    it.kind === "answer" ? { ...it, resp: { ...it.resp, sources: it.resp.sources.map((s) => ({ ...s, excerpt: "" })) } } : it;
  let items = c.items.filter(keep).map(strip).slice(-400);
  while (items.length > 1 && JSON.stringify(items).length > BODY_MAX) items = items.slice(1); // drop the oldest first
  return { title: c.title.slice(0, 120), doc: c.doc ?? null, items };
}

// Code jobs are not kept here: they can hold code and file names from a private repository, so they stay out of the account chats.
const keep = (it: ThreadItem) => it.kind !== "code-job" && (it.kind === "user" || it.kind === "answer" || it.kind === "stopped" || (it.kind === "note" && it.tone !== "progress" && it.tone !== "local"));

function readChats(key: string): Chat[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (c): c is Chat =>
          typeof c === "object" && c !== null && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.items),
      )
      .slice(0, CHAT_MAX)
      .map((c) => ({
        ...c,
        // A job that was running when the tab reloaded is not running any more.
        items: c.items.map((it) =>
          it.kind === "note" && it.tone === "local" && typeof it.text === "string" ? { ...it, text: it.text.replace(/\(in progress\)$/, "(interrupted)") } : it,
        ),
      }));
  } catch {
    return [];
  }
}

function writeChats(key: string, chats: Chat[]) {
  try {
    // In this tab a code job is kept as one summary line only (the code, diff and output stay in memory).
    const asNote = (it: ThreadItem): ThreadItem =>
      it.kind === "code-job" ? { kind: "note", id: it.id, text: it.summary, tone: "local" } : it;
    // Summary notes of code jobs (tone "local") and builds stay in this tab only: written here, but never saved to the account.
    const slim = chats.map((c) => ({ ...c, items: c.items.map(asNote).filter((it) => keep(it) || it.kind === "build" || (it.kind === "note" && it.tone === "local")) }));
    sessionStorage.setItem(key, JSON.stringify(slim));
  } catch {
    /* storage can be blocked or full; the chats still live in memory */
  }
}

export interface ChatStore {
  chats: Chat[];
  currentId: string | null;
  current: Chat | null;
  /** The open chat right now, also before the next render. Code that waited for something must use this, not `currentId`. */
  openId: () => string | null;
  /** Show an empty conversation. The chat itself is made when the first line is added. */
  newChat: () => void;
  openChat: (id: string) => void;
  /** Make a chat (now current) and return its id. */
  startChat: (title: string, titled: boolean) => string;
  add: (chatId: string, ...items: ThreadItem[]) => void;
  /** Replace one item with others (or remove it when `next` is empty). */
  replace: (chatId: string, itemId: string, next: ThreadItem[]) => void;
  setTitle: (chatId: string, title: string) => void;
  /** Delete a chat; when it was open, an empty chat shows. */
  removeChat: (chatId: string) => void;
  /** Delete every chat in this tab. */
  clearAll: () => void;
  /** Set or clear the document a chat asks about. */
  setDocument: (chatId: string, doc: ChatDocument | null) => void;
}

const ChatContext = createContext<ChatStore | null>(null);

export function ChatProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const key = PREFIX + userId;
  const [chats, setChats] = useState<Chat[]>(() => readChats(key));
  // A new tab view opens on an empty chat; earlier ones are in Recent.
  const [currentId, setCurrentIdState] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  const setCurrentId = useCallback((id: string | null) => {
    shown.current = id;
    setCurrentIdState(id);
  }, []);
  const openId = useCallback(() => shown.current, []);
  const api: Api | undefined = useContext(AppContext)?.api;

  // A different person (or sign-out): stop their code jobs, close the streams and cancel what still runs on the laptop.
  useEffect(() => () => resetCodeJobs(), [userId]);

  // A stub is written only when it holds a build's card: the server never has that, so the tab must keep it
  useEffect(() => writeChats(key, chats.filter((c) => !c.stub || c.items.length > 0)), [key, chats]);

  // ---- Chat history on the server (Core /api/v1/chats), so chats follow the person to other devices. ----
  // Off in Settings, or when this server has no chat routes yet (then everything stays in this tab, as before).
  const syncing = useRef(false);
  const saved = useRef(new Map<string, string>()); // chat id -> JSON last sent, to skip saves with no change
  const inflight = useRef(new Map<string, Promise<unknown>>()); // chat id -> save on its way (a delete waits for it)
  useEffect(() => {
    if (!api?.core.chats || !syncOn()) return;
    let live = true;
    api.core.chats.list().then(
      (list) => {
        if (!live) return;
        syncing.current = true;
        setChats((local) => {
          // The server's copy may be newer (another device). A tab copy of a chat the server has is not saved back:
          // it becomes a stub and is read from the server when opened. Chats only in this tab are saved as new.
          const onServer = new Map(list.map((r) => [r.id, r]));
          const mine = local.map((c) => {
            const r = onServer.get(c.id);
            return r ? { id: c.id, title: r.title, titled: true, items: c.items.filter((it) => it.kind === "build"), stub: true, updatedAt: r.updated_at } : c;
          });
          const have = new Set(local.map((c) => c.id));
          const stubs: Chat[] = list
            .filter((r) => !have.has(r.id))
            .map((r) => ({ id: r.id, title: r.title, titled: true, items: [], stub: true, updatedAt: r.updated_at }));
          return [...mine, ...stubs].slice(0, CHAT_MAX * 5);
        });
      },
      () => {
        syncing.current = false; // no chat routes or offline: keep chats in this tab only
      },
    );
    return () => {
      live = false;
    };
  }, [api]);

  // Save changed chats a moment after the change (one request per chat, never while it is still a stub).
  useEffect(() => {
    if (!api?.core.chats || !syncing.current || !syncOn()) return;
    const t = window.setTimeout(() => {
      for (const c of chats) {
        if (c.stub || c.items.length === 0) continue;
        const body = saveBody(c);
        if (body.items.length === 0) continue; // e.g. a chat that only holds a code job: nothing to save
        const json = JSON.stringify(body);
        if (saved.current.get(c.id) === json) continue;
        saved.current.set(c.id, json);
        const after = inflight.current.get(c.id) ?? Promise.resolve(); // one save per chat at a time, in order
        const p: Promise<unknown> = after
          .then(() => api.core.chats!.save(c.id, body))
          .catch((e: unknown) => {
            // Too large or refused (413, 422): sending it again cannot work. Anything else: try again on the next change.
            const st = e instanceof ApiError ? e.status : 0;
            if (st !== 413 && st !== 422) saved.current.delete(c.id);
          })
          .finally(() => {
            if (inflight.current.get(c.id) === p) inflight.current.delete(c.id);
          });
        inflight.current.set(c.id, p);
      }
    }, 800);
    return () => window.clearTimeout(t);
  }, [api, chats]);

  const touch = (list: Chat[], chatId: string, f: (c: Chat) => Chat) => {
    const i = list.findIndex((c) => c.id === chatId);
    if (i < 0) return list;
    const next = [...list];
    next[i] = f(list[i]);
    return next;
  };

  const newChat = useCallback(() => setCurrentId(null), [setCurrentId]);
  const openChat = useCallback(
    (id: string) => {
      setCurrentId(id);
      const c = chats.find((x) => x.id === id);
      if (!c?.stub || !api?.core.chats) return;
      api.core.chats.get(id).then(
        (r) => {
          const items = (Array.isArray(r.items) ? r.items : []) as ThreadItem[];
          saved.current.set(id, JSON.stringify({ title: r.title, doc: r.doc ?? null, items }));
          // A question asked while it was loading stays, after the saved lines.
          setChats((list) => touch(list, id, (x) => ({ ...x, title: r.title, doc: r.doc ?? null, items: [...x.items.filter((it) => it.kind === "build"), ...items, ...x.items.filter((it) => it.kind !== "build")], stub: false })));
        },
        (e: unknown) => {
          // Only "not found" makes it an empty chat. Offline or a server error keeps it a stub: it is never saved over
          // the stored history, and opening it again tries again.
          if (e instanceof ApiError && e.status === 404) setChats((list) => touch(list, id, (x) => ({ ...x, stub: false })));
        },
      );
    },
    [api, chats, setCurrentId],
  );
  const startChat = useCallback((title: string, titled: boolean) => {
    const id = newId();
    setChats((list) => [{ id, title: title.slice(0, 120), titled, items: [] }, ...list].slice(0, CHAT_MAX * 5));
    setCurrentId(id);
    return id;
  }, [setCurrentId]);
  const add = useCallback(
    (chatId: string, ...items: ThreadItem[]) =>
      setChats((list) => {
        const i = list.findIndex((c) => c.id === chatId);
        if (i < 0) return list;
        const updated = { ...list[i], items: [...list[i].items, ...items] };
        // The chat that changed moves to the top of Recent.
        return [updated, ...list.slice(0, i), ...list.slice(i + 1)];
      }),
    [],
  );
  const replace = useCallback(
    (chatId: string, itemId: string, next: ThreadItem[]) =>
      setChats((list) =>
        touch(list, chatId, (c) => {
          const at = c.items.findIndex((it) => it.id === itemId);
          if (at < 0) return next.length ? { ...c, items: [...c.items, ...next] } : c;
          return { ...c, items: [...c.items.slice(0, at), ...next, ...c.items.slice(at + 1)] };
        }),
      ),
    [],
  );
  const setTitle = useCallback(
    (chatId: string, title: string) => setChats((list) => touch(list, chatId, (c) => ({ ...c, title: title.slice(0, 120), titled: true }))),
    [],
  );

  const removeChat = useCallback(
    (chatId: string) => {
      setChats((list) => list.filter((c) => c.id !== chatId));
      if (shown.current === chatId) setCurrentId(null);
      saved.current.delete(chatId);
      // Wait for a save on its way, so it cannot bring the chat back. Always asked, even with saving off: "delete" means everywhere.
      const wait = inflight.current.get(chatId) ?? Promise.resolve();
      void wait.then(() => api?.core.chats?.remove(chatId)).catch(() => {}); // already gone is fine
    },
    [api, setCurrentId],
  );

  const clearAll = useCallback(() => {
    setChats([]);
    setCurrentId(null);
    saved.current.clear();
    const waits = [...inflight.current.values()];
    void Promise.allSettled(waits).then(() => api?.core.chats?.removeAll()).catch(() => {});
  }, [api, setCurrentId]);

  const setDocument = useCallback(
    (chatId: string, doc: ChatDocument | null) =>
      setChats((list) => touch(list, chatId, (c) => ({ ...c, doc: doc ? { id: doc.id, title: doc.title.slice(0, 120) } : null }))),
    [],
  );

  const value = useMemo<ChatStore>(
    () => ({
      chats,
      currentId,
      current: chats.find((c) => c.id === currentId) ?? null,
      openId,
      newChat,
      openChat,
      startChat,
      add,
      replace,
      setTitle,
      removeChat,
      clearAll,
      setDocument,
    }),
    [chats, currentId, openId, newChat, openChat, startChat, add, replace, setTitle, removeChat, clearAll, setDocument],
  );
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChats(): ChatStore {
  const v = useContext(ChatContext);
  if (!v) throw new Error("useChats outside ChatProvider");
  return v;
}
