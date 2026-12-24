const rows = [
  { Date: "2026-01-05", Amount: "1,000", Product: "Lamp", Customer: "A", Region: "North" },
  { Date: "09/03/2026", Amount: 500, Product: "Chair", Customer: "B", Region: "South" },
  { Date: "no date", Amount: 7, Product: "Chair", Customer: "B", Region: "South" },
];
const clean = () => Logic.clean(rows, Logic.guess(rows));
test("finds the columns", () => equal(Logic.guess([{ "Order date": 1, "Sales amount": 2 }]), { date: "Order date", amount: "Sales amount", product: "", customer: "", region: "" }));
test("leaves out rows without a date and counts them", () => { equal(clean().skipped, 1); equal(clean().rows.map((r) => r.date), ["2026-01-05", "2026-03-09"]); });
test("adds up", () => equal(Logic.total(clean().rows), 1500));
test("a month without sales is a zero, not a gap", () => equal(Logic.months(clean().rows), [{ label: "2026-01", value: 1000 }, { label: "2026-02", value: 0 }, { label: "2026-03", value: 500 }]));
test("growth is not invented when the month before was zero", () => { equal(Logic.growth(Logic.months(clean().rows)), null); equal(Logic.growth([{ value: 100 }, { value: 150 }]), 50); });
test("filters by region and day", () => { equal(Logic.filter(clean().rows, { region: "South" }).length, 1); equal(Logic.filter(clean().rows, { from: "2026-02-01" }).length, 1); });
test("the example is complete", () => equal(Logic.clean(EXAMPLE, Logic.guess(EXAMPLE)).skipped, 0));
