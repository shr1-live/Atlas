import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  CONFIG, REFUSALS, ask, buildAskRequest, buildSignInRequest, errorMessage, isExpired, openInAtlasUrl,
  parseAskResponse, parseTokenResponse, prefillFromSelection, refreshSession, safeHttpsUrl, signIn,
  splitCitations, validateQuestion,
} from "../lib.js";

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

test("sign-in request goes to Supabase password grant with the public key only", () => {
  const { url, init } = buildSignInRequest("  a@b.test ", "pw");
  assert.equal(url, `${CONFIG.supabaseUrl}/auth/v1/token?grant_type=password`);
  assert.equal(init.headers.apikey, CONFIG.supabaseKey);
  assert.equal(init.headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(init.body), { email: "a@b.test", password: "pw" });
});

test("ask request: path, bearer header, trimmed body", () => {
  const { url, init } = buildAskRequest("  Hello? ", "tok");
  assert.equal(url, "https://atlas-ai-vjt0.onrender.com/v1/ask");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.Authorization, "Bearer tok");
  assert.deepEqual(JSON.parse(init.body), { question: "Hello?" });
});

test("token response parsing and expiry", () => {
  const s = parseTokenResponse({ access_token: "a", refresh_token: "r", expires_in: 100 }, 1000);
  assert.deepEqual(s, { access_token: "a", refresh_token: "r", expires_at: 101000 });
  assert.equal(parseTokenResponse({}), null);
  assert.equal(parseTokenResponse(null), null);
  assert.equal(isExpired(s, 1000), false);
  assert.equal(isExpired(s, 100000), true); // inside the 30 s skew
  assert.equal(isExpired(null), true);
});

test("signIn: success, wrong password, network failure, empty fields", async () => {
  const ok = await signIn("a@b.test", "pw", async () => json(200, { access_token: "t", refresh_token: "r", expires_in: 60 }), CONFIG, 0);
  assert.equal(ok.ok, true);
  assert.equal(ok.session.access_token, "t");
  assert.equal(JSON.stringify(ok).includes("pw"), false); // password never kept

  const bad = await signIn("a@b.test", "x", async () => json(400, { error: "invalid_grant" }));
  assert.deepEqual(bad, { ok: false, message: "Email or password is not right." });

  const net = await signIn("a@b.test", "x", async () => { throw new TypeError("fail"); });
  assert.equal(net.ok, false);
  assert.match(net.message, /Could not reach/);

  let called = false;
  const empty = await signIn("", "", async () => { called = true; });
  assert.equal(empty.ok, false);
  assert.equal(called, false);
});

test("refreshSession: uses refresh token, returns null on refusal or no token", async () => {
  let seen;
  const s = await refreshSession({ refresh_token: "r1" }, async (u, i) => { seen = { u, i }; return json(200, { access_token: "n", refresh_token: "r2", expires_in: 10 }); }, CONFIG, 0);
  assert.equal(s.access_token, "n");
  assert.match(seen.u, /grant_type=refresh_token/);
  assert.equal(JSON.parse(seen.i.body).refresh_token, "r1");
  assert.equal(await refreshSession({ refresh_token: "r" }, async () => json(400, {})), null);
  assert.equal(await refreshSession({}, async () => json(200, {})), null);
});

test("parseAskResponse: answer with sources", () => {
  const r = parseAskResponse({
    request_id: "q1", answer: "Ten days [1].", refused: false, reason: null, generator: "llm",
    sources: [{ n: 1, document_id: "d", title: "Travel policy", excerpt: "10 days", similarity: 0.9 }, { title: "no n" }],
  });
  assert.equal(r.kind, "answer");
  assert.equal(r.sources.length, 1);
  assert.equal(r.sources[0].title, "Travel policy");
  assert.equal(r.extractive, false);
  assert.equal(parseAskResponse({ answer: "x", generator: "extractive", sources: [] }).extractive, true);
});

test("parseAskResponse: not in your documents, unknown reason, bad shapes", () => {
  const r = parseAskResponse({ refused: true, reason: "no_evidence", request_id: "q2", answer: "", sources: [] });
  assert.equal(r.kind, "refused");
  assert.equal(r.chip, "Not in your documents");
  assert.equal(parseAskResponse({ refused: true, reason: "weird" }).chip, REFUSALS.no_evidence.chip);
  assert.equal(parseAskResponse(null).kind, "error");
  assert.equal(parseAskResponse({ refused: false }).kind, "error");
});

