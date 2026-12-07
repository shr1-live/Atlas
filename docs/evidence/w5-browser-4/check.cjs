const { chromium } = require("../node_modules/playwright");
const fs = require("fs");
const OUT = "D:/Downloads/atlas/.worktrees/fin-web/docs/evidence/w5-browser-4"; fs.mkdirSync(OUT, { recursive: true });
const BASE = "http://localhost:5231";
const AXE = fs.readFileSync("D:/Temp/claude/pw/node_modules/axe-core/axe.min.js", "utf8");
const only = process.argv[2];
const pages = [
  { name: "request-access", user: null, url: "/request-access" },
  { name: "accept-invite", user: "new.hire@example.com", url: "/accept-invite#token=demo-invite-token" },
  { name: "sign-in", user: null, url: "/" },
  { name: "ask", user: "ana@example.com", url: "/ask" },
  { name: "leave-draft", user: "ana@example.com", url: "/requests" },
  { name: "approvals", user: "priya@example.com", url: "/approvals" },
  { name: "users-access-requests", user: "admin@example.com", url: "/admin/users" },
  { name: "audit-log", user: "admin@example.com", url: "/admin/audit" },
].filter(p => !only || p.name === only);
async function signIn(page, email) {
  await page.goto(BASE + "/"); await page.waitForSelector("input[type=email]");
  await page.fill("input[type=email]", email); await page.fill("input[type=password]", "x"); await page.press("input[type=password]", "Enter");
  await page.waitForSelector("nav", { state: "attached" });
}
(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  const results = []; let bad = 0;
  for (const p of pages) for (const vw of [375, 1280]) for (const scheme of ["light", "dark"]) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vw === 375 ? 800 : 900 }, colorScheme: scheme });
    const page = await ctx.newPage(); const errs = [];
    page.on("pageerror", e => errs.push("pageerror " + e)); page.on("console", m => { if (m.type() === "error") errs.push("console " + m.text()); });
    if (p.user) { await signIn(page, p.user); }
    if (p.user) { await page.evaluate(u => { history.pushState({}, "", u); dispatchEvent(new PopStateEvent("popstate")); }, p.url); } else await page.goto(BASE + p.url);
    await page.waitForSelector("main h1");
    if (p.user) { const path = await page.evaluate(() => location.pathname); if (!p.url.startsWith(path)) throw new Error("wrong route " + path + " for " + p.name); } await page.waitForTimeout(900);
    await page.addScriptTag({ content: AXE });
    const ax = await page.evaluate(async () => { const r = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"] }); return r.violations.map(v => `${v.id}(${v.impact}) x${v.nodes.length} ${v.nodes[0].target.join(" ").slice(0, 70)}`); });
    const sw = await page.evaluate(() => [document.scrollingElement.scrollWidth, innerWidth]);
    const heads = await page.evaluate(() => [...document.querySelectorAll("h1,h2,h3,h4")].map(h => +h.tagName[1]));
    let order = true; for (let i = 1; i < heads.length; i++) if (heads[i] - heads[i - 1] > 1) order = false;
    if (heads[0] !== 1) order = false;
    const unnamed = await page.evaluate(() => [...document.querySelectorAll("input,select,textarea,button")].filter(e => e.type !== "hidden").filter(e => { const n = (e.getAttribute("aria-label") || (e.labels && [...e.labels].map(l => l.textContent).join("")) || e.textContent || e.getAttribute("aria-labelledby") || "").trim(); return !n; }).map(e => e.outerHTML.slice(0, 80)));
    // keyboard: tab through, record focus + visible outline
    const stops = []; let noFocusVisible = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const s = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e); const vis = (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0) || (cs.boxShadow && cs.boxShadow !== "none"); return { t: e.tagName.toLowerCase() + (e.getAttribute("aria-label") ? `[${e.getAttribute("aria-label")}]` : "") + ":" + (e.textContent || e.id || "").trim().slice(0, 25), vis: !!vis, r: (() => { const b = e.getBoundingClientRect(); return b.width > 0; })() }; });
      if (!s) break; if (stops.length && stops[0].t === s.t && stops.length > 2) break;
      stops.push(s); if (!s.vis && s.r) noFocusVisible.push(s.t);
    }
    const flag = ax.some(a => /serious|critical/.test(a)) || sw[0] > sw[1] || errs.length || !order || unnamed.length || noFocusVisible.length;
    if (flag) bad++;
    results.push(`${flag ? "FAIL" : "ok  "} ${p.name} ${vw} ${scheme}: axe ${ax.length}${ax.length ? " " + JSON.stringify(ax) : ""}; scroll ${sw[0]}/${sw[1]}; errors ${errs.length}${errs.length ? " " + errs[0].slice(0, 150) : ""}; headings ${heads.join("")} ${order ? "ordered" : "BAD"}; unnamed ${unnamed.length}${unnamed.length ? JSON.stringify(unnamed) : ""}; tabstops ${stops.length}; nofocus ${JSON.stringify(noFocusVisible)}`);
    if (vw === 375 && scheme === "light" && p.name === "ask") results.push("   tab order: " + stops.map(s => s.t).join(" > "));
    await page.screenshot({ path: `${OUT}/${p.name}-${vw}-${scheme}.png`, fullPage: true });
    await ctx.close();
  }
  fs.writeFileSync(OUT + "/results-pages.txt", results.join("\n") + `\nchecks: ${results.length}, failing: ${bad}\n`);
  console.log(results.join("\n")); console.log("failing", bad);
  await browser.close();
})().catch(e => { console.error("SCRIPT FAIL", e); process.exit(1); });
