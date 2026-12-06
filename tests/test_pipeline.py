from datetime import date

from pipeline import edgar
from pipeline.build import window
from pipeline.ratios import compute


def fact(val, end, start=None, form="10-K", filed="2025-02-01"):
    d = {"val": val, "end": end, "form": form, "filed": filed}
    if start:
        d["start"] = start
    return d


def facts_fixture():
    flow = lambda v: [fact(v, "2024-12-31", "2024-01-01"), fact(v * 0.25, "2024-12-31", "2024-10-01", form="10-Q")]
    inst = lambda v: [fact(v, "2024-12-31")]
    g = {
        "Revenues": flow(1000), "CostOfRevenue": flow(600), "SellingGeneralAndAdministrativeExpense": flow(150),
        "OperatingIncomeLoss": flow(200), "DepreciationDepletionAndAmortization": flow(50), "NetIncomeLoss": flow(120),
        "IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest": flow(160),
        "IncomeTaxExpenseBenefit": flow(40), "Assets": inst(2000), "AssetsCurrent": inst(800),
        "LiabilitiesCurrent": inst(400), "Liabilities": inst(1200), "StockholdersEquity": inst(800),
        "InventoryNet": inst(150), "AccountsReceivableNetCurrent": inst(100), "AccountsPayableCurrent": inst(90),
        "LongTermDebtNoncurrent": inst(300), "DebtCurrent": inst(50),
    }
    g["Revenues"].append(fact(990, "2024-12-31", "2024-01-01", filed="2024-02-01"))  # older filing loses
    return {"facts": {"us-gaap": {k: {"units": {"USD": v}} for k, v in g.items()}}}


def test_extract_and_ratios():
    a = edgar.extract_annuals(facts_fixture())
    row = a[2024]
    assert row["revenue"] == 1000 and row["inventory"] == 150 and row["finance_leases"] == 0
    r, flags = compute(row)
    assert flags == []
    assert round(r["gross_margin"], 3) == 0.4
    assert round(r["ebitda_margin"], 3) == 0.25
    assert round(r["sga_pct_cogs"], 3) == 0.25
    assert round(r["roic"], 4) == round(200 * 0.75 / (800 + 300 + 50), 4)
    assert round(r["inventory_turns"], 2) == 4.0
    assert round(r["c2c"], 1) == round((100 / 1000 + 150 / 600 - 90 / 600) * 365, 1)
    assert round(r["wc_turns"], 2) == 2.5


def test_negative_equity_flagged():
    r, flags = compute({"revenue": 100, "cost_of_revenue": 50, "equity": -10, "total_liabilities": 200,
                        "net_income": 5, "current_assets": 10, "current_liabilities": 20})
    assert "negative_equity" in flags and r["roe"] is None and r["debt_to_equity"] is None
    assert "negative_working_capital" in flags and r["wc_turns"] is None


def test_fiscal_year_and_window():
    assert edgar.fiscal_year_for("2026-03-31") == 2025
    assert edgar.fiscal_year_for("2026-06-30") == 2026
    assert window(date(2026, 12, 5)) == [2021, 2022, 2023, 2024, 2025]
    assert window(date(2027, 5, 31)) == [2022, 2023, 2024, 2025, 2026]
    assert window(date(2027, 4, 30)) == [2021, 2022, 2023, 2024, 2025]


def test_tag_switch_merges_years():
    old = [fact(500, "2017-12-31", "2017-01-01", filed="2018-02-01")]
    new = [fact(900, "2024-12-31", "2024-01-01")]
    f = {"facts": {"us-gaap": {
        "Revenues": {"units": {"USD": old}},
        "RevenueFromContractWithCustomerExcludingAssessedTax": {"units": {"USD": new}},
        "Assets": {"units": {"USD": [fact(1, "2024-12-31")]}},
    }}}
    a = edgar.extract_annuals(f)
    assert a[2017]["revenue"] == 500 and a[2024]["revenue"] == 900


def test_operating_income_fallback():
    f = {"facts": {"us-gaap": {
        "Revenues": {"units": {"USD": [fact(1000, "2024-12-31", "2024-01-01")]}},
        "CostsAndExpenses": {"units": {"USD": [fact(850, "2024-12-31", "2024-01-01")]}},
        "Assets": {"units": {"USD": [fact(1, "2024-12-31")]}},
    }}}
    assert edgar.extract_annuals(f)[2024]["operating_income"] == 150
