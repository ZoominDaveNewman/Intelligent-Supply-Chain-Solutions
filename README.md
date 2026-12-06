# ISCS Financial Benchmarking Tool

A free benchmarking tool from Intelligent Supply Chain Solutions (ISCS). Prospects compare
their company's financial and supply chain ratios against public companies in their
industry, using data from annual reports filed with the SEC.

## How the data works

- **Source:** SEC EDGAR XBRL company facts (free, no key). Annual reports only: 10-K for US
  companies, 40-F and 20-F for Canadian and other foreign companies on EDGAR.
- **Companies:** [`config/companies.csv`](config/companies.csv) — 148 companies in 11 industries.
  Edit this file to add, remove or re-class a company.
- **Years shown:** the five most recent fiscal years. Fiscal years ending January to March
  count toward the prior year (a March 2026 year-end is fiscal 2025).
- **Currency:** non-USD filers are converted at the yearly average ECB rate (frankfurter.app).
- **Refresh:** a GitHub Action runs every May 31 and rolls the window forward a year
  (fiscal 2021–2025 now, 2022–2026 after May 2027). Companies with June or September
  year-ends will show their latest year one refresh later.
- **Output:** `data/benchmark.json` (ratios, inputs and industry medians) and
  `data/coverage.csv` (which companies were found and for which years).

## Ratios

Defined in [`pipeline/ratios.py`](pipeline/ratios.py): Revenue, Gross Margin, SG&A % of
Cost of Revenue, Operating Margin, EBITDA Margin, Net Margin, ROIC, ROA, ROE, Current Ratio,
Quick Ratio, Debt to Equity, DSO, Days Inventory, DPO, Cash-to-Cash, Inventory Turnover and
Working Capital Turnover. Companies with negative equity or negative working capital are
flagged instead of ranked on the affected ratios. For ROIC the effective tax rate is held
between 0% and 50% so one-off tax items don't distort it.

## SEC contact

Optional: in the repository's **Settings → Secrets and variables → Actions → Variables**, add
`SEC_USER_AGENT` to override the default contact (`ISCS Financial Benchmarking Dnewman@iscs.ai`).
The SEC asks every automated client to identify itself this way.

## Run locally

```
SEC_USER_AGENT="ISCS Benchmarking you@example.com" python -m pipeline.build
python -m pytest -q tests
```

© Intelligent Supply Chain Solutions. All rights reserved.
