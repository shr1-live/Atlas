// Made-up example sales: 12 months, the same every time.
globalThis.EXAMPLE = (() => {
  const products = [["Desk lamp", 1200], ["Office chair", 6500], ["Standing desk", 18500], ["Monitor arm", 3400], ["Notebook set", 450]];
  const customers = ["Asha Traders", "Blue Hill Office", "City Library", "Dev Studio", "Eastside School", "Fern Hotels", "Green Clinic"];
  const regions = ["North", "South", "East", "West"];
  let seed = 7;
  const next = (n) => ((seed = (seed * 16807) % 2147483647), seed % n);
  const rows = [];
  for (let i = 0; i < 240; i++) {
    const month = (i % 12) + 1;
    const [product, price] = products[next(products.length)];
    const quantity = 1 + next(6) + (month > 9 ? 2 : 0);
    rows.push({ Date: `2026-${String(month).padStart(2, "0")}-${String(1 + next(28)).padStart(2, "0")}`, Product: product, Customer: customers[next(customers.length)], Region: regions[next(regions.length)], Quantity: quantity, Amount: quantity * price });
  }
  return rows.sort((a, b) => a.Date.localeCompare(b.Date));
})();
