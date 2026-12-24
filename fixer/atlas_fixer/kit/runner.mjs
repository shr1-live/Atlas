// Runs the tests of a new app: node runner.mjs <folder>. The app's code gets no file, network, process or import access:
// it runs in an empty context, and Node itself is started with its permission model on (see build.py).
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

const dir = process.argv[2];
const out = { passed: 0, failed: [] };
const read = (f) => readFileSync(join(dir, f), "utf8");
const fail = (name, e) => out.failed.push(`${name}: ${String((e && e.message) || e).slice(0, 300)}`);
for (const f of readdirSync(dir).filter((x) => x.endsWith(".js"))) {
  try {
    new vm.Script(read(f), { filename: f });
  } catch (e) {
    fail((String(e.stack).match(/^\S+\.js:\d+/) || [f])[0], e);
  }
}
if (!out.failed.length) {
  const ctx = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
  const run = (code, filename) => vm.runInContext(code, ctx, { filename, timeout: 10_000 });
  try {
    run(`globalThis.__tests = []; globalThis.test = (name, f) => { __tests.push([String(name), f]); };
      globalThis.ok = (v, why) => { if (!v) throw new Error(why || "expected something true"); };
      globalThis.equal = (a, b, why) => { const x = JSON.stringify(a), y = JSON.stringify(b); if (x !== y) throw new Error((why ? why + ": " : "") + "expected " + y + " but got " + x); };`, "start");
    for (const f of ["kit.js", "data.js", "logic.js", "tests/tests.js"]) if (existsSync(join(dir, f))) run(read(f), f);
    const names = JSON.parse(run("JSON.stringify(__tests.map((t) => t[0]))", "names"));
    names.forEach((n, i) => {
      const r = run(`(() => { try { __tests[${i}][1](); return ""; } catch (e) { return "x" + String((e && e.message) || e); } })()`, "test");
      if (typeof r === "string" && r === "") out.passed += 1;
      else fail(n, String(r).slice(1));
    });
    if (!names.length) fail("tests/tests.js", "there are no tests in it");
  } catch (e) {
    fail("tests", e);
  }
}
process.stdout.write(JSON.stringify(out));
