import test from "node:test";
import assert from "node:assert/strict";
import { safeUrl, parseSuggestions, TokenSource, askAtlas, errorText, renderReply, AssistError, detectHostMode, resolveMode } from "../atlas-assist.js";

// A tiny DOM stub: elements keep their children and text; setting innerHTML is a test failure.
class El {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this._text = ""; this.className = ""; }
  set textContent(v) { this._text = String(v); this.children = []; }
  get textContent() { return this._text + this.children.map((c) => c.textContent).join(""); }
  set innerHTML(_v) { throw new Error("innerHTML must never be used"); }
  setAttribute(k, v) { this.attrs[k] = v; }
  appendChild(c) { this.children.push(c); return c; }
}
const doc = { createElement: (t) => new El(t) };
const all = (n) => [n, ...n.children.flatMap(all)];

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

test("safeUrl accepts https only", () => {
  assert.equal(safeUrl("https://example.com/a"), "https://example.com/a");
  for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com", "", null, "ftp://x.y"]) {
    assert.equal(safeUrl(bad), null, String(bad));
  }
});

test("parseSuggestions: pipe list, JSON list, limits", () => {
  assert.deepEqual(parseSuggestions("a| b |"), ["a", "b"]);
  assert.deepEqual(parseSuggestions('["x","y",3]'), ["x", "y"]);
  assert.deepEqual(parseSuggestions("[broken"), []);
  assert.equal(parseSuggestions(Array.from({ length: 20 }, (_, i) => "s" + i).join("|")).length, 6);
});

test("TokenSource caches until shortly before expiry", async () => {
  let calls = 0, t = 1000;
  const src = new TokenSource("/atlas/token", async () => { calls++; return json(200, { token: "tok" + calls, expiresAt: 1300 }); }, () => t);
  assert.equal(await src.get(), "tok1");
  assert.equal(await src.get(), "tok1");
  t = 1290; // inside the 30 s margin
  assert.equal(await src.get(), "tok2");
  assert.equal(calls, 2);
});

test("TokenSource: host endpoint failing is an auth error", async () => {
  const src = new TokenSource("/atlas/token", async () => json(401, {}));
  await assert.rejects(src.get(), (e) => e instanceof AssistError && e.kind === "auth");
});

const tokens = () => ({ get: async () => "T", clear() { this.cleared = true; } });

test("askAtlas posts the question with the bearer token", async () => {
  let seen;
  const reply = await askAtlas({ apiUrl: "https://atlas.test", tokens: tokens(), question: "q?", fetchFn: async (url, init) => { seen = { url, init }; return json(200, { answer: "a" }); } });
  assert.equal(reply.answer, "a");
  assert.equal(seen.url, "https://atlas.test/v1/assist/ask");
  assert.equal(seen.init.headers.Authorization, "Bearer T");
  assert.deepEqual(JSON.parse(seen.init.body), { question: "q?" });
});

test("askAtlas retries once with a new token on 401", async () => {
  const tk = tokens(); let n = 0;
  const reply = await askAtlas({ apiUrl: "x", tokens: tk, question: "q?", fetchFn: async () => (++n === 1 ? json(401, {}) : json(200, { answer: "ok" })) });
  assert.equal(reply.answer, "ok");
  assert.equal(tk.cleared, true);
  assert.equal(n, 2);
});

test("5xx and network failure say the assistant is waking up", async () => {
  await assert.rejects(askAtlas({ apiUrl: "x", tokens: tokens(), question: "q?", fetchFn: async () => json(503, {}) }), (e) => errorText(e) === "Assistant is waking up, try again in a minute.");
  await assert.rejects(askAtlas({ apiUrl: "x", tokens: tokens(), question: "q?", fetchFn: async () => { throw new TypeError("network"); } }), (e) => e.kind === "waking");
});

test("429 is a limit message, other 4xx a generic one", async () => {
  await assert.rejects(askAtlas({ apiUrl: "x", tokens: tokens(), question: "q?", fetchFn: async () => json(429, {}) }), (e) => e.kind === "limit");
  assert.match(errorText(new AssistError("other", 422)), /could not answer/);
});

