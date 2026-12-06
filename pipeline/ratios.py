"""The benchmark ratios. Shared by the data pipeline and (ported) the web tool.

Formulas follow the ISCS spec, including the fixes approved on 2026-12-05:
- SG&A % of Cost of Revenue and Debt to Equity rank lowest first.
- EBITDA = Operating Income + D&A (EDGAR has no EBITDA tag). EBIT = Operating Income.
- ROIC invested capital = long-term debt + short-term debt + finance leases + equity.
- Inventory Turnover = Cost of Revenue / Inventory (matches Days Inventory).
- Working Capital Turnover is not meaningful when working capital <= 0.
- ROE and Debt to Equity are flagged (not ranked) when equity <= 0.
"""
from __future__ import annotations

# key: (label, group, higher_is_better, unit)
METRICS = {
    "revenue": ("Revenue (USD)", "Income", True, "usd"),
    "gross_margin": ("Gross Margin", "Income", True, "pct"),
    "sga_pct_cogs": ("SG&A % of Cost of Revenue", "Income", False, "pct"),
    "operating_margin": ("Operating Income Margin", "Income", True, "pct"),
    "ebitda_margin": ("EBITDA Margin", "Income", True, "pct"),
    "net_margin": ("Net Profit Margin", "Income", True, "pct"),
    "roic": ("Return on Invested Capital", "Balance Sheet", True, "pct"),
    "roa": ("Return on Assets", "Balance Sheet", True, "pct"),
    "roe": ("Return on Equity", "Balance Sheet", True, "pct"),
    "current_ratio": ("Current Ratio", "Balance Sheet", True, "x"),
    "quick_ratio": ("Quick Ratio", "Balance Sheet", True, "x"),
    "debt_to_equity": ("Debt to Equity", "Balance Sheet", False, "x"),
    "dso": ("Days Sales Outstanding", "Supply Chain", False, "days"),
    "dio": ("Days Inventory on Hand", "Supply Chain", False, "days"),
    "dpo": ("Days Payables Outstanding", "Supply Chain", True, "days"),
    "c2c": ("Cash-to-Cash Cycle", "Supply Chain", False, "days"),
    "inventory_turns": ("Inventory Turnover", "Supply Chain", True, "x"),
    "wc_turns": ("Working Capital Turnover", "Supply Chain", True, "x"),
}

# Inputs a private company types into the web tool.
INPUT_FIELDS = [
    "revenue", "cost_of_revenue", "sga", "operating_income", "dna", "net_income",
    "pretax_income", "income_tax", "total_assets", "current_assets", "current_liabilities",
    "total_liabilities", "equity", "inventory", "receivables", "payables",
    "long_term_debt", "short_term_debt", "finance_leases",
]


def _div(a, b):
    if a is None or b is None or b == 0:
        return None
    return a / b


def compute(f: dict) -> tuple[dict, list[str]]:
    """Return (ratios, flags) for one company-year of USD figures."""
    g = f.get
    rev, cogs = g("revenue"), g("cost_of_revenue")
    eq = g("equity")
    flags: list[str] = []
    r: dict = {"revenue": rev}

    r["gross_margin"] = _div(rev - cogs, rev) if rev is not None and cogs is not None else None
    r["sga_pct_cogs"] = _div(g("sga"), cogs)
    r["operating_margin"] = _div(g("operating_income"), rev)
    ebitda = g("operating_income") + g("dna") if g("operating_income") is not None and g("dna") is not None else None
    r["ebitda_margin"] = _div(ebitda, rev)
    r["net_margin"] = _div(g("net_income"), rev)

    # ROIC = NOPAT / invested capital, NOPAT = operating income x (1 - effective tax rate)
    tax_rate = _div(g("income_tax"), g("pretax_income"))
    if tax_rate is None and g("pretax_income") and g("net_income") is not None:
        tax_rate = (g("pretax_income") - g("net_income")) / g("pretax_income")
    if tax_rate is not None:
        tax_rate = min(max(tax_rate, 0.0), 0.5)  # guard against one-off tax swings
    nopat = g("operating_income") * (1 - tax_rate) if g("operating_income") is not None and tax_rate is not None else None
    invested = None
    if eq is not None:
        invested = eq + (g("long_term_debt") or 0) + (g("short_term_debt") or 0) + (g("finance_leases") or 0)
    r["roic"] = _div(nopat, invested) if invested and invested > 0 else None

    r["roa"] = _div(g("net_income"), g("total_assets"))
    if eq is not None and eq <= 0:
        flags.append("negative_equity")
        r["roe"] = None
        r["debt_to_equity"] = None
    else:
        r["roe"] = _div(g("net_income"), eq)
        r["debt_to_equity"] = _div(g("total_liabilities"), eq)

    ca, cl, inv = g("current_assets"), g("current_liabilities"), g("inventory") or 0
    r["current_ratio"] = _div(ca, cl)
    r["quick_ratio"] = _div(ca - inv, cl) if ca is not None else None

    dso = _div(g("receivables"), rev)
    dio = _div(g("inventory"), cogs)
    dpo = _div(g("payables"), cogs)
    r["dso"] = dso * 365 if dso is not None else None
    r["dio"] = dio * 365 if dio is not None else None
    r["dpo"] = dpo * 365 if dpo is not None else None
    r["c2c"] = r["dso"] + r["dio"] - r["dpo"] if None not in (r["dso"], r["dio"], r["dpo"]) else None
    r["inventory_turns"] = _div(cogs, g("inventory")) if g("inventory") else None
    wc = ca - cl if ca is not None and cl is not None else None
    if wc is not None and wc <= 0:
        flags.append("negative_working_capital")
        r["wc_turns"] = None
    else:
        r["wc_turns"] = _div(rev, wc)
    return r, flags
