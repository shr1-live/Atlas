import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AskResponse } from "./api";

/** One line in a conversation. Errors stay in memory only; everything else is kept for this tab (sessionStorage). */
export type ThreadItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "answer"; id: string; resp: AskResponse }
  | { kind: "stopped"; id: string }
  | { kind: "error"; id: string; question: string; error: unknown }
  | { kind: "note"; id: string; text: string; tone: "progress" | "ready" | "info" }
  | { kind: "upload-error"; id: string; error: unknown; message?: string };

export interface Chat {
  id: string;
  title: string;
  /** True once the title came from a question (a chat opened by an upload gets the first question as title later). */
  titled: boolean;
  items: ThreadItem[];
  /** The one document this chat asks about ("this document"); unset means all readable documents. */
  doc?: ChatDocument | null;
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
  } catch {
    /* storage may be blocked; nothing to clear */
  }
}

const keep = (it: ThreadItem) => it.kind === "user" || it.kind === "answer" || it.kind === "stopped" || (it.kind === "note" && it.tone !== "progress");

function readChats(key: string): Chat[] {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (c): c is Chat =>
          typeof c === "object" && c !== null && typeof c.id === "string" && typeof c.title === "string" && Array.isArray(c.items),
      )
      .slice(0, CHAT_MAX);
  } catch {
    return [];
  }
}

function writeChats(key: string, chats: Chat[]) {
  try {
    const slim = chats.map((c) => ({ ...c, items: c.items.filter(keep) }));
    sessionStorage.setItem(key, JSON.stringify(slim));
  } catch {
    /* storage can be blocked or full; the chats still live in memory */
  }
}

export interface ChatStore {
  chats: Chat[];
  currentId: string | null;
  current: Chat | null;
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
  const [currentId, setCurrentId] = useState<string | null>(null);

  useEffect(() => writeChats(key, chats), [key, chats]);

  const touch = (list: Chat[], chatId: string, f: (c: Chat) => Chat) => {
    const i = list.findIndex((c) => c.id === chatId);
    if (i < 0) return list;
    const next = [...list];
    next[i] = f(list[i]);
    return next;
  };

  const newChat = useCallback(() => setCurrentId(null), []);
  const openChat = useCallback((id: string) => setCurrentId(id), []);
  const startChat = useCallback((title: string, titled: boolean) => {
    const id = newId();
    setChats((list) => [{ id, title: title.slice(0, 120), titled, items: [] }, ...list].slice(0, CHAT_MAX));
    setCurrentId(id);
    return id;
  }, []);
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

  const removeChat = useCallback((chatId: string) => {
    setChats((list) => list.filter((c) => c.id !== chatId));
    setCurrentId((cur) => (cur === chatId ? null : cur));
  }, []);

  const clearAll = useCallback(() => {
    setChats([]);
    setCurrentId(null);
  }, []);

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
    [chats, currentId, newChat, openChat, startChat, add, replace, setTitle, removeChat, clearAll, setDocument],
  );
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChats(): ChatStore {
  const v = useContext(ChatContext);
  if (!v) throw new Error("useChats outside ChatProvider");
  return v;
}
