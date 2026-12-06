"""Pull annual financials from SEC EDGAR "company facts" and normalise them.

EDGAR's XBRL company facts API is free and needs no key, but the SEC asks every
client to send a User-Agent with a contact name and email. Set it with the
SEC_USER_AGENT environment variable (a GitHub repository variable in Actions).
"""
from __future__ import annotations

import json
import os
import time
import urllib.request
from datetime import date

SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json"

ANNUAL_FORMS = {"10-K", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "10-KT"}

# Each field lists XBRL tags to try, in order. us-gaap covers US filers;
# ifrs-full covers foreign filers (most Canadian 40-F and European 20-F filers).
FLOW_TAGS = {
    "revenue": [
        ("us-gaap", "Revenues"),
        ("us-gaap", "RevenueFromContractWithCustomerExcludingAssessedTax"),
        ("us-gaap", "RevenueFromContractWithCustomerIncludingAssessedTax"),
        ("us-gaap", "SalesRevenueNet"),
        ("us-gaap", "SalesRevenueGoodsNet"),
        ("ifrs-full", "Revenue"),
        ("ifrs-full", "RevenueFromContractsWithCustomers"),
        ("ifrs-full", "RevenueFromSaleOfGoods"),
    ],
    "cost_of_revenue": [
        ("us-gaap", "CostOfRevenue"),
        ("us-gaap", "CostOfGoodsAndServicesSold"),
        ("us-gaap", "CostOfGoodsSold"),
        ("us-gaap", "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization"),
        ("ifrs-full", "CostOfSales"),
    ],
    "sga": [
        ("us-gaap", "SellingGeneralAndAdministrativeExpense"),
        ("ifrs-full", "SellingGeneralAndAdministrativeExpense"),
    ],
    "operating_income": [
        ("us-gaap", "OperatingIncomeLoss"),
        ("ifrs-full", "ProfitLossFromOperatingActivities"),
    ],
    "dna": [
        ("us-gaap", "DepreciationDepletionAndAmortization"),
        ("us-gaap", "DepreciationAmortizationAndAccretionNet"),
        ("us-gaap", "DepreciationAndAmortization"),
        ("us-gaap", "Depreciation"),
        ("ifrs-full", "DepreciationAndAmortisationExpense"),
        ("ifrs-full", "DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss"),
    ],
    "net_income": [
        ("us-gaap", "NetIncomeLoss"),
        ("us-gaap", "ProfitLoss"),
        ("ifrs-full", "ProfitLossAttributableToOwnersOfParent"),
        ("ifrs-full", "ProfitLoss"),
    ],
    "pretax_income": [
        ("us-gaap", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest"),
        ("us-gaap", "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"),
        ("ifrs-full", "ProfitLossBeforeTax"),
    ],
    "income_tax": [
        ("us-gaap", "IncomeTaxExpenseBenefit"),
        ("ifrs-full", "IncomeTaxExpenseContinuingOperations"),
    ],
}

# Fallback sums used when the single tag is missing.
FLOW_SUMS = {
    "sga": [
        [("us-gaap", "SellingAndMarketingExpense"), ("us-gaap", "GeneralAndAdministrativeExpense")],
        [("ifrs-full", "DistributionCosts"), ("ifrs-full", "AdministrativeExpense")],
    ],
}

INSTANT_TAGS = {
    "total_assets": [("us-gaap", "Assets"), ("ifrs-full", "Assets")],
    "current_assets": [("us-gaap", "AssetsCurrent"), ("ifrs-full", "CurrentAssets")],
    "current_liabilities": [("us-gaap", "LiabilitiesCurrent"), ("ifrs-full", "CurrentLiabilities")],
    "total_liabilities": [("us-gaap", "Liabilities"), ("ifrs-full", "Liabilities")],
    "equity": [
        ("us-gaap", "StockholdersEquity"),
        ("us-gaap", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
        ("us-gaap", "PartnersCapital"),
        ("us-gaap", "PartnersCapitalIncludingPortionAttributableToNoncontrollingInterest"),
        ("ifrs-full", "EquityAttributableToOwnersOfParent"),
        ("ifrs-full", "Equity"),
    ],
    "inventory": [
        ("us-gaap", "InventoryNet"),
        ("us-gaap", "InventoryNetOfAllowancesCustomerAdvancesAndProgressBillings"),
        ("us-gaap", "InventoryGross"),
        ("ifrs-full", "Inventories"),
        ("ifrs-full", "CurrentInventoriesHeldForSale"),
    ],
    "receivables": [
        ("us-gaap", "AccountsReceivableNetCurrent"),
        ("us-gaap", "ReceivablesNetCurrent"),
        ("us-gaap", "AccountsNotesAndLoansReceivableNetCurrent"),
        ("ifrs-full", "CurrentTradeReceivables"),
        ("ifrs-full", "TradeAndOtherCurrentReceivables"),
    ],
    "payables": [
        ("us-gaap", "AccountsPayableCurrent"),
        ("us-gaap", "AccountsPayableTradeCurrent"),
        ("us-gaap", "AccountsPayableAndAccruedLiabilitiesCurrent"),
        ("ifrs-full", "TradeAndOtherCurrentPayablesToTradeSuppliers"),
        ("ifrs-full", "TradeAndOtherCurrentPayables"),
    ],
    "long_term_debt": [
        ("us-gaap", "LongTermDebtNoncurrent"),
        ("us-gaap", "LongTermDebtAndCapitalLeaseObligations"),
        ("ifrs-full", "NoncurrentPortionOfNoncurrentBorrowings"),
        ("ifrs-full", "LongtermBorrowings"),
    ],
    "short_term_debt": [
        ("us-gaap", "DebtCurrent"),
        ("us-gaap", "LongTermDebtAndCapitalLeaseObligationsCurrent"),
        ("ifrs-full", "CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings"),
        ("ifrs-full", "ShorttermBorrowings"),
    ],
    "finance_leases": [
        ("us-gaap", "FinanceLeaseLiabilityNoncurrent"),
        ("us-gaap", "CapitalLeaseObligationsNoncurrent"),
        ("ifrs-full", "NoncurrentLeaseLiabilities"),
    ],
}

INSTANT_SUMS = {
    "short_term_debt": [
        [("us-gaap", "LongTermDebtCurrent"), ("us-gaap", "ShortTermBorrowings"), ("us-gaap", "CommercialPaper")],
    ],
}

# Missing debt and lease lines are genuinely zero for many companies, so they
# count as 0. Missing inventory is left blank: treating it as 0 made companies
# that tag inventory unusually (e.g. Boeing) look like they hold none.
ZERO_IF_MISSING = {"short_term_debt", "long_term_debt", "finance_leases"}


def user_agent() -> str:
    return os.environ.get("SEC_USER_AGENT", "ISCS Financial Benchmarking Tool (set SEC_USER_AGENT)")


def _get_json(url: str, retries: int = 3):
    req = urllib.request.Request(url, headers={"User-Agent": user_agent(), "Accept-Encoding": "identity"})
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if attempt == retries - 1:
                raise
        except urllib.error.URLError:
            if attempt == retries - 1:
                raise
        time.sleep(2 * (attempt + 1))
    return None


def load_ticker_map() -> dict[str, int]:
    data = _get_json(SEC_TICKERS_URL) or {}
    return {v["ticker"].upper(): int(v["cik_str"]) for v in data.values()}


def fetch_company_facts(cik: int):
    time.sleep(0.15)  # SEC fair-access limit is 10 requests per second
    return _get_json(SEC_FACTS_URL.format(cik=cik))


def fiscal_year_for(end: str) -> int:
    """Label a fiscal year by the calendar year it mostly falls in.

    Year-ends in January to March belong to the prior year (a March 2026
    year-end is fiscal 2025), matching how retailers and Q1 filers are usually
    compared with calendar-year companies.
    """
    d = date.fromisoformat(end)
    return d.year if d.month >= 4 else d.year - 1


def _days(start: str, end: str) -> int:
    return (date.fromisoformat(end) - date.fromisoformat(start)).days


def _series(facts: dict, taxonomy: str, tag: str, flow: bool) -> dict[int, tuple[float, str, str]]:
    """Return {fiscal_year: (value, currency, period_end)} for one tag.

    Uses annual-report facts only. When a value is restated, the most recently
    filed figure wins.
    """
    node = facts.get("facts", {}).get(taxonomy, {}).get(tag)
    if not node:
        return {}
    best: dict[int, tuple[str, float, str, str]] = {}
    for unit, items in node.get("units", {}).items():
        if "/" in unit or len(unit) != 3 or not unit.isalpha():
            continue  # skip per-share and non-currency units
        for it in items:
            if it.get("form") not in ANNUAL_FORMS:
                continue
            end = it.get("end")
            if not end:
                continue
            if flow:
                start = it.get("start")
                if not start or not 340 <= _days(start, end) <= 380:
                    continue
            elif it.get("start"):
                continue
            fy = fiscal_year_for(end)
            filed = it.get("filed", "")
            cur = best.get(fy)
            # Prefer the latest period end within the fiscal year, then the latest filing.
            key = (end, filed)
            if cur is None or key > (cur[2], cur[0]):
                best[fy] = (filed, float(it["val"]), end, unit.upper())
    return {fy: (v[1], v[3], v[2]) for fy, v in best.items()}


def _first(facts, tags, flow):
    """Merge tags year by year: for each fiscal year use the first tag that has it.

    Companies switch tags over time (e.g. Revenues -> RevenueFromContractWith...
    after 2018), so a tag that only covers old years must not hide a newer one.
    """
    out: dict = {}
    for tax, tag in tags:
        for fy, v in _series(facts, tax, tag, flow).items():
            out.setdefault(fy, v)
    return out


def _summed(facts, groups, flow):
    for group in groups:
        parts = [_series(facts, tax, tag, flow) for tax, tag in group]
        parts = [p for p in parts if p]
        if not parts:
            continue
        years = set().union(*parts)
        out = {}
        for fy in years:
            vals = [p[fy] for p in parts if fy in p]
            out[fy] = (sum(v[0] for v in vals), vals[0][1], vals[0][2])
        if out:
            return out
    return {}


def extract_annuals(facts: dict) -> dict[int, dict]:
    """Return {fiscal_year: {field: value, ..., 'currency': str, 'period_end': str}}."""
    fields: dict[str, dict] = {}
    for name, tags in FLOW_TAGS.items():
        s = _first(facts, tags, True)
        if not s and name in FLOW_SUMS:
            s = _summed(facts, FLOW_SUMS[name], True)
        fields[name] = s
    for name, tags in INSTANT_TAGS.items():
        s = _first(facts, tags, False)
        if not s and name in INSTANT_SUMS:
            s = _summed(facts, INSTANT_SUMS[name], False)
        fields[name] = s

    # Total liabilities fallback: liabilities and equity minus total equity.
    if not fields["total_liabilities"]:
        le = _first(facts, [("us-gaap", "LiabilitiesAndStockholdersEquity"), ("ifrs-full", "EquityAndLiabilities")], False)
        eq_all = _first(facts, [
            ("us-gaap", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
            ("us-gaap", "StockholdersEquity"),
            ("ifrs-full", "Equity"),
        ], False)
        fields["total_liabilities"] = {
            fy: (le[fy][0] - eq_all[fy][0], le[fy][1], le[fy][2]) for fy in le if fy in eq_all
        }

    # Operating income fallback for filers without an operating-income line:
    # revenue minus total costs and expenses, else revenue minus COGS, SG&A and R&D.
    costs = _first(facts, [("us-gaap", "CostsAndExpenses"), ("us-gaap", "OperatingCostsAndExpenses")], True)
    rnd = _first(facts, [("us-gaap", "ResearchAndDevelopmentExpense"), ("ifrs-full", "ResearchAndDevelopmentExpense")], True)
    for fy, rv in fields["revenue"].items():
        if fy in fields["operating_income"]:
            continue
        if fy in costs:
            fields["operating_income"][fy] = (rv[0] - costs[fy][0], rv[1], rv[2])
        elif fy in fields["cost_of_revenue"] and fy in fields["sga"]:
            other = rnd[fy][0] if fy in rnd else 0.0
            fields["operating_income"][fy] = (
                rv[0] - fields["cost_of_revenue"][fy][0] - fields["sga"][fy][0] - other, rv[1], rv[2])

    years = set(fields["revenue"]) | set(fields["total_assets"])
    out: dict[int, dict] = {}
    for fy in sorted(years):
        row: dict = {}
        currency = period_end = None
        for name, s in fields.items():
            if fy in s:
                row[name] = s[fy][0]
                currency = currency or s[fy][1]
                if name in ("revenue", "total_assets"):
                    period_end = period_end or s[fy][2]
            elif name in ZERO_IF_MISSING:
                row[name] = 0.0
            else:
                row[name] = None
        row["currency"] = currency or "USD"
        row["period_end"] = period_end
        out[fy] = row
    return out
