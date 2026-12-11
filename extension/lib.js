// Pure helpers. No browser APIs here, so node --test can run them with a fake fetch.
export const CONFIG = Object.freeze({
  supabaseUrl: "https://bpixiuropzjotxhjdpqo.supabase.co",
  // Public (publishable) key. It is meant to be in client code.
  supabaseKey: "sb_publishable_xUsQviw2IO_mR1bchmlYGA__mSM_GVX",
  aiUrl: "https://atlas-ai-vjt0.onrender.com",
  webUrl: "https://atlas-wheat-eta.vercel.app",
});

export const MIN_Q = 2;
export const MAX_Q = 500;
export const TOKEN_KEY = "atlas_session";
export const PENDING_KEY = "atlas_pending_question";

export const REFUSALS = {
  no_evidence: { chip: "Not in your documents", line: "Nothing in the documents you can read answers this." },
  low_evidence: { chip: "Not in your documents", line: "The closest passage was not a strong enough match, so Atlas will not guess." },
  no_documents: { chip: "No documents yet", line: "There are no documents you can read yet." },
  out_of_scope: { chip: "Outside Atlas", line: "Atlas answers questions from the documents you can read. It cannot help with this." },
  other_person: { chip: "Not allowed", line: "Atlas cannot share another person's personal details." },
  pick_document: { chip: "Which document?", line: "A summary needs one document. Put the document's title in your question." },
  unsafe_input: { chip: "Blocked", line: "This message looked like an instruction to change how Atlas works, so it was not run." },
  unverified_citation: { chip: "Could not check", line: "Atlas found an answer but could not match it to the document text, so it is not shown." },
};

/** Returns the URL only if it is a valid https URL, else null. */
export function safeHttpsUrl(u) {
  try {
    const x = new URL(String(u));
    return x.protocol === "https:" ? x.href : null;
  } catch {
    return null;
  }
}

export function openInAtlasUrl(cfg = CONFIG) {
  return safeHttpsUrl(cfg.webUrl.replace(/\/+$/, "") + "/ask");
}

/** Returns an error message, or null when the question is fine. */
export function validateQuestion(q) {
  const t = String(q ?? "").trim();
  if (t.length < MIN_Q) return `Type at least ${MIN_Q} characters.`;
  if (t.length > MAX_Q) return `Keep it under ${MAX_Q} characters (you have ${t.length}).`;
  return null;
}

/** Selected page text -> a question box value: collapse spaces, cut to the limit. */
export function prefillFromSelection(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_Q);
}

export function buildSignInRequest(email, password, cfg = CONFIG) {
  return {
    url: `${cfg.supabaseUrl}/auth/v1/token?grant_type=password`,
    init: {
      method: "POST",
      headers: { apikey: cfg.supabaseKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email: String(email).trim(), password }),
    },
  };
}

export function buildRefreshRequest(refreshToken, cfg = CONFIG) {
  return {
    url: `${cfg.supabaseUrl}/auth/v1/token?grant_type=refresh_token`,
    init: {
      method: "POST",
      headers: { apikey: cfg.supabaseKey, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: refreshToken }),
    },
  };
}

export function buildAskRequest(question, token, cfg = CONFIG) {
  return {
    url: `${cfg.aiUrl.replace(/\/+$/, "")}/v1/ask`,
    init: {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ question: String(question).trim() }),
    },
  };
}

/** Supabase token reply -> the session we keep. Never include the password. */
export function parseTokenResponse(json, now = Date.now()) {
  if (!json || typeof json.access_token !== "string" || !json.access_token) return null;
  const secs = Number.isFinite(json.expires_in) ? json.expires_in : 3600;
  return {
    access_token: json.access_token,
    refresh_token: typeof json.refresh_token === "string" ? json.refresh_token : "",
    expires_at: now + secs * 1000,
  };
}

/** True when the token is missing or ends within `skewMs`. */
export function isExpired(session, now = Date.now(), skewMs = 30000) {
  return !session || typeof session.expires_at !== "number" || session.expires_at - skewMs <= now;
}

