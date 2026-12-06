// Benchmark ratios. Mirrors pipeline/ratios.py exactly; keep the two in step.
// Used by the web tool (private-company inputs) and the ticker worker.

export const METRICS = {
  revenue:          { label: "Revenue (USD)",             group: "Income",        higherIsBetter: true,  unit: "usd" },
  gross_margin:     { label: "Gross Margin",              group: "Income",        higherIsBetter: true,  unit: "pct" },
  sga_pct_cogs:     { label: "SG&A % of Cost of Revenue", group: "Income",        higherIsBetter: false, unit: "pct" },
  operating_margin: { label: "Operating Income Margin",   group: "Income",        higherIsBetter: true,  unit: "pct" },
  ebitda_margin:    { label: "EBITDA Margin",             group: "Income",        higherIsBetter: true,  unit: "pct" },
  net_margin:       { label: "Net Profit Margin",         group: "Income",        higherIsBetter: true,  unit: "pct" },
  roic:             { label: "Return on Invested Capital",group: "Balance Sheet", higherIsBetter: true,  unit: "pct" },
  roa:              { label: "Return on Assets",          group: "Balance Sheet", higherIsBetter: true,  unit: "pct" },
  roe:              { label: "Return on Equity",          group: "Balance Sheet", higherIsBetter: true,  unit: "pct" },
  current_ratio:    { label: "Current Ratio",             group: "Balance Sheet", higherIsBetter: true,  unit: "x" },
  quick_ratio:      { label: "Quick Ratio",               group: "Balance Sheet", higherIsBetter: true,  unit: "x" },
  debt_to_equity:   { label: "Debt to Equity",            group: "Balance Sheet", higherIsBetter: false, unit: "x" },
  dso:              { label: "Days Sales Outstanding",    group: "Supply Chain",  higherIsBetter: false, unit: "days" },
  dio:              { label: "Days Inventory on Hand",    group: "Supply Chain",  higherIsBetter: false, unit: "days" },
  dpo:              { label: "Days Payables Outstanding", group: "Supply Chain",  higherIsBetter: true,  unit: "days" },
  c2c:              { label: "Cash-to-Cash Cycle",        group: "Supply Chain",  higherIsBetter: false, unit: "days" },
  inventory_turns:  { label: "Inventory Turnover",        group: "Supply Chain",  higherIsBetter: true,  unit: "x" },
  wc_turns:         { label: "Working Capital Turnover",  group: "Supply Chain",  higherIsBetter: true,  unit: "x" },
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