test("ask: ok, refused, http errors, network error, abort", async () => {
  const good = await ask("q?", "t", async () => json(200, { answer: "A", refused: false, sources: [] }));
  assert.equal(good.ok, true);
  assert.equal(good.result.kind, "answer");

  const refused = await ask("q?", "t", async () => json(200, { refused: true, reason: "low_evidence" }));
  assert.equal(refused.result.kind, "refused");

  const e401 = await ask("q?", "t", async () => json(401, {}));
  assert.deepEqual([e401.ok, e401.status], [false, 401]);
  assert.match(e401.message, /Sign in again/);
  assert.match((await ask("q?", "t", async () => json(429, {}))).message, /Too many/);
  assert.match((await ask("q?", "t", async () => json(500, {}))).message, /problem/);

  const net = await ask("q?", "t", async () => { throw new TypeError("x"); });
  assert.equal(net.status, 0);

  const abort = await ask("q?", "t", async () => { const e = new Error("a"); e.name = "AbortError"; throw e; });
  assert.equal(abort.status, -1);

  const unreadable = await ask("q?", "t", async () => ({ ok: true, status: 200, json: async () => { throw new Error("bad"); } }));
  assert.equal(unreadable.ok, false);
});

test("the token is never logged or put in a URL", async () => {
  const logged = [];
  const orig = console.log;
  console.log = (...a) => logged.push(a.join(" "));
  try {
    const { url } = buildAskRequest("q", "SECRET-TOKEN");
    assert.equal(url.includes("SECRET-TOKEN"), false);
    await ask("q", "SECRET-TOKEN", async () => json(200, { answer: "a", sources: [] }));
  } finally {
    console.log = orig;
  }
  assert.equal(logged.join("").includes("SECRET-TOKEN"), false);
  assert.equal(errorMessage(401).includes("SECRET"), false);
});

test("url helpers allow https only", () => {
  assert.equal(safeHttpsUrl("http://x.test"), null);
  assert.equal(safeHttpsUrl("javascript:alert(1)"), null);
  assert.equal(safeHttpsUrl("not a url"), null);
  assert.equal(safeHttpsUrl("https://x.test/a"), "https://x.test/a");
  assert.equal(openInAtlasUrl(), "https://atlas-wheat-eta.vercel.app/ask");
  assert.equal(openInAtlasUrl({ webUrl: "http://evil.test" }), null);
  assert.equal(openInAtlasUrl({ webUrl: "https://a.test///" }), "https://a.test/ask");
});

test("question validation and selection prefill", () => {
  assert.match(validateQuestion("a"), /at least 2/);
  assert.equal(validateQuestion("ok"), null);
  assert.match(validateQuestion("x".repeat(501)), /501/);
  assert.equal(prefillFromSelection("  a \n\n b\t c "), "a b c");
  assert.equal(prefillFromSelection("x".repeat(900)).length, 500);
  assert.equal(prefillFromSelection(undefined), "");
});

test("splitCitations marks only known sources and keeps tags as text", () => {
  const parts = splitCitations("Ten days [1] and <b>x</b> [9].", [{ n: 1 }]);
  assert.deepEqual(parts.filter((p) => p.cite).map((p) => p.cite), [1]);
  assert.equal(parts.map((p) => p.text ?? "").join("").includes("<b>x</b> [9]."), true);
});

test("manifest parses, files exist, permissions stay minimal, CSP strict", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const m = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));
  const files = [
    m.action.default_popup, m.background.service_worker,
    ...Object.values(m.icons), ...Object.values(m.action.default_icon),
  ];
  for (const f of files) assert.ok(existsSync(join(root, f)), `${f} exists`);
  assert.deepEqual(m.permissions.sort(), ["contextMenus", "storage"]);
  assert.equal(m.host_permissions.length, 2);
  assert.ok(m.host_permissions.every((h) => h.startsWith("https://")));
  const csp = m.content_security_policy.extension_pages;
  assert.ok(!csp.includes("unsafe-inline") && !csp.includes("unsafe-eval") && !/script-src[^;]*https:/.test(csp));
  const html = readFileSync(join(root, "popup.html"), "utf8");
  assert.ok(!/<script(?![^>]*src=)/.test(html), "no inline script");
  assert.ok(!/ on\w+=/.test(html), "no inline handlers");
  assert.ok(!readFileSync(join(root, "popup.js"), "utf8").includes("innerHTML"));
});
