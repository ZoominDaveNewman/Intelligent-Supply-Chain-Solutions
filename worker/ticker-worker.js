// Cloudflare Worker: look up a public company on SEC EDGAR and return its benchmark ratios.
// GET /?ticker=KNX -> { company, ticker, years: { "2025": { r: {...}, f: [...], end } } }
// Mirrors pipeline/edgar.py. Deploy: see worker/README.md.
import { compute } from "../site/ratios.js";

const ANNUAL = new Set(["10-K", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT"]);
const G = "us-gaap", I = "ifrs-full";
const FLOW = {
  revenue: [[G, "Revenues"], [G, "RevenueFromContractWithCustomerExcludingAssessedTax"], [G, "RevenueFromContractWithCustomerIncludingAssessedTax"], [G, "SalesRevenueNet"], [G, "SalesRevenueGoodsNet"], [I, "Revenue"], [I, "RevenueFromContractsWithCustomers"], [I, "RevenueFromSaleOfGoods"]],
  cost_of_revenue: [[G, "CostOfRevenue"], [G, "CostOfGoodsAndServicesSold"], [G, "CostOfGoodsSold"], [G, "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization"], [I, "CostOfSales"]],
  sga: [[G, "SellingGeneralAndAdministrativeExpense"], [I, "SellingGeneralAndAdministrativeExpense"]],
  operating_income: [[G, "OperatingIncomeLoss"], [I, "ProfitLossFromOperatingActivities"]],
  dna: [[G, "DepreciationDepletionAndAmortization"], [G, "DepreciationAmortizationAndAccretionNet"], [G, "DepreciationAndAmortization"], [G, "Depreciation"], [I, "DepreciationAndAmortisationExpense"], [I, "DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss"]],
  net_income: [[G, "NetIncomeLoss"], [G, "ProfitLoss"], [I, "ProfitLossAttributableToOwnersOfParent"], [I, "ProfitLoss"]],
  pretax_income: [[G, "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"], [G, "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"], [I, "ProfitLossBeforeTax"]],
  income_tax: [[G, "IncomeTaxExpenseBenefit"], [I, "IncomeTaxExpenseContinuingOperations"]],
};
const INST = {
  total_assets: [[G, "Assets"], [I, "Assets"]],
  current_assets: [[G, "AssetsCurrent"], [I, "CurrentAssets"]],
  current_liabilities: [[G, "LiabilitiesCurrent"], [I, "CurrentLiabilities"]],
  total_liabilities: [[G, "Liabilities"], [I, "Liabilities"]],
  equity: [[G, "StockholdersEquity"], [G, "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"], [I, "EquityAttributableToOwnersOfParent"], [I, "Equity"]],
  inventory: [[G, "InventoryNet"], [G, "InventoryNetOfAllowancesCustomerAdvancesAndProgressBillings"], [G, "InventoryGross"], [I, "Inventories"], [I, "CurrentInventoriesHeldForSale"]],
  receivables: [[G, "AccountsReceivableNetCurrent"], [G, "ReceivablesNetCurrent"], [G, "AccountsNotesAndLoansReceivableNetCurrent"], [I, "CurrentTradeReceivables"], [I, "TradeAndOtherCurrentReceivables"]],
  payables: [[G, "AccountsPayableCurrent"], [G, "AccountsPayableTradeCurrent"], [G, "AccountsPayableAndAccruedLiabilitiesCurrent"], [I, "TradeAndOtherCurrentPayablesToTradeSuppliers"], [I, "TradeAndOtherCurrentPayables"]],
  long_term_debt: [[G, "LongTermDebtNoncurrent"], [G, "LongTermDebtAndCapitalLeaseObligations"], [I, "NoncurrentPortionOfNoncurrentBorrowings"], [I, "LongtermBorrowings"]],
  short_term_debt: [[G, "DebtCurrent"], [G, "LongTermDebtAndCapitalLeaseObligationsCurrent"], [I, "CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings"], [I, "ShorttermBorrowings"]],
  finance_leases: [[G, "FinanceLeaseLiabilityNoncurrent"], [G, "CapitalLeaseObligationsNoncurrent"], [I, "NoncurrentLeaseLiabilities"]],
};
const ZERO = new Set(["short_term_debt", "long_term_debt", "finance_leases"]);

const fyFor = (end) => { const [y, m] = end.split("-").map(Number); return m >= 4 ? y : y - 1; };
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

function series(facts, tax, tag, flow) {
  const node = facts.facts?.[tax]?.[tag];
  if (!node) return {};
  const best = {};
  for (const [unit, items] of Object.entries(node.units || {})) {
    if (!/^[A-Za-z]{3}$/.test(unit)) continue;
    for (const it of items) {
      if (!ANNUAL.has(it.form) || !it.end) continue;
      if (flow) { if (!it.start) continue; const d = days(it.start, it.end); if (d < 340 || d > 380) continue; }
      else if (it.start) continue;
      const fy = fyFor(it.end), key = it.end + "|" + (it.filed || "");
      if (!best[fy] || key > best[fy].key) best[fy] = { key, val: Number(it.val), cur: unit.toUpperCase(), end: it.end };
    }
  }
  return best;
}
function first(facts, tags, flow) {
  const out = {};
  for (const [tax, tag] of tags) for (const [fy, v] of Object.entries(series(facts, tax, tag, flow))) if (!(fy in out)) out[fy] = v;
  return out;
}
function annuals(facts) {
  const f = {};
  for (const [k, tags] of Object.entries(FLOW)) f[k] = first(facts, tags, true);
  for (const [k, tags] of Object.entries(INST)) f[k] = first(facts, tags, false);
  const costs = first(facts, [[G, "CostsAndExpenses"], [G, "OperatingCostsAndExpenses"]], true);
  for (const [fy, rv] of Object.entries(f.revenue)) {
    if (f.operating_income[fy]) continue;
    if (costs[fy]) f.operating_income[fy] = { ...rv, val: rv.val - costs[fy].val };
  }
  const out = {};
  for (const fy of new Set([...Object.keys(f.revenue), ...Object.keys(f.total_assets)])) {
    const row = {}; let cur = null, end = null;
    for (const [k, s] of Object.entries(f)) {
      if (s[fy]) { row[k] = s[fy].val; cur = cur || s[fy].cur; if (k === "revenue") end = s[fy].end; }
      else row[k] = ZERO.has(k) ? 0 : null;
    }
    out[fy] = { row, cur: cur || "USD", end };
  }
  return out;
}

const UA = (env) => env.SEC_USER_AGENT || "ISCS Financial Benchmarking Dnewman@iscs.ai";
async function getJson(url, env, ttl = 86400) {
  const res = await fetch(url, { headers: { "User-Agent": UA(env), Accept: "application/json" }, cf: { cacheTtl: ttl, cacheEverything: true } });
  if (!res.ok) return null;
  return res.json();
}
async function usdRate(cur, year, env) {
  if (cur === "USD") return 1;
  const d = await getJson(`https://api.frankfurter.app/${year}-01-01..${year}-12-31?from=${cur}&to=USD`, env, 604800);
  const vals = Object.values(d?.rates || {}).map((r) => r.USD).filter(Boolean);
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}
function window5(now = new Date()) {
  const last = now.getUTCMonth() >= 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear() - 2;
  return [0, 1, 2, 3, 4].map((i) => last - 4 + i);
}

export default {
  async fetch(request, env) {
    const cors = { "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Content-Type": "application/json" };
    if (request.method === "OPTIONS") return new Response(null, { headers: { ...cors, "Access-Control-Allow-Methods": "GET" } });
    const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: cors });
    const t = (new URL(request.url).searchParams.get("ticker") || "").trim().toUpperCase();
    if (!/^[A-Z0-9.\-]{1,10}$/.test(t)) return reply({ error: "Please enter a valid ticker symbol." }, 400);
    const map = await getJson("https://www.sec.gov/files/company_tickers.json", env);
    const hit = map && Object.values(map).find((v) => v.ticker.toUpperCase() === t || v.ticker.toUpperCase() === t.replace(".", "-"));
    if (!hit) return reply({ error: `${t} isn't a company that files with the SEC. If it's privately held, use Enter your own numbers.` }, 404);
    const facts = await getJson(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(hit.cik_str).padStart(10, "0")}.json`, env);
    if (!facts) return reply({ error: `The SEC has no financial data on file for ${t}.` }, 404);
    const all = annuals(facts), years = {};
    for (const fy of window5()) {
      const a = all[fy];
      if (!a || a.row.revenue == null) continue;
      const rate = await usdRate(a.cur, fy, env);
      if (rate == null) continue;
      const usd = Object.fromEntries(Object.entries(a.row).map(([k, v]) => [k, v == null ? null : v * rate]));
      const { ratios, flags } = compute(usd);
      years[fy] = { r: ratios, f: flags, end: a.end };
    }
    if (!Object.keys(years).length) return reply({ error: `No recent annual reports found for ${t}.` }, 404);
    return reply({ company: facts.entityName || hit.title, ticker: t, years });
  },
};
