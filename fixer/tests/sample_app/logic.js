globalThis.Logic = {
  WANTED: { date: ["date", "day", "month"], amount: ["amount", "sales", "revenue", "total", "value", "price"], product: ["product", "item", "article"], customer: ["customer", "client", "buyer", "company"], region: ["region", "state", "city", "area", "country"] },

  guess(rows) {
    return Object.fromEntries(Object.entries(Logic.WANTED).map(([k, words]) => [k, Kit.findColumn(rows, words)]));
  },
  /** Clean rows and how many could not be read (no date or no amount). */
  clean(rows, columns) {
    const good = [];
    for (const r of rows) {
      const date = Kit.toDate(r[columns.date]);
      const amount = Kit.toNumber(r[columns.amount]);
      if (!date || Number.isNaN(amount)) continue;
      const text = (c) => (c && String(r[c] ?? "").trim()) || "Not given";
      good.push({ date, amount, product: text(columns.product), customer: text(columns.customer), region: text(columns.region) });
    }
    return { rows: good, skipped: rows.length - good.length };
  },
  filter(rows, { region = "", from = "", to = "" } = {}) {
    return rows.filter((r) => (!region || r.region === region) && (!from || r.date >= from) && (!to || r.date <= to));
  },
  total: (rows) => rows.reduce((n, r) => n + r.amount, 0),
  by(rows, key) {
    const sums = new Map();
    for (const r of rows) sums.set(r[key], (sums.get(r[key]) || 0) + r.amount);
    return [...sums].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  },
  /** Every month between the first and the last one, also those without sales. */
  months(rows) {
    if (!rows.length) return [];
    const sums = new Map();
    for (const r of rows) sums.set(r.date.slice(0, 7), (sums.get(r.date.slice(0, 7)) || 0) + r.amount);
    const all = [...sums.keys()].sort();
    const out = [];
    let [y, m] = all[0].split("-").map(Number);
    for (;;) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      out.push({ label: key, value: sums.get(key) || 0 });
      if (key >= all[all.length - 1] || out.length >= 240) return out;
      m === 12 ? ((y += 1), (m = 1)) : (m += 1);
    }
  },
  /** Change of the last month against the one before, in percent. null when it cannot be worked out. */
  growth(months) {
    if (months.length < 2) return null;
    const [a, b] = months.slice(-2);
    return a.value > 0 ? ((b.value - a.value) / a.value) * 100 : null;
  },
};