test("a refused reply shows 'the documents do not say'", () => {
  const box = new El("div");
  renderReply(box, { refused: true, answer: null, sources: [] }, doc);
  assert.equal(box.textContent, "The documents do not say.");
});

test("answer text is never parsed as HTML; only https links become links", () => {
  const box = new El("div");
  renderReply(box, {
    refused: false,
    answer: '<img src=x onerror="alert(1)"> hello',
    sources: [
      { title: "<b>Policy</b>", page: 3, excerpt: "e", url: "https://docs.example.com/p" },
      { title: "Bad link", url: "javascript:alert(1)" },
    ],
  }, doc);
  const text = box.textContent;
  assert.ok(text.includes('<img src=x onerror="alert(1)"> hello'));
  assert.ok(text.includes("<b>Policy</b>, page 3"));
  const links = all(box).filter((n) => n.tag === "a");
  assert.equal(links.length, 1);
  assert.equal(links[0].attrs.href, "https://docs.example.com/p");
  assert.equal(links[0].attrs.rel, "noopener noreferrer");
});

test("TokenSource with a provider uses it, not fetch, and refreshes near expiry", async () => {
  let calls = 0, t = 1000;
  const fetchFn = async () => { throw new Error("fetch must not be used"); };
  const src = new TokenSource("/x", fetchFn, () => t, async () => ({ token: "tok" + ++calls, expiresAt: t + 300 }));
  assert.equal(await src.get(), "tok1");
  assert.equal(await src.get(), "tok1");   // cached
  t += 280;                                 // inside the 30 s refresh margin
  assert.equal(await src.get(), "tok2");
});

test("TokenSource: a failing provider is an auth error, not a crash", async () => {
  const src = new TokenSource("/x", async () => null, () => 0, async () => { throw new Error("no session"); });
  await assert.rejects(() => src.get(), (e) => e instanceof AssistError && e.kind === "auth");
});

const node = (attrs = {}, classes = []) => ({ getAttribute: (k) => attrs[k] ?? null, className: classes.join(" "), classList: { contains: (c) => classes.includes(c) } });
const host = ({ attrs = {}, classes = [], body = null, dark = false, scheme = "" } = {}) => {
  const root = node(attrs, classes);
  return {
    d: { documentElement: root, body },
    w: { getComputedStyle: () => ({ colorScheme: scheme }), matchMedia: () => ({ matches: dark }) },
  };
};

test("resolveMode: the person's choice beats the theme attribute, which beats the host", () => {
  assert.equal(resolveMode("dark", "light", "light"), "dark");
  assert.equal(resolveMode(null, "dark", "light"), "dark");
  assert.equal(resolveMode(null, "auto", "dark"), "dark");
  assert.equal(resolveMode(null, null, "light"), "light");
  assert.equal(resolveMode("junk", "junk", "junk"), "light");
});

test("detectHostMode: reads the host's data-theme, class, color-scheme, then the OS", () => {
  let h = host({ attrs: { "data-theme": "midnight-dark" } });
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ attrs: { "data-bs-theme": "light" }, dark: true });
  assert.equal(detectHostMode(h.d, h.w), "light"); // the page says light even if the OS is dark
  h = host({ classes: ["dark"] });
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ scheme: "dark" });
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ scheme: "light dark", dark: true }); // page supports both: the OS decides
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ attrs: { "data-theme": "ff55" } }); // a brand theme name says nothing: the OS decides
  assert.equal(detectHostMode(h.d, h.w), "light");
  h = host({ dark: true });
  assert.equal(detectHostMode(h.d, h.w), "dark");
});

test("detectHostMode: common class names, body wins over html, 'not-dark' is light", () => {
  let h = host({ body: node({}, ["dark-mode"]) });
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ classes: ["theme-dark"] });
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ classes: ["dark"], body: node({ "data-theme": "light" }) });
  assert.equal(detectHostMode(h.d, h.w), "light");
  h = host({ attrs: { "data-theme": "not-dark" }, dark: true });
  assert.equal(detectHostMode(h.d, h.w), "light");
  h = host({ attrs: { "data-color-mode": "dark" } });
  assert.equal(detectHostMode(h.d, h.w), "dark");
  h = host({ classes: ["light"], dark: true });
  assert.equal(detectHostMode(h.d, h.w), "light");
});
