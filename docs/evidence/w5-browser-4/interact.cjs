const { chromium } = require("../node_modules/playwright");
const fs = require("fs");
const BASE = "http://localhost:5231"; const OUT = "D:/Downloads/atlas/.worktrees/fin-web/docs/evidence/w5-browser-4";
const log = []; const L = (m) => { log.push(m); console.log(m); };
const act = (page) => page.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName.toLowerCase()}${e.id ? "#" + e.id : ""}:${(e.getAttribute("aria-label") || e.textContent || "").trim().slice(0, 30)}` : "none"; });
const nav = (page, u) => page.evaluate(u => { history.pushState({}, "", u); dispatchEvent(new PopStateEvent("popstate")); }, u);
async function signIn(page, email) { await page.goto(BASE + "/"); await page.waitForSelector("input[type=email]"); await page.fill("input[type=email]", email); await page.fill("input[type=password]", "x"); await page.press("input[type=password]", "Enter"); await page.waitForSelector("nav", { state: "attached" }); }
const alerts = (page) => page.evaluate(() => [...document.querySelectorAll("[role=alert],[aria-live]")].map(e => (e.getAttribute("role") || "live") + ":" + e.textContent.trim().slice(0, 80)).filter(s => !s.endsWith(":")));
const statuses = (page) => page.evaluate(() => [...document.querySelectorAll("[role=status]")].map(e => e.textContent.trim().slice(0, 80)));
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const mk = async () => { const c = await browser.newContext({ viewport: { width: 375, height: 800 } }); const p = await c.newPage(); p.on("console", m => m.type() === "error" && L("CONSOLE ERROR " + m.text())); p.on("pageerror", e => L("PAGEERROR " + e)); return p; };
  let page = await mk();
  // Sign-in
  await page.goto(BASE + "/"); await page.waitForSelector("input[type=email]");
  await page.focus("button[aria-pressed]"); await page.keyboard.press("Space"); L("signin: Space on first toggle, pressed=" + await page.evaluate(() => [...document.querySelectorAll("button[aria-pressed]")].map(b => b.getAttribute("aria-pressed")).join(",")));
  await page.focus("input[type=email]"); await page.keyboard.press("Enter"); await page.waitForTimeout(200); L("signin empty submit alerts: " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  // Request access
  await page.goto(BASE + "/request-access"); await page.waitForSelector("form");
  await page.focus("button[type=submit]"); await page.keyboard.press("Enter"); await page.waitForTimeout(200);
  L("request-access empty submit alerts: " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  await page.fill("#ra-email", "a@example.com"); await page.fill("#ra-name", "Ann Tester"); await page.focus("button[type=submit]"); await page.keyboard.press("Space"); await page.waitForSelector("[role=status]");
  L("request-access success: " + (await page.textContent("[role=status]")).replace(/\s+/g, " ") + " | focus=" + await act(page));
  await page.screenshot({ path: OUT + "/request-access-success-375.png" });
  // Accept invite
  page = await mk(); await signIn(page, "new.hire@example.com"); await nav(page, "/accept-invite#token=demo-invite-token"); await page.waitForSelector("h1");
  await page.waitForTimeout(300);
  L("accept-invite: url after load=" + await page.evaluate(() => location.pathname + location.hash) + " token field=" + await page.evaluate(() => document.querySelector("input[autocomplete=off]").value));
  await page.fill("input[autocomplete=off]", ""); await page.focus("form button[type=submit]"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  L("accept-invite empty token alerts: " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  await page.fill("input[autocomplete=off]", "demo-invite-token"); await page.focus("form button[type=submit]"); await page.keyboard.press("Enter"); await page.waitForTimeout(800);
  L("accept-invite success -> " + await page.evaluate(() => location.pathname) + " focus=" + await act(page));
  // Ask
  page = await mk(); await signIn(page, "ana@example.com"); await nav(page, "/ask"); await page.waitForSelector("textarea");
  await page.focus("textarea"); await page.keyboard.press("Enter"); await page.waitForTimeout(200); L("ask empty: alerts " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  await page.keyboard.type("How many days of annual leave do I get?"); await page.keyboard.press("Enter"); await page.waitForTimeout(2500);
  L("ask answer: alerts/live " + JSON.stringify(await alerts(page)) + " status=" + JSON.stringify(await statuses(page)) + " focus=" + await act(page));
  const srcBtn = page.locator("ol[aria-label=Sources] button").first();
  if (await srcBtn.count()) { await srcBtn.focus(); await page.keyboard.press("Enter"); L("ask source Enter expanded=" + await srcBtn.getAttribute("aria-expanded")); await page.keyboard.press("Space"); L("ask source Space expanded=" + await srcBtn.getAttribute("aria-expanded") + " focus=" + await act(page)); } else L("ask: no source buttons (refusal or none)");
  await page.screenshot({ path: OUT + "/ask-answer-375.png", fullPage: true });
  // Leave draft
  await nav(page, "/requests"); await page.waitForSelector("form[aria-label='Draft with AI']");
  await page.fill("form[aria-label='Draft with AI'] input", "Book 3 days of leave from 12 January"); await page.keyboard.press("Enter"); await page.waitForTimeout(2500);
  L("draft: live " + JSON.stringify(await alerts(page)) + " status=" + JSON.stringify(await statuses(page)) + " focus=" + await act(page));
  const fill = page.getByRole("button", { name: /fill|use this/i }); if (await fill.count()) { await fill.first().focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(300); L("draft: after use proposal focus=" + await act(page)); }
  await page.screenshot({ path: OUT + "/leave-draft-375.png", fullPage: true });
  await page.focus("form[aria-label='New leave request'] button[type=submit]"); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  L("new request submit: alerts " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  // Approvals
  page = await mk(); await signIn(page, "priya@example.com"); await nav(page, "/approvals"); await page.waitForSelector("h1"); await page.waitForTimeout(600);
  const rej = page.getByRole("button", { name: "Reject", exact: true }).first(); await rej.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(200);
  L("approvals after Reject: focus=" + await act(page));
  await page.getByRole("button", { name: "Confirm reject" }).focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  L("approvals empty reason: alerts " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  await page.getByRole("button", { name: "Back" }).focus(); await page.keyboard.press("Space"); await page.waitForTimeout(200);
  L("approvals after Back: focus=" + await act(page));
  // Users / access requests, native confirm
  page = await mk(); await signIn(page, "admin@example.com"); await nav(page, "/admin/users"); await page.waitForSelector("h1"); await page.waitForTimeout(800);
  let dlg = null; page.on("dialog", async d => { dlg = d.type() + ":" + d.message(); await d.dismiss(); });
  const rb = page.getByRole("button", { name: /Reject request from/ }).first(); await rb.focus(); await page.keyboard.press("Enter"); await page.waitForTimeout(300);
  L("users reject confirm dialog: " + dlg + " | dismissed, focus back on=" + await act(page));
  const ab = page.getByRole("button", { name: /Approve request from/ }).first(); await ab.focus(); await page.keyboard.press("Space"); await page.waitForTimeout(600);
  L("users approve: token shown=" + (await page.locator("[data-testid=invite-token]").count()) + " alerts/live " + JSON.stringify(await alerts(page)) + " focus=" + await act(page));
  await page.screenshot({ path: OUT + "/users-approve-375.png", fullPage: true });
  fs.writeFileSync(OUT + "/results-interaction.txt", log.join("\n") + "\n");
  await browser.close();
})().catch(e => { console.error("SCRIPT FAIL", e); process.exit(1); });
