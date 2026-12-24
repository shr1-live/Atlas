(() => {
  const { el, show } = Kit;
  const LABELS = { date: "Date", amount: "Amount", product: "Product", customer: "Customer", region: "Region" };
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthName = (k) => `${MONTHS[Number(k.slice(5)) - 1]} ${k.slice(2, 4)}`;
  const state = { rows: EXAMPLE, name: "", columns: Logic.guess(EXAMPLE), region: "", from: "", to: "" };
  const currency = Kit.load("currency", "INR");
  state.currency = ["INR", "USD", "EUR", "GBP"].includes(currency) ? currency : "INR";

  const field = (id, label, input) => el("div", { class: "field" }, el("label", { for: id }, label), input);
  const select = (id, value, options, change) => el("select", { id, onchange: (e) => change(e.target.value) }, options.map(([v, t]) => el("option", { value: v, selected: v === value }, t)));

  function open(rows, name) {
    Object.assign(state, { rows, name, columns: Logic.guess(rows), region: "", from: "", to: "" });
    draw();
  }

  function draw() {
    const names = Object.keys(state.rows[0] || {});
    const all = Logic.clean(state.rows, state.columns);
    const rows = Logic.filter(all.rows, state);
    const months = Logic.months(rows);
    const growth = Logic.growth(months);
    const money = (n) => Kit.money(n, state.currency);
    const products = Logic.by(rows, "product"), customers = Logic.by(rows, "customer"), regions = Logic.by(rows, "region");
    const chart = { format: money };
    const missing = !state.columns.date || !state.columns.amount;

    show("#app",
      el("header", { class: "top" },
        el("div", {}, el("h1", {}, "Sales dashboard"),
          el("p", { class: "muted source" }, state.name ? `Your file: ${state.name}. It stays on this computer.` : "This is made-up example data. Open your own file to see your sales.")),
        el("div", { class: "row" }, Kit.filePicker("Open Excel or CSV", open),
          state.name ? el("button", { type: "button", class: "btn", onclick: () => open(EXAMPLE, "") }, "Show the example") : null)),

      state.name ? el("details", { class: "panel mapping", open: missing }, el("summary", {}, "Which column is what?"),
        el("div", { class: "row" }, Object.keys(LABELS).map((k) => field("col-" + k, LABELS[k],
          select("col-" + k, state.columns[k], [["", "None"], ...names.map((n) => [n, n])], (v) => ((state.columns[k] = v), draw())))))) : null,
      missing ? el("p", { class: "panel", role: "alert" }, "Choose the columns for the date and the amount first.") : null,
      all.skipped ? el("p", { class: "muted", role: "status" }, `${Kit.number(all.skipped)} of ${Kit.number(state.rows.length)} rows have no clear date or amount and are not counted.`) : null,

      el("section", { class: "row filters", "aria-label": "Filters" },
        field("region", "Region", select("region", state.region, [["", "All regions"], ...Logic.by(all.rows, "region").map((r) => [r.label, r.label]).sort()], (v) => ((state.region = v), draw()))),
        field("from", "From", el("input", { id: "from", type: "date", value: state.from, onchange: (e) => ((state.from = e.target.value), draw()) })),
        field("to", "To", el("input", { id: "to", type: "date", value: state.to, onchange: (e) => ((state.to = e.target.value), draw()) })),
        field("currency", "Currency", select("currency", state.currency, ["INR", "USD", "EUR", "GBP"].map((c) => [c, c]), (v) => ((state.currency = v), Kit.save("currency", v), draw()))),
        el("button", { type: "button", class: "btn", onclick: () => (Object.assign(state, { region: "", from: "", to: "" }), draw()) }, "Clear filters")),

      el("section", { class: "cards", "aria-label": "Totals" },
        Kit.card("Total sales", money(Logic.total(rows))),
        Kit.card("Last month", months.length ? money(months[months.length - 1].value) : "–", growth === null ? "" : `${growth >= 0 ? "Up" : "Down"} ${Math.abs(growth).toFixed(0)}% on the month before`, growth === null ? "" : growth >= 0 ? "good" : "bad"),
        Kit.card("Orders", Kit.number(rows.length)),
        Kit.card("Average order", rows.length ? money(Logic.total(rows) / rows.length) : "–"),
        Kit.card("Best product", products[0] ? products[0].label : "–")),

      el("section", { class: "grid", "aria-label": "Charts" },
        el("div", { class: "wide" }, Kit.lineChart("Sales by month", months.map((m) => ({ label: monthName(m.label), value: m.value })))),
        Kit.barChart("Best products", products, chart),
        Kit.barChart("Best customers", customers, chart),
        Kit.donutChart("Sales by region", regions, chart)),

      el("section", { class: "panel" },
        el("div", { class: "top" }, el("h2", {}, "All sales"),
          el("button", { type: "button", class: "btn", disabled: !rows.length, onclick: () => Kit.download("sales.csv", Kit.toCsv(rows)) }, "Save as CSV")),
        Kit.table(rows.map((r) => ({ Date: r.date, Product: r.product, Customer: r.customer, Region: r.region, Amount: r.amount })), { caption: "All sales" })));
  }
  draw();
})();
