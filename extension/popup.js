import {
  PENDING_KEY, TOKEN_KEY, ask, isExpired, openInAtlasUrl, prefillFromSelection,
  refreshSession, signIn, splitCitations, validateQuestion,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
const store = chrome.storage.session; // cleared when the browser closes; never storage.local
let ctrl = null;

/** Build an element. Text goes in with textContent only, so no HTML is ever parsed. */
function el(tag, attrs = {}, text) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text !== undefined) n.textContent = text;
  return n;
}

function show(signedIn) {
  $("signin").hidden = signedIn;
  $("askform").hidden = !signedIn;
  $("signout").hidden = !signedIn;
  if (!signedIn) $("result").replaceChildren();
}

async function getSession() {
  const got = await store.get(TOKEN_KEY);
  let s = got[TOKEN_KEY] ?? null;
  if (s && isExpired(s)) {
    s = await refreshSession(s);
    if (s) await store.set({ [TOKEN_KEY]: s });
    else await store.remove(TOKEN_KEY);
  }
  return s;
}

function setResult(...nodes) {
  $("result").replaceChildren(...nodes);
}

function renderAnswer(question, r) {
  const card = el("div", { class: "card" });
  if (r.extractive) {
    const chipP = el("p");
    chipP.append(el("span", { class: "chip" }, "Quoted answer"));
    card.append(chipP);
  }
  const p = el("p");
  const passage = el("div");
  const open = (n) => {
    const s = r.sources.find((x) => x.n === n);
    if (!s) return;
    const bq = el("blockquote", { class: "passage", "aria-label": `Passage from ${s.title}` });
    bq.append(el("p", { class: "small muted" }, `Passage from ${s.title}`), el("p", {}, s.excerpt));
    passage.replaceChildren(bq);
  };
  for (const part of splitCitations(r.answer, r.sources)) {
    if (part.cite === undefined) { p.append(part.text); continue; }
    const s = r.sources.find((x) => x.n === part.cite);
    const b = el("button", { type: "button", class: "cite", "aria-label": `Source ${s.n}: ${s.title}` }, String(s.n));
    b.addEventListener("click", () => open(s.n));
    p.append(b);
  }
  card.append(p);
  if (r.extractive) card.append(el("p", { class: "muted small" }, "The AI model was busy, so this is the matching passage word for word."));
  if (r.sources.length) {
    const ol = el("ol", { class: "sources", "aria-label": "Sources" });
    for (const s of r.sources) {
      const li = el("li");
      const b = el("button", { type: "button", class: "link-btn" }, `[${s.n}] ${s.title}`);
      b.addEventListener("click", () => open(s.n));
      li.append(b);
      ol.append(li);
    }
    card.append(ol, passage);
  }
  const href = openInAtlasUrl();
  if (href) {
    const linkP = el("p", { class: "small" });
    linkP.append(el("a", { href, target: "_blank", rel: "noopener noreferrer" }, "Open in Atlas"));
    card.append(linkP);
  }
  setResult(el("p", { class: "question" }, question), card);
}

function renderRefusal(question, r) {
  const card = el("div", { class: "card", role: "status" });
  const chipP = el("p");
  chipP.append(el("span", { class: "chip chip-warning" }, r.chip));
  card.append(
    chipP,
    el("p", {}, "I could not find this in the documents you can read, so I will not guess."),
    el("p", { class: "muted" }, r.line),
    el("p", { class: "muted small" }, "Try asking it another way, or ask your manager or HR directly."),
  );
  setResult(el("p", { class: "question" }, question), card);
}

function setBusy(busy) {
  $("ask-btn").hidden = busy;
  $("stop-btn").hidden = !busy;
  $("q").readOnly = busy;
}

async function submit(e) {
  e.preventDefault();
  const question = $("q").value.trim();
  const bad = validateQuestion(question);
  $("q-err").textContent = bad ?? "";
  if (bad) return;
  const session = await getSession();
  if (!session) { show(false); $("signin-err").textContent = "Your session ended. Sign in again."; return; }

  ctrl?.abort();
  const mine = (ctrl = new AbortController());
  setBusy(true);
  const status = el("div", { class: "card", role: "status" });
  status.append(
    el("p", {}, "Searching your documents. The free server can take up to a minute to wake."),
    el("div", { class: "skeleton", "aria-hidden": "true" }),
  );
  setResult(el("p", { class: "question" }, question), status);

  const out = await ask(question, session.access_token, fetch, undefined, mine.signal);
  if (ctrl !== mine) return;
  setBusy(false);
  if (!out.ok) {
    if (out.status === -1) return setResult(el("p", { role: "status" }, "Stopped. Nothing was checked, so no answer is shown."));
    if (out.status === 401) { await store.remove(TOKEN_KEY); show(false); $("signin-err").textContent = out.message; return; }
    return setResult(el("p", { class: "error", role: "alert" }, out.message));
  }
  if (out.result.kind === "refused") renderRefusal(question, out.result);
  else renderAnswer(question, out.result);
}

async function consumePending() {
  const got = await store.get(PENDING_KEY);
  const text = got[PENDING_KEY];
  if (!text) return;
  await store.remove(PENDING_KEY);
  $("q").value = prefillFromSelection(text);
  chrome.action.setBadgeText({ text: "" });
}

async function init() {
  $("signin").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("signin-err").textContent = "";
    $("signin-btn").disabled = true;
    const out = await signIn($("email").value, $("password").value);
    $("signin-btn").disabled = false;
    $("password").value = ""; // do not keep the password in the page
    if (!out.ok) { $("signin-err").textContent = out.message; return; }
    await store.set({ [TOKEN_KEY]: out.session });
    show(true);
    $("q").focus();
  });
  $("askform").addEventListener("submit", submit);
  $("q").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("askform").requestSubmit(); }
  });
  $("stop-btn").addEventListener("click", () => ctrl?.abort());
  $("signout").addEventListener("click", async () => {
    ctrl?.abort();
    await store.remove([TOKEN_KEY, PENDING_KEY]);
    $("q").value = "";
    show(false);
    $("email").focus();
  });

  const session = await getSession();
  show(Boolean(session));
  await consumePending();
  (session ? $("q") : $("email")).focus();
}

init();
