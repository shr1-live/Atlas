/* Atlas kit: ready parts for small apps that run in the browser, without any download. Everything stays on this computer.
   Do not change this file; write your own code in logic.js and app.js. */
(function (g) {
  "use strict";
  const enc = (t) => String(t == null ? "" : t);

  /* ---- numbers and dates ---- */
  /** "1,234.50", "₹ 1 200", "(300)", 12 -> a number; NaN when it is no number. */
  function toNumber(v) {
    if (typeof v === "number") return v;
    let t = enc(v).trim();
    if (!t) return NaN;
    const minus = /^\(.*\)$/.test(t) || /^\s*[^\d]*-/.test(t);
    t = t.replace(/[^\d.,]/g, "");
    if (!/\d/.test(t)) return NaN;
    const c = t.lastIndexOf(","), d = t.lastIndexOf(".");
    if (c > d && d >= 0) t = t.replace(/\./g, "").replace(",", "."); // 1.234,50
    else if (c > d && /^\d{1,3},\d{1,2}$/.test(t)) t = t.replace(",", "."); // 12,5
    else t = t.replace(/,/g, "");
    const n = Number(t);
    return minus ? -n : n;
  }
  /** "2026-03-09", "9/3/2026" (day first), "9 Mar 2026", an Excel day number -> "2026-03-09"; "" when unclear. */
  function toDate(v) {
    if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
    const t = enc(v).trim();
    const iso = (y, m, d) => {
      const x = new Date(Date.UTC(y, m - 1, d));
      return x.getUTCFullYear() === y && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : "";
    };
    let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
    if (m) return iso(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(t);
    if (m) return iso(+m[3], +m[2], +m[1]) || iso(+m[3], +m[1], +m[2]);
    m = /^(\d{1,2})[ -]([a-z]{3})[a-z]*[ -,]*(\d{4})$/i.exec(t) || null;
    const mon = "janfebmaraprmayjunjulaugsepoctnovdec";
    if (m && mon.indexOf(m[2].toLowerCase()) % 3 === 0) return iso(+m[3], mon.indexOf(m[2].toLowerCase()) / 3 + 1, +m[1]);
    return /^\d{5}$/.test(t) ? toDate(Number(t)) : "";
  }
  const number = (n, digits = 0) => (Number.isFinite(n) ? n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits }) : "–");
  const money = (n, currency = "INR") => (Number.isFinite(n) ? n.toLocaleString(currency === "INR" ? "en-IN" : undefined, { style: "currency", currency, maximumFractionDigits: 0 }) : "–");

  /* ---- tables ---- */
  /** CSV text -> [{column: value}]. Finds , ; or tab by itself and keeps quoted text whole. */
  function parseCsv(text) {
    text = enc(text).replace(/^\uFEFF/, "");
    const first = text.split(/\r?\n/, 1)[0];
    const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
    const rows = [];
    let row = [], cell = "", q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"' && text[i + 1] === '"') (cell += '"'), i++;
        else if (c === '"') q = false;
        else cell += c;
      } else if (c === '"' && !cell) q = true;
      else if (c === sep) row.push(cell), (cell = "");
      else if (c === "\n") row.push(cell.replace(/\r$/, "")), rows.push(row), (row = []), (cell = "");
      else cell += c;
    }
    if (cell || row.length) row.push(cell.replace(/\r$/, "")), rows.push(row);
    return toRows(rows);
  }
  /** First row = names. Empty rows are left out. */
  function toRows(rows) {
    const full = rows.filter((r) => r.some((c) => enc(c).trim()));
    if (!full.length) return [];
    const seen = {};
    const names = full[0].map((c, i) => {
      const n = enc(c).trim() || "Column " + (i + 1);
      seen[n] = (seen[n] || 0) + 1;
      return seen[n] > 1 ? n + " " + seen[n] : n;
    });
    return full.slice(1).map((r) => Object.fromEntries(names.map((n, i) => [n, typeof r[i] === "string" ? r[i].trim() : r[i] ?? ""])));
  }
  const toCsv = (rows) => {
    if (!rows.length) return "";
    const names = Object.keys(rows[0]);
    const cell = (v) => {
      let t = enc(v);
      if (/^[=+@\t]|^-(?![\d.])/.test(t)) t = "'" + t; // else a spreadsheet would run it as a formula
      return /[",\n;]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
    };
    return [names, ...rows.map((r) => names.map((n) => r[n]))].map((r) => r.map(cell).join(",")).join("\r\n");
  };
  /** The column whose name fits best: findColumn(rows, ["amount", "sales", "total"]) */
  function findColumn(rows, words) {
    const names = rows.length ? Object.keys(rows[0]) : [];
    const low = names.map((n) => n.toLowerCase());
    for (const w of words) if (low.includes(w)) return names[low.indexOf(w)];
    for (const w of words) for (let i = 0; i < low.length; i++) if (low[i].includes(w)) return names[i];
    return "";
  }

  /* ---- files ---- */
  const MAX_FILE = 30e6;
  async function unzip(buffer) {
    const v = new DataView(buffer), u = new Uint8Array(buffer), out = {};
    let e = buffer.byteLength - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error("This is not an Excel file.");
    let at = v.getUint32(e + 16, true), total = 0;
    for (let n = v.getUint16(e + 10, true); n > 0; n--) {
      const how = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), len = v.getUint16(at + 28, true);
      const name = new TextDecoder().decode(u.subarray(at + 46, at + 46 + len));
      const local = v.getUint32(at + 42, true);
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      if (/^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/.test(name)) {
        const raw = u.subarray(start, start + size);
        out[name] = async () => {
          if (how === 0) return new TextDecoder().decode(raw);
          const reader = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
          const parts = [];
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > 300e6) throw new Error("The file is too large.");
            parts.push(value);
          }
          return new Blob(parts).text();
        };
      }
      at += 46 + len + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    }
    return out;
  }
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const tags = (node, name) => Array.from(node.getElementsByTagNameNS("*", name));
  async function readXlsx(buffer) {
    const z = await unzip(buffer);
    if (!z["xl/workbook.xml"]) throw new Error("This is not an Excel file.");
    const id = tags(xml(await z["xl/workbook.xml"]()), "sheet")[0].getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
    const rel = tags(xml(await z["xl/_rels/workbook.xml.rels"]()), "Relationship").find((r) => r.getAttribute("Id") === id);
    const file = "xl/" + rel.getAttribute("Target").replace(/^\/?(xl\/)?/, "");
    const texts = z["xl/sharedStrings.xml"] ? tags(xml(await z["xl/sharedStrings.xml"]()), "si").map((s) => tags(s, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("")) : [];
    let dates = [];
    if (z["xl/styles.xml"]) {
      const st = xml(await z["xl/styles.xml"]());
      const own = Object.fromEntries(tags(st, "numFmt").map((f) => [f.getAttribute("numFmtId"), f.getAttribute("formatCode").replace(/"[^"]*"|\[[^\]]*\]/g, "")]));
      const cx = tags(st, "cellXfs")[0];
      dates = cx ? tags(cx, "xf").map((x) => ((n) => (n >= 14 && n <= 17) || n === 22 || /[dy]/i.test(own[n] || ""))(Number(x.getAttribute("numFmtId")))) : [];
    }
    const rows = [];
    for (const r of tags(xml(await z[file]()), "row")) {
      const row = [];
      for (const c of tags(r, "c")) {
        const ref = /^[A-Z]+/.exec(c.getAttribute("r") || "");
        const col = ref ? [...ref[0]].reduce((n, x) => n * 26 + x.charCodeAt(0) - 64, 0) - 1 : row.length;
        const type = c.getAttribute("t"), val = tags(c, "v")[0];
        const t = val ? val.textContent : "";
        while (row.length < col) row.push("");
        row[col] = type === "s" ? texts[Number(t)] ?? "" : type === "inlineStr" ? tags(c, "t").map((x) => x.textContent).join("") : type === "str" || type === "e" ? t : type === "b" ? t === "1" : t === "" ? "" : dates[Number(c.getAttribute("s"))] ? toDate(Number(t)) || Number(t) : Number(t);
      }
      rows.push(row);
    }
    return toRows(rows);
  }
  /** A file from the person (.csv, .tsv, .txt or .xlsx) -> [{column: value}] */
  async function readTable(file) {
    if (file.size > MAX_FILE) throw new Error("The file is larger than 30 MB.");
    if (/\.xls$/i.test(file.name)) throw new Error("This is an old Excel file. Save it as .xlsx first.");
    const rows = /\.xls[xm]$/i.test(file.name) ? await readXlsx(await file.arrayBuffer()) : parseCsv(await file.text());
    if (!rows.length) throw new Error("There are no rows in this file.");
    return rows;
  }
  function download(name, text, type = "text/csv") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\uFEFF" + text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  /* Kept in this browser. The name keeps two apps in two folders apart. */
  const place = () => "atlas:" + (g.location ? g.location.pathname : "") + ":";
  function save(key, value) {
    try {
      localStorage.setItem(place() + key, JSON.stringify(value));
      return true;
    } catch {
      return false; // full or switched off
    }
  }
  function load(key, other) {
    try {
      const t = localStorage.getItem(place() + key);
      return t == null ? other : JSON.parse(t);
    } catch {
      return other;
    }
  }

  /* ---- screen ---- */
  /** el("button", {class: "btn", onclick: f}, "Save") - text is always shown as text, never as HTML. */
  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else if (k === "class") n.className = v;
      else if (k in n && k !== "list" && k !== "style" && typeof v !== "string") n[k] = v;
      else n.setAttribute(k, v === true ? "" : v);
      if (k === "value") n.value = v;
    }
    n.append(...kids.flat(9).filter((x) => x != null && x !== false));
    return n;
  }
  const show = (where, ...kids) => (typeof where === "string" ? document.querySelector(where) : where).replaceChildren(...kids.flat(9).filter((x) => x != null && x !== false));
  const svg = (tag, props, ...kids) => {
    const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k, v] of Object.entries(props || {})) n.setAttribute(k, v);
    n.append(...kids.flat().filter((x) => x != null));
    return n;
  };
  const short = (n) => (Math.abs(n) >= 1e7 ? number(n / 1e7, 1) + " Cr" : Math.abs(n) >= 1e5 ? number(n / 1e5, 1) + " L" : Math.abs(n) >= 1e3 ? number(n / 1e3, 1) + "k" : number(n, Number.isInteger(n) ? 0 : 1));
  const steps = (max) => {
    const raw = (max || 1) / 4, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const s = [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw);
    return [0, 1, 2, 3, 4].map((i) => i * s);
  };
  const frame = (title, body, data, format) =>
    el("figure", { class: "chart" }, el("figcaption", {}, title), data.length ? body : el("p", { class: "muted" }, "No data to show."),
      data.length ? el("details", {}, el("summary", {}, "Show as table"), table(data.map((d) => ({ Name: d.label, Value: format(d.value) })))) : null);
  /** data: [{label, value}] */
  function lineChart(title, data, { format = short } = {}) {
    const W = g.innerWidth < 700 ? 420 : 1000, H = W < 700 ? 230 : 280, L = 56, B = 28, ys = steps(Math.max(0, ...data.map((d) => d.value)));
    const top = ys[4], x = (i) => L + (data.length < 2 ? (W - L - 12) / 2 : (i * (W - L - 24)) / (data.length - 1)), y = (v) => 12 + (H - B - 12) * (1 - Math.max(0, v) / top);
    const path = data.map((d, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(d.value).toFixed(1)).join("");
    const every = Math.ceil(data.length / 8);
    const s = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": title },
      ys.map((v) => svg("g", {}, svg("line", { x1: L, x2: W - 8, y1: y(v), y2: y(v), class: "gridline" }), svg("text", { x: L - 8, y: y(v) + 4, "text-anchor": "end" }, format(v)))),
      data.length > 1 ? svg("path", { d: `${path}L${x(data.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`, class: "area" }) : null, svg("path", { d: path, class: "line" }),
      data.map((d, i) => svg("circle", { cx: x(i), cy: y(d.value), r: 4, class: "dot" }, svg("title", {}, `${d.label}: ${format(d.value)}`))),
      data.map((d, i) => (i % every ? null : svg("text", { x: x(i), y: H - 8, "text-anchor": "middle" }, enc(d.label).slice(0, 12)))));
    return frame(title, s, data, format);
  }
  function barChart(title, data, { format = short, max = 10 } = {}) {
    data = data.slice(0, max);
    const top = Math.max(1e-9, ...data.map((d) => Math.abs(d.value)));
    const body = el("ol", { class: "bars" }, data.map((d) => {
      const bar = el("span", { class: d.value < 0 ? "bar is-minus" : "bar" });
      bar.style.width = Math.max(0.5, (Math.abs(d.value) / top) * 100) + "%";
      return el("li", {}, el("span", { class: "bar-name", title: enc(d.label) }, enc(d.label)), el("span", { class: "bar-track" }, bar), el("b", {}, format(d.value)));
    }));
    return frame(title, body, data, format);
  }
  function donutChart(title, data, { format = short } = {}) {
    const all = data.filter((d) => d.value > 0).sort((a, b) => b.value - a.value);
    const parts = all.length > 6 ? [...all.slice(0, 5), { label: "Other", value: all.slice(5).reduce((n, d) => n + d.value, 0) }] : all;
    const sum = parts.reduce((n, d) => n + d.value, 0);
    let at = 0;
    const rings = parts.map((d, i) => {
      const p = (d.value / sum) * 100;
      const c = svg("circle", { cx: 21, cy: 21, r: 15.915, pathLength: 100, class: "ring c" + (i + 1), "stroke-dasharray": `${Math.max(0.4, p - 0.6)} 100`, "stroke-dashoffset": -at }, svg("title", {}, `${d.label}: ${format(d.value)}`));
      at += p;
      return c;
    });
    const body = el("div", { class: "donut" }, svg("svg", { viewBox: "0 0 42 42", role: "img", "aria-label": title }, rings),
      el("ul", {}, parts.map((d, i) => el("li", {}, el("i", { class: "c" + (i + 1) }), el("span", {}, enc(d.label)), el("b", {}, Math.round((d.value / sum) * 100) + "%")))));
    return frame(title, body, parts, format);
  }
  /** One big number. tone: "good", "bad" or nothing. */
  const card = (label, value, note = "", tone = "") => el("div", { class: "card" + (tone ? " is-" + tone : "") }, el("span", {}, label), el("strong", {}, value), note ? el("small", {}, note) : null);
  /** rows: [{column: value}]. Click a column to sort. */
  function table(rows, { max = 200, caption = "" } = {}) {
    if (!rows.length) return el("p", { class: "muted" }, "Nothing here yet.");
    const names = Object.keys(rows[0]), box = el("div", { class: "table-wrap", tabindex: "0", role: "region", "aria-label": caption || "Table" });
    let by = "", up = true;
    const draw = () => {
      const list = by ? [...rows].sort((a, b) => {
        const x = toNumber(a[by]), y = toNumber(b[by]);
        const n = Number.isNaN(x) || Number.isNaN(y) || toDate(a[by]) ? enc(a[by]).localeCompare(enc(b[by])) : x - y;
        return up ? n : -n;
      }) : rows;
      const head = names.map((n) => el("th", { "aria-sort": by === n ? (up ? "ascending" : "descending") : null },
        el("button", { type: "button", onclick: () => ((up = by === n ? !up : true), (by = n), draw()) }, n)));
      const body = list.slice(0, max).map((r) => el("tr", {}, names.map((n) => el("td", { class: typeof r[n] === "number" ? "num" : null }, enc(r[n])))));
      show(box, el("table", {}, el("thead", {}, el("tr", {}, head)), el("tbody", {}, body)),
        rows.length > max ? el("p", { class: "muted" }, `First ${max} of ${rows.length} rows.`) : null);
    };
    draw();
    return box;
  }
  /** A button that lets the person choose a CSV or Excel file. */
  function filePicker(label, onRows) {
    const note = el("span", { class: "muted", role: "status" });
    const input = el("input", { type: "file", accept: ".csv,.tsv,.txt,.xlsx", class: "hidden-file", onchange: async () => {
      const f = input.files[0];
      if (!f) return;
      note.textContent = "Reading…";
      try {
        const rows = await readTable(f);
        note.textContent = `${f.name}: ${number(rows.length)} rows`;
        onRows(rows, f.name);
      } catch (e) {
        note.textContent = e.message || "This file could not be read.";
      }
      input.value = "";
    } });
    return el("span", { class: "file" }, el("label", { class: "btn btn-main" }, label, input), note);
  }
  g.Kit = { toNumber, toDate, number, money, short, parseCsv, toCsv, toRows, findColumn, readTable, download, save, load, el, show, card, table, lineChart, barChart, donutChart, filePicker };
})(globalThis);
