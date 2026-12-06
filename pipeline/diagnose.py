"""Print which revenue/cost/income-type XBRL tags a company reports, by latest fiscal year.

Run:  python -m pipeline.diagnose XOM NVS CNI
"""
import sys

from . import edgar

KEYWORDS = ("Revenue", "Sales", "Cost", "Operating", "Receivable", "Payable", "Depreciation", "Expense", "Capital", "Equity")


def main(tickers):
    tmap = edgar.load_ticker_map()
    for t in tickers:
        cik = tmap.get(t.upper())
        print(f"===== {t} cik={cik}")
        if not cik:
            continue
        facts = edgar.fetch_company_facts(cik) or {}
        for tax, tags in facts.get("facts", {}).items():
            if tax == "dei":
                continue
            for tag in tags:
                if not any(k in tag for k in KEYWORDS):
                    continue
                for flow in (True, False):
                    s = edgar._series(facts, tax, tag, flow)
                    if s and max(s) >= 2023:
                        fy = max(s)
                        print(f"  {tax}:{tag} {'flow' if flow else 'inst'} latest={fy} val={s[fy][0]:.4g} {s[fy][1]}")


if __name__ == "__main__":
    main(sys.argv[1:])