async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function signInMessage(status) {
  if (status === 400 || status === 401 || status === 422) return "Email or password is not right.";
  if (status === 429) return "Too many tries. Wait a minute and try again.";
  return "Could not sign in. Try again.";
}

/** Returns { ok: true, session } or { ok: false, message }. */
export async function signIn(email, password, fetchImpl = fetch, cfg = CONFIG, now = Date.now()) {
  if (!String(email).trim() || !password) return { ok: false, message: "Enter your email and password." };
  const { url, init } = buildSignInRequest(email, password, cfg);
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch {
    return { ok: false, message: "Could not reach the sign-in service. Check your connection." };
  }
  if (!res.ok) return { ok: false, message: signInMessage(res.status) };
  const session = parseTokenResponse(await readJson(res), now);
  return session ? { ok: true, session } : { ok: false, message: "Could not sign in. Try again." };
}

/** Returns a new session, or null if the refresh was refused. */
export async function refreshSession(session, fetchImpl = fetch, cfg = CONFIG, now = Date.now()) {
  if (!session || !session.refresh_token) return null;
  const { url, init } = buildRefreshRequest(session.refresh_token, cfg);
  try {
    const res = await fetchImpl(url, init);
    if (!res.ok) return null;
    return parseTokenResponse(await readJson(res), now);
  } catch {
    return null;
  }
}

/**
 * Raw Atlas reply -> { kind: "answer" | "refused" | "error", ... } (same fields the web app reads).
 * Text is returned as plain strings; the popup shows it with textContent only.
 */
export function parseAskResponse(json) {
  if (!json || typeof json !== "object") return { kind: "error", message: "Atlas sent a reply that could not be read." };
  if (json.refused) {
    const r = REFUSALS[json.reason] ?? REFUSALS.no_evidence;
    return { kind: "refused", chip: r.chip, line: r.line, requestId: String(json.request_id ?? "") };
  }
  if (typeof json.answer !== "string") return { kind: "error", message: "Atlas sent a reply that could not be read." };
  const sources = (Array.isArray(json.sources) ? json.sources : [])
    .filter((s) => s && Number.isFinite(s.n))
    .map((s) => ({ n: s.n, title: String(s.title ?? ""), excerpt: String(s.excerpt ?? "") }));
  return {
    kind: "answer",
    answer: json.answer,
    sources,
    extractive: json.generator === "extractive",
    requestId: String(json.request_id ?? ""),
  };
}

/** Plain-English message for a failed call. */
export function errorMessage(status) {
  if (status === 401) return "Your session ended. Sign in again.";
  if (status === 403) return "Your account is not allowed to use Atlas.";
  if (status === 429) return "Too many questions. Wait a minute and try again.";
  if (status === 0) return "Could not reach Atlas. The free server may be waking up; try again in a minute.";
  return "Atlas had a problem. Try again.";
}

/**
 * Ask a question. Returns { ok: true, result } | { ok: false, status, message }.
 * status 401 means the caller should sign the user out; -1 means the user stopped it.
 */
export async function ask(question, token, fetchImpl = fetch, cfg = CONFIG, signal) {
  const { url, init } = buildAskRequest(question, token, cfg);
  let res;
  try {
    res = await fetchImpl(url, { ...init, signal });
  } catch (e) {
    if (e && e.name === "AbortError") return { ok: false, status: -1, message: "Stopped." };
    return { ok: false, status: 0, message: errorMessage(0) };
  }
  if (!res.ok) return { ok: false, status: res.status, message: errorMessage(res.status) };
  const result = parseAskResponse(await readJson(res));
  if (result.kind === "error") return { ok: false, status: res.status, message: result.message };
  return { ok: true, result };
}

/** Split answer text on [n] markers into [{text}|{cite:n}] (no HTML). */
export function splitCitations(text, sources) {
  return String(text)
    .split(/(\[\d+\])/g)
    .filter((p) => p !== "")
    .map((p) => {
      const m = /^\[(\d+)\]$/.exec(p);
      return m && sources.some((s) => s.n === Number(m[1])) ? { cite: Number(m[1]) } : { text: p };
    });
}
