/* <atlas-assist>: the Atlas assistant for any web app. One file, no build, no dependencies.
 *
 *   <script type="module" src="https://YOUR-ATLAS/widget/atlas-assist.js"></script>
 *   <atlas-assist api-url="https://YOUR-ATLAS" token-url="/atlas/token" title="Ask Talent Pool"
 *                 suggestions="How do I add a candidate?|What is a talent pool?"></atlas-assist>
 *
 * token-url is an endpoint of YOUR app (same site, signed in user) that answers {"token": "...", "expiresAt": <unix seconds>}.
 * Your server signs the token with the private key Atlas gave you; the widget never sees a key.
 * Answers are written with textContent only. Links are https only. No cookies of Atlas are used.
 */
const WAKING = "Assistant is waking up, try again in a minute.";
const NO_ANSWER = "The documents do not say.";
const TIMEOUT_MS = 30000;
const REFRESH_MARGIN_S = 30;

/** https links only (a source may carry a url). Anything else returns null. */
export function safeUrl(raw) {
  try {
    const u = new URL(String(raw));
    return u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

/** "a|b|c" or a JSON array of strings, at most 6 short ones. */
export function parseSuggestions(raw) {
  if (!raw) return [];
  let list = [];
  const text = String(raw).trim();
  if (text.startsWith("[")) {
    try {
      const v = JSON.parse(text);
      list = Array.isArray(v) ? v : [];
    } catch {
      list = [];
    }
  } else {
    list = text.split("|");
  }
  return list.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim().slice(0, 120)).slice(0, 6);
}

/** Gets a token from the host app and keeps it until shortly before it expires. */
export class TokenSource {
  constructor(tokenUrl, fetchFn, now = () => Date.now() / 1000, provider = null) {
    this.url = tokenUrl;
    this.fetch = fetchFn;
    this.now = now;
    this.cached = null;
    this.provider = provider; // optional async () => {token, expiresAt}; for apps whose sign-in is a header, not a cookie
  }
  clear() {
    this.cached = null;
  }
  async get() {
    if (this.cached && this.cached.expiresAt - this.now() > REFRESH_MARGIN_S) return this.cached.token;
    let body;
    if (this.provider) {
      try {
        body = await this.provider();
      } catch {
        throw new AssistError("auth", 0);
      }
    } else {
      const res = await this.fetch(this.url, { credentials: "include", headers: { Accept: "application/json" } });
      if (!res.ok) throw new AssistError("auth", res.status);
      body = await res.json();
    }
    if (!body || typeof body.token !== "string" || !body.token) throw new AssistError("auth", 0);
    const exp = Number(body.expiresAt);
    this.cached = { token: body.token, expiresAt: Number.isFinite(exp) ? exp : this.now() + 60 };
    return this.cached.token;
  }
}

export class AssistError extends Error {
  constructor(kind, status) {
    super(kind);
    this.kind = kind; // "waking" | "auth" | "limit" | "other"
    this.status = status;
  }
}

/** One question. Retries once with a fresh token on 401. Timeout, network failure and 5xx mean "waking up". */
export async function askAtlas({ apiUrl, tokens, question, fetchFn, timeoutMs = TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await tokens.get();
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimer(() => ctl && ctl.abort(), timeoutMs);
    let res;
    try {
      res = await fetchFn(`${apiUrl}/v1/assist/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ question }),
        signal: ctl ? ctl.signal : undefined,
      });
    } catch {
      throw new AssistError("waking", 0);
    } finally {
      clearTimer(timer);
    }
    if (res.status === 401 && attempt === 0) {
      tokens.clear();
      continue;
    }
    if (res.status >= 500) throw new AssistError("waking", res.status);
    if (res.status === 429) throw new AssistError("limit", 429);
    if (!res.ok) throw new AssistError("other", res.status);
    return res.json();
  }
  throw new AssistError("auth", 401);
}

export function errorText(err) {
  if (err instanceof AssistError) {
    if (err.kind === "waking") return WAKING;
    if (err.kind === "limit") return "Too many questions right now. Try again soon.";
    if (err.kind === "auth") return "Sign in again to use the assistant.";
  }
  return "The assistant could not answer. Try again.";
}

/** Writes a reply into `container`. Text goes in with textContent only; nothing is ever parsed as HTML. */
export function renderReply(container, reply, doc = document) {
  const el = (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const box = el("div", "msg bot");
  if (!reply || reply.refused || !reply.answer) {
    box.appendChild(el("p", "answer", NO_ANSWER));
    container.appendChild(box);
    return box;
  }
  box.appendChild(el("p", "answer", String(reply.answer)));
  const sources = Array.isArray(reply.sources) ? reply.sources.slice(0, 5) : [];
  if (sources.length) {
    box.appendChild(el("p", "src-title", "Sources"));
    const ul = el("ul", "sources");
    for (const s of sources) {
      const li = el("li", "source");
      const label = String(s.title || "Document") + (s.page ? `, page ${s.page}` : "");
      const href = s.url ? safeUrl(s.url) : null;
      if (href) {
        const a = el("a", "src-link", label);
        a.setAttribute("href", href);
        a.setAttribute("target", "_blank");
        a.setAttribute("rel", "noopener noreferrer");
        li.appendChild(a);
      } else {
        li.appendChild(el("span", "src-name", label));
      }
      if (s.excerpt) li.appendChild(el("span", "excerpt", String(s.excerpt).slice(0, 300)));
      ul.appendChild(li);
    }
    box.appendChild(ul);
  }
  container.appendChild(box);
  return box;
}

const CSS = `
:host{all:initial;font:14px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--_fg);
  --_bg:var(--atlas-bg,#fff);--_fg:var(--atlas-fg,#1b1f24);--_muted:var(--atlas-muted,#59636e);
  --_accent:var(--atlas-accent,#1f5fbf);--_on:var(--atlas-on-accent,#fff);--_border:var(--atlas-border,#d0d7de);
  --_soft:var(--atlas-soft,#f3f5f8);--_radius:var(--atlas-radius,14px)}
:host{color-scheme:light}
:host([data-mode="dark"]){color-scheme:dark;--_bg:var(--atlas-bg,#161b22);--_fg:var(--atlas-fg,#e6edf3);--_muted:var(--atlas-muted,#9aa4af);
  --_accent:var(--atlas-accent,#6ea8fe);--_on:var(--atlas-on-accent,#0b1220);--_border:var(--atlas-border,#30363d);--_soft:var(--atlas-soft,#21262d)}
*{box-sizing:border-box}
.fab{position:fixed;right:16px;bottom:16px;z-index:2147483000;width:52px;height:52px;border-radius:50%;border:0;cursor:pointer;
  background:var(--_accent);color:var(--_on);box-shadow:0 4px 14px rgba(0,0,0,.25);font-size:22px;line-height:1;transition:transform .15s}
.fab:hover{transform:scale(1.06)}
button:focus-visible,input:focus-visible,a:focus-visible{outline:3px solid var(--_accent);outline-offset:2px}
.panel{position:fixed;z-index:2147483001;right:16px;bottom:80px;width:min(400px,calc(100vw - 32px));height:min(600px,calc(100vh - 110px));
  display:flex;flex-direction:column;background:var(--_bg);color:var(--_fg);border:1px solid var(--_border);border-radius:var(--_radius);
  box-shadow:0 12px 40px rgba(0,0,0,.28);overflow:hidden;animation:rise .18s ease-out}
.panel[hidden]{display:none}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
header{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--_border)}
h2{flex:1;margin:0;font-size:15px;font-weight:600;overflow-wrap:anywhere}
.close,.mode{border:0;background:transparent;color:var(--_fg);font-size:22px;line-height:1;cursor:pointer;min-width:44px;min-height:44px;border-radius:8px}
.log{flex:1;overflow-y:auto;overflow-x:hidden;padding:12px;display:flex;flex-direction:column;gap:10px}
.msg{max-width:100%;padding:8px 10px;border-radius:12px;overflow-wrap:anywhere;word-break:break-word}
.msg.me{align-self:flex-end;background:var(--_accent);color:var(--_on)}
.msg.bot{align-self:flex-start;background:var(--_soft)}
.msg p{margin:0}
.src-title{margin-top:8px!important;font-size:12px;font-weight:600;color:var(--_muted)}
.sources{margin:4px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.source{display:flex;flex-direction:column;font-size:12px}
.src-name,.src-link{font-weight:600;color:var(--_fg)}
.src-link{color:var(--_accent)}
.excerpt{color:var(--_muted)}
.note{color:var(--_muted);font-size:13px}
.chips{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 8px}
.chip{border:1px solid var(--_border);background:var(--_bg);color:var(--_fg);border-radius:999px;padding:6px 10px;font:inherit;font-size:13px;cursor:pointer;min-height:32px;max-width:100%;overflow-wrap:anywhere;text-align:left}
form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--_border)}
input{flex:1;min-width:0;font:inherit;padding:10px;border:1px solid var(--_border);border-radius:10px;background:var(--_bg);color:var(--_fg)}
.send{border:0;border-radius:10px;padding:0 14px;min-height:44px;background:var(--_accent);color:var(--_on);font:inherit;font-weight:600;cursor:pointer}
.send[disabled]{opacity:.6;cursor:default}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:600px){.panel{inset:0;width:100vw;height:100dvh;right:0;bottom:0;border-radius:0;border:0}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;


const MODE_KEY = "atlas-assist.mode";

/** The mode the host page is in: its data-theme / class / color-scheme, else the operating system. Returns "light" or "dark". */
export function detectHostMode(doc = document, win = window) {
  const word = (v, w) => new RegExp("(^|[^a-z])" + w + "([^a-z]|$)").test(v);
  const verdict = (r) => {
    if (!r) return null;
    const texts = ["data-theme", "data-bs-theme", "data-mode", "data-color-mode"].map((a) => String((r.getAttribute && r.getAttribute(a)) || "").toLowerCase());
    if (r.className && typeof r.className === "string") texts.push(r.className.toLowerCase());
    else if (r.classList) texts.push(["dark", "light", "dark-mode", "light-mode", "theme-dark", "theme-light", "dark-theme", "light-theme"].filter((c) => r.classList.contains(c)).join(" "));
    for (const v of texts) {
      if (/not[-_ ]dark/.test(v)) return "light";
      if (word(v, "dark") || word(v, "night")) return "dark";
      if (word(v, "light")) return "light";
    }
    return null;
  };
  const found = verdict(doc.body) || verdict(doc.documentElement);
  if (found) return found;
  try {
    const cs = String(win.getComputedStyle(doc.documentElement).colorScheme || "");
    if (/\bdark\b/.test(cs) && !/\blight\b/.test(cs)) return "dark";
    if (/\blight\b/.test(cs) && !/\bdark\b/.test(cs)) return "light";
  } catch { /* no computed style */ }
  return win.matchMedia && win.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Which mode to show: the person's own choice first, then the host's theme="light|dark" attribute, else follow the host page. */
export function resolveMode(stored, attr, host) {
  for (const v of [stored, attr]) if (v === "light" || v === "dark") return v;
  return host === "dark" ? "dark" : "light";
}

const Base = typeof HTMLElement !== "undefined" ? HTMLElement : class {};

export class AtlasAssist extends Base {
  static get observedAttributes() { return ["theme"]; }

  attributeChangedCallback() { if (this._ready) this.applyMode(); }

  connectedCallback() {
    if (this._ready) { // moved or re-added to the page: listen to the host again
      this.watchHost();
      this.applyMode();
      return;
    }
    this._ready = true;
    const root = this.attachShadow({ mode: "open" });
    try {
      const sheet = new CSSStyleSheet(); // a constructed sheet is not blocked by a strict style-src (no inline style element)
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
    } catch {
      const st = document.createElement("style");
      st.textContent = CSS;
      root.appendChild(st);
    }
    const h = (tag, attrs = {}, text) => {
      const n = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
      if (text !== undefined) n.textContent = text;
      return n;
    };
    const title = (this.getAttribute("title") || "Ask Atlas").slice(0, 80);
    this.apiUrl = (this.getAttribute("api-url") || "").replace(/\/+$/, "");
    // tokenProvider (property, async function) wins over token-url; a plain token attribute or property is used until it expires.
    const provider = async () => {
      if (typeof this.tokenProvider === "function") return this.tokenProvider();
      const t = this.token || this.getAttribute("token");
      if (t) return { token: String(t), expiresAt: Date.now() / 1000 + 60 };
      throw new Error("no token source");
    };
    const viaProvider = () => typeof this.tokenProvider === "function" || !!(this.token || this.getAttribute("token"));
    this.tokens = new TokenSource(this.getAttribute("token-url") || "/atlas/token", (...a) => fetch(...a), undefined, null);
    const urlGet = this.tokens.get.bind(this.tokens);
    this.tokens.get = async () => {
      this.tokens.provider = viaProvider() ? provider : null;
      return urlGet();
    };
    this.fab = h("button", { class: "fab", type: "button", "aria-label": title, "aria-haspopup": "dialog", "aria-expanded": "false" }, "?");
    this.panel = h("div", { class: "panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "t", hidden: "" });
    const head = h("header");
    head.appendChild(h("h2", { id: "t" }, title));
    this.modeBtn = h("button", { class: "mode", type: "button" });
    this.closeBtn = h("button", { class: "close", type: "button", "aria-label": "Close" }, "×");
    head.append(this.modeBtn, this.closeBtn);
    this.log = h("div", { class: "log", role: "log", "aria-live": "polite" });
    this.log.appendChild(h("p", { class: "note" }, "Ask a question. Answers come from the documents your app shared with Atlas, with their sources."));
    const chips = h("div", { class: "chips" });
    for (const s of parseSuggestions(this.getAttribute("suggestions"))) {
      const b = h("button", { class: "chip", type: "button" }, s);
      b.addEventListener("click", () => this.ask(s));
      chips.appendChild(b);
    }
    this.form = h("form");
    this.input = h("input", { type: "text", maxlength: "500", autocomplete: "off", "aria-label": "Your question", placeholder: "Type a question" });
    this.send = h("button", { class: "send", type: "submit" }, "Ask");
    this.form.append(this.input, this.send);
    this.panel.append(head, this.log, chips, this.form);
    root.append(this.fab, this.panel);

    this.fab.addEventListener("click", () => (this.panel.hidden ? this.open() : this.close()));
    this.closeBtn.addEventListener("click", () => this.close());
    this.modeBtn.addEventListener("click", () => {
      const next = this.mode === "dark" ? "light" : "dark";
      try { localStorage.setItem(MODE_KEY, next); } catch { /* storage blocked: the choice lasts for this page only */ }
      this.chosen = next;
      this.applyMode();
    });
    this.watchHost();
    this.applyMode();
    this.form.addEventListener("submit", (e) => {
      e.preventDefault();
      this.ask(this.input.value);
    });
    this.panel.addEventListener("keydown", (e) => {
      if (e.key === "Tab") this.trap(e, root);
    });
    // A host app can open the panel with a question: this.dispatchEvent(new CustomEvent("atlas-assist:open", {detail: {question}}))
    this.addEventListener("atlas-assist:open", (e) => this.open(e.detail || {}));
    // Escape closes the panel wherever the focus is (also after a click on the answer text)
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !this.panel.hidden) this.close();
    });
  }

  /** Sets light or dark on the widget and updates the switch button. */
  applyMode() {
    let stored = this.chosen;
    if (!stored) { try { stored = localStorage.getItem(MODE_KEY); } catch { stored = null; } }
    const mode = resolveMode(stored, this.getAttribute("theme"), detectHostMode());
    if (mode === this.mode && this.modeBtn.textContent) return;
    this.mode = mode;
    this.setAttribute("data-mode", this.mode);
    const toDark = this.mode !== "dark";
    this.modeBtn.textContent = toDark ? "\u263E\uFE0E" : "\u2600\uFE0E";
    this.modeBtn.setAttribute("aria-label", "Dark mode");
    this.modeBtn.setAttribute("aria-pressed", String(!toDark));
    this.modeBtn.setAttribute("title", toDark ? "Switch to dark mode" : "Switch to light mode");
  }

  /** Follow the host page when it changes theme, and the operating system when it changes. */
  watchHost() {
    this.unwatchHost();
    const again = () => this.applyMode();
    try {
      this._mo = new MutationObserver(again);
      for (const r of [document.documentElement, document.body]) {
        if (r) this._mo.observe(r, { attributes: true, attributeFilter: ["class", "data-theme", "data-bs-theme", "data-mode", "data-color-mode"] });
      }
    } catch { /* no MutationObserver */ }
    try {
      this._mq = window.matchMedia("(prefers-color-scheme: dark)");
      this._mqHandler = again;
      if (this._mq.addEventListener) this._mq.addEventListener("change", again);
      else this._mq.addListener(again);
    } catch { /* no matchMedia */ }
  }

  unwatchHost() {
    if (this._mo) this._mo.disconnect();
    if (this._mq && this._mqHandler) {
      if (this._mq.removeEventListener) this._mq.removeEventListener("change", this._mqHandler);
      else this._mq.removeListener(this._mqHandler);
    }
    this._mo = this._mq = this._mqHandler = null;
  }

  disconnectedCallback() {
    this.unwatchHost();
  }

  trap(e, root) {
    const items = [...this.panel.querySelectorAll("button:not([disabled]),input")];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = root.activeElement;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  /** open() or open({question}): the question is put in the box for the person to read and send. */
  open(opts) {
    this.panel.hidden = false;
    this.fab.setAttribute("aria-expanded", "true");
    const q = opts && typeof opts.question === "string" ? opts.question.slice(0, 500) : "";
    if (q) this.input.value = q;
    this.input.focus();
  }

  close() {
    this.panel.hidden = true;
    this.fab.setAttribute("aria-expanded", "false");
    this.fab.focus(); // focus goes back to the button that opened the panel
  }

  async ask(text) {
    const q = String(text || "").trim();
    if (q.length < 2 || this.busy) return;
    this.busy = true;
    this.send.disabled = true;
    const me = document.createElement("div");
    me.className = "msg me";
    me.textContent = q;
    this.log.appendChild(me);
    this.input.value = "";
    const wait = document.createElement("p");
    wait.className = "note";
    wait.textContent = "Looking in the documents...";
    this.log.appendChild(wait);
    try {
      const reply = await askAtlas({ apiUrl: this.apiUrl, tokens: this.tokens, question: q, fetchFn: (...a) => fetch(...a) });
      wait.remove();
      renderReply(this.log, reply);
    } catch (err) {
      wait.textContent = errorText(err);
    } finally {
      this.busy = false;
      this.send.disabled = false;
      this.log.scrollTop = this.log.scrollHeight;
    }
  }
}

if (typeof customElements !== "undefined" && !customElements.get("atlas-assist")) {
  customElements.define("atlas-assist", AtlasAssist);
}
