/**
 * Settings for Atlas Fixer, the local agent on this laptop. It is not the Atlas login and not an Atlas server:
 * the address may only be this computer (127.0.0.1 or localhost), and the token stays in this tab (sessionStorage).
 * The token is never put in localStorage, never logged, and never sent to the Atlas servers.
 */

const URL_KEY = "atlas.local.url";
const TOKEN_KEY = "atlas.local.token";
const MODE_KEY = "atlas.mode";

export const LOCAL_DEFAULT_URL = "http://127.0.0.1:8787";

/** The only port allowed: the page's security policy (CSP) only lets it talk to 127.0.0.1:8787 and localhost:8787. */
export const LOCAL_PORT = "8787";

/** Only http://127.0.0.1:8787 or http://localhost:8787. Returns the clean origin, or null for anything else. */
export function normalizeLocalUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || /\s/.test(raw)) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:") return null;
  if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") return null;
  if (u.port !== LOCAL_PORT) return null;
  if (u.username || u.password || u.search || u.hash) return null;
  if (u.pathname !== "/" && u.pathname !== "") return null;
  return `http://${u.hostname}:${LOCAL_PORT}`;
}

function get(store: () => Storage, key: string): string | null {
  try {
    return store().getItem(key);
  } catch {
    return null; // storage can be blocked
  }
}
function put(store: () => Storage, key: string, value: string | null) {
  try {
    if (value === null || value === "") store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    /* storage can be blocked */
  }
}

export interface LocalConfig {
  url: string;
  token: string;
}

export function readLocalConfig(): LocalConfig | null {
  const url = normalizeLocalUrl(get(() => localStorage, URL_KEY) ?? "");
  const token = get(() => sessionStorage, TOKEN_KEY) ?? "";
  return url && token ? { url, token } : null;
}
export const savedLocalUrl = () => normalizeLocalUrl(get(() => localStorage, URL_KEY) ?? "") ?? "";
export const savedLocalToken = () => get(() => sessionStorage, TOKEN_KEY) ?? "";

export function saveLocalConfig(url: string, token: string) {
  put(() => localStorage, URL_KEY, url); // the address is not a secret
  put(() => sessionStorage, TOKEN_KEY, token);
  window.dispatchEvent(new Event("atlas:local-config"));
}
export function clearLocalConfig() {
  put(() => localStorage, URL_KEY, null);
  put(() => sessionStorage, TOKEN_KEY, null);
  window.dispatchEvent(new Event("atlas:local-config"));
}

export type Mode = "documents" | "code";
export const readMode = (): Mode => (get(() => sessionStorage, MODE_KEY) === "code" ? "code" : "documents");
export const saveMode = (m: Mode) => put(() => sessionStorage, MODE_KEY, m === "code" ? "code" : null);

/** Ask the app to open Settings on the Local agent tab (Settings is a dialog owned by the app shell). */
export const openLocalSettings = () => window.dispatchEvent(new CustomEvent("atlas:open-settings", { detail: "local" }));

/** A github.com repository page address. Returns the clean address, or null. */
export function normalizeRepo(input: string): string | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/.exec(input.trim());
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

/** The repository of the last code task, so that it need not be typed again. The trust box is never remembered. */
const REPO_KEY = "atlas.code.repo";
export const lastRepo = (): string => normalizeRepo(get(() => localStorage, REPO_KEY) ?? "") ?? "";
export const saveRepo = (repo: string) => put(() => localStorage, REPO_KEY, repo);

/** Only https links from outside are shown as links. */
export const isHttps = (u: string | null | undefined): u is string => {
  if (!u) return false;
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};

/** The answer writer chosen in the Model menu, kept for this tab only ("" is Auto). */
const PROVIDER_KEY = "atlas.provider";
const PROVIDERS = ["extractive", "gemini", "claude", "ollama", "llamacpp", "laptop"];
let notStored = ""; // storage can be blocked: "only my laptop" must still hold
export const readProvider = (): string => {
  const v = get(() => sessionStorage, PROVIDER_KEY) ?? notStored;
  return PROVIDERS.includes(v) ? v : "";
};
export const saveProvider = (p: string) => {
  put(() => sessionStorage, PROVIDER_KEY, p);
  notStored = (get(() => sessionStorage, PROVIDER_KEY) ?? "") === p ? "" : p;
};

/** The link that makes Atlas Fixer send this browser back here with its token (one click, no copy and paste). */
export const pairUrl = (base = LOCAL_DEFAULT_URL, here = window.location.origin) =>
  `${base}/pair?return=${encodeURIComponent(here)}`;

/**
 * Called once at start. If the address ends in #atlas-pair=<token> (Atlas Fixer put it there), save it as the
 * connection to the default local address and remove it from the address bar. Anything else is left alone,
 * because the sign-in link also uses the #fragment. Returns true when a token was picked up.
 */
export function pickUpPairing(): boolean {
  let value: string | null = null;
  try {
    value = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("atlas-pair");
  } catch {
    return false;
  }
  if (value === null) return false;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(value)) return false;
  saveLocalConfig(LOCAL_DEFAULT_URL, value);
  return true;
}

/** The home page: a reload there loses nothing. */
const start = () => ["/", "/ask"].includes(window.location.pathname);
const AGAIN_KEY = "atlas.local.again";
/**
 * A new tab connects by itself, when this browser was connected before (the address is saved, "Disconnect" removes it) and Atlas Fixer
 * answers. Same way as the click: Atlas Fixer sends the token back only to an allowed address. Once per tab, only on the home page,
 * and never while a sign-in link is being handled.
 */
export async function connectAgain(go: (url: string) => void = (u) => window.location.replace(u), ask: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  const url = savedLocalUrl();
  if (!url || savedLocalToken() || !start() || window.location.hash || window.location.search || get(() => sessionStorage, AGAIN_KEY)) return false;
  put(() => sessionStorage, AGAIN_KEY, "1");
  if (!get(() => sessionStorage, AGAIN_KEY)) return false; // storage is blocked: it would go round for ever
  // Whoever has begun to type or click is not interrupted
  let busy = false;
  const touched = () => (busy = true);
  const signs = ["pointerdown", "keydown"] as const;
  signs.forEach((x) => window.addEventListener(x, touched, true));
  try {
    const r = await ask(`${url}/health?quick=1`, { signal: AbortSignal.timeout(3000) });
    if (!r.ok || ((await r.json()) as { ok?: unknown }).ok !== true) return false;
  } catch {
    return false; // Atlas Fixer does not run on this computer now
  } finally {
    signs.forEach((x) => window.removeEventListener(x, touched, true));
  }
  if (busy || !start() || window.location.hash || window.location.search || savedLocalToken()) return false;
  go(pairUrl(url));
  return true;
}
