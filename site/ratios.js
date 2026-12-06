// Benchmark ratios. Mirrors pipeline/ratios.py exactly; keep the two in step.
// Used by the web tool (private-company inputs) and the ticker worker.

export const METRICS = {
  revenue:          { label: "Revenue (USD)",             group: "Income",        higherIsBetter: true,  unit: "usd",
    why: "Scale. Bigger revenue brings buying power and spreads fixed costs, so read the other ratios with size in mind." },
  gross_margin:     { label: "Gross Margin",              group: "Income",        higherIsBetter: true,  unit: "pct",
    why: "How much of each sales dollar is left after the direct cost of making or buying what you sell. It reflects pricing power, sourcing and production efficiency." },
  sga_pct_cogs:     { label: "SG&A % of Cost of Revenue", group: "Income",        higherIsBetter: false, unit: "pct",
    why: "Overhead compared with the cost of what you sell. A high figure means selling and administrative costs are heavy for the volume you move." },
  operating_margin: { label: "Operating Income Margin",   group: "Income",        higherIsBetter: true,  unit: "pct",
    why: "Profit from running the business before interest and taxes. It shows how well pricing, production and overhead work together." },
  ebitda_margin:    { label: "EBITDA Margin",             group: "Income",        higherIsBetter: true,  unit: "pct",
    why: "Operating cash earnings before depreciation and amortization. It lets you compare companies that own very different amounts of equipment and plant." },
  net_margin:       { label: "Net Profit Margin",         group: "Income",        higherIsBetter: true,  unit: "pct",
    why: "What is left for owners from each sales dollar after every cost, interest and tax. The bottom line of all your decisions." },
  roic:             { label: "Return on Invested Capital",group: "Balance Sheet", higherIsBetter: true,  unit: "pct",
    why: "Profit earned on all the money invested by owners and lenders. When it beats the cost of capital, growth creates value." },
  roa:              { label: "Return on Assets",          group: "Balance Sheet", higherIsBetter: true,  unit: "pct",
    why: "Profit earned on everything the company owns, including inventory and equipment. Excess inventory and idle assets pull it down." },
  roe:              { label: "Return on Equity",          group: "Balance Sheet", higherIsBetter: true,  unit: "pct",
    why: "Profit earned on owners' money. Strong ROE from operations is good; ROE driven mainly by debt carries more risk." },
  current_ratio:    { label: "Current Ratio",             group: "Balance Sheet", higherIsBetter: true,  unit: "x",
    why: "Current assets compared with bills due within a year. Below 1 can signal a cash squeeze; far above 1 can mean cash tied up in inventory." },
  quick_ratio:      { label: "Quick Ratio",               group: "Balance Sheet", higherIsBetter: true,  unit: "x",
    why: "Like the current ratio but without inventory. It shows whether you could pay near-term bills without selling stock." },
  debt_to_equity:   { label: "Debt to Equity",            group: "Balance Sheet", higherIsBetter: false, unit: "x",
    why: "Total liabilities compared with owners' equity. Higher leverage magnifies returns but adds risk when demand or rates turn." },
  dso:              { label: "Days Sales Outstanding",    group: "Supply Chain",  higherIsBetter: false, unit: "days",
    why: "How many days it takes to collect from customers. Faster collection frees cash for operations and growth." },
  dio:              { label: "Days Inventory on Hand",    group: "Supply Chain",  higherIsBetter: false, unit: "days",
    why: "How many days of inventory you hold. Extra days tie up cash and add storage, handling and obsolescence costs." },
  dpo:              { label: "Days Payables Outstanding", group: "Supply Chain",  higherIsBetter: true,  unit: "days",
    why: "How many days you take to pay suppliers. Longer terms fund operations with suppliers' money, if relationships stay healthy." },
  c2c:              { label: "Cash-to-Cash Cycle",        group: "Supply Chain",  higherIsBetter: false, unit: "days",
    why: "Days from paying suppliers to collecting from customers (DSO + DIO - DPO). A shorter cycle means less cash tied up in operations." },
  inventory_turns:  { label: "Inventory Turnover",        group: "Supply Chain",  higherIsBetter: true,  unit: "x",
    why: "How many times inventory is used and replaced each year. More turns mean leaner stock and less cash sitting on shelves." },
  wc_turns:         { label: "Working Capital Turnover",  group: "Supply Chain",  higherIsBetter: true,  unit: "x",
    why: "Revenue generated per dollar of working capital. Higher means the business needs less cash to support its sales." },
};

const div = (a, b) => (a == null || b == null || b === 0 ? null : a / b);
const num = (v) => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

export function compute(raw) {
  const f = {};
  for (const [k, v] of Object.entries(raw)) f[k] = num(v);
  const flags = [];
  const r = { revenue: f.revenue };
  const rev = f.revenue, cogs = f.cost_of_revenue, eq = f.equity;

  r.gross_margin = rev != null && cogs != null ? div(rev - cogs, rev) : null;
  r.sga_pct_cogs = div(f.sga, cogs);
  r.operating_margin = div(f.operating_income, rev);
  const ebitda = f.operating_income != null && f.dna != null ? f.operating_income + f.dna : null;
  r.ebitda_margin = div(ebitda, rev);
  r.net_margin = div(f.net_income, rev);

  let tax = div(f.income_tax, f.pretax_income);
  if (tax == null && f.pretax_income && f.net_income != null) tax = (f.pretax_income - f.net_income) / f.pretax_income;
  if (tax != null) tax = Math.min(Math.max(tax, 0), 0.5);
  const nopat = f.operating_income != null && tax != null ? f.operating_income * (1 - tax) : null;
  const invested = eq != null ? eq + (f.long_term_debt || 0) + (f.short_term_debt || 0) + (f.finance_leases || 0) : null;
  r.roic = invested && invested > 0 ? div(nopat, invested) : null;

  r.roa = div(f.net_income, f.total_assets);
  if (eq != null && eq <= 0) {
    flags.push("negative_equity");
    r.roe = null;
    r.debt_to_equity = null;
  } else {
    r.roe = div(f.net_income, eq);
    r.debt_to_equity = div(f.total_liabilities, eq);
  }

  const ca = f.current_assets, cl = f.current_liabilities, inv = f.inventory || 0;
  r.current_ratio = div(ca, cl);
  r.quick_ratio = ca != null ? div(ca - inv, cl) : null;

  const d = (a, b) => { const x = div(a, b); return x == null ? null : x * 365; };
  r.dso = d(f.receivables, rev);
  r.dio = d(f.inventory, cogs);
  r.dpo = d(f.payables, cogs);
  r.c2c = r.dso != null && r.dio != null && r.dpo != null ? r.dso + r.dio - r.dpo : null;
  r.inventory_turns = f.inventory ? div(cogs, f.inventory) : null;
  const wc = ca != null && cl != null ? ca - cl : null;
  if (wc != null && wc <= 0) {
    flags.push("negative_working_capital");
    r.wc_turns = null;
  } else {
    r.wc_turns = div(rev, wc);
  }
  return { ratios: r, flags };
}
