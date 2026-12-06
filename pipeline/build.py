"""Build data/benchmark.json from SEC EDGAR for every company in config/companies.csv.

Run:  SEC_USER_AGENT="Your Name you@example.com" python -m pipeline.build
"""
from __future__ import annotations

import csv
import json
import statistics
import sys
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path

from . import edgar
from .ratios import INPUT_FIELDS, METRICS, compute

ROOT = Path(__file__).resolve().parent.parent
COMPANIES = ROOT / "config" / "companies.csv"
OUT_JSON = ROOT / "data" / "benchmark.json"
OUT_COVERAGE = ROOT / "data" / "coverage.csv"
OUT_SITE = ROOT / "site" / "data" / "benchmark.json"
YEARS_SHOWN = 5
FX_URL = "https://api.frankfurter.app/{y}-01-01..{y}-12-31?from={cur}&to=USD"


def window(today: date | None = None) -> list[int]:
    """Five fiscal years ending last year once May has passed.

    Run in Dec 2026 -> 2021..2025. Run in late May 2027 -> 2022..2026.
    """
    today = today or date.today()
    last = today.year - 1 if today.month >= 5 else today.year - 2
    return list(range(last - YEARS_SHOWN + 1, last + 1))


_fx_cache: dict[tuple[str, int], float | None] = {}


def usd_rate(currency: str, year: int) -> float | None:
    """Yearly average exchange rate, USD per 1 unit of currency (ECB data via Frankfurter)."""
    if currency == "USD":
        return 1.0
    key = (currency, year)
    if key not in _fx_cache:
        try:
            req = urllib.request.Request(FX_URL.format(y=year, cur=currency), headers={"User-Agent": "iscs-benchmark"})
            with urllib.request.urlopen(req, timeout=60) as r:
                rates = json.load(r).get("rates", {})
            vals = [d["USD"] for d in rates.values() if "USD" in d]
            _fx_cache[key] = sum(vals) / len(vals) if vals else None
        except Exception as e:  # noqa: BLE001
            print(f"  fx {currency} {year} failed: {e}", file=sys.stderr)
            _fx_cache[key] = None
    return _fx_cache[key]


def to_usd(row: dict, fy: int) -> dict | None:
    rate = usd_rate(row["currency"], fy)
    if rate is None:
        return None
    return {k: (row[k] * rate if row.get(k) is not None else None) for k in INPUT_FIELDS}


def median_by_industry(companies: list[dict], years: list[int]) -> dict:
    out: dict = {}
    industries = sorted({c["industry"] for c in companies})
    for ind in industries:
        out[ind] = {}
        for fy in years:
            out[ind][str(fy)] = {}
            for m in METRICS:
                vals = [
                    c["years"][str(fy)]["ratios"][m]
                    for c in companies
                    if c["industry"] == ind and str(fy) in c["years"] and c["years"][str(fy)]["ratios"].get(m) is not None
                ]
                out[ind][str(fy)][m] = statistics.median(vals) if vals else None
    return out


def _round(v):
    if v is None:
        return None
    return round(v) if abs(v) >= 1000 else round(v, 4)


def write_site_data(payload: dict) -> None:
    """Compact copy for the web tool: ratios only, rounded, no raw inputs."""
    site = {k: payload[k] for k in ("generated", "source", "years", "metrics", "industries")}
    site["companies"] = [
        {
            "industry": c["industry"], "company": c["company"], "ticker": c["ticker"], "utah": c["utah"],
            "years": {fy: {"r": {m: _round(v) for m, v in y["ratios"].items()}, "f": y["flags"], "end": y["period_end"]}
                      for fy, y in c["years"].items()},
        }
        for c in payload["companies"]
    ]
    site["medians"] = {
        ind: {fy: {m: _round(v) for m, v in ms.items()} for fy, ms in yrs.items()}
        for ind, yrs in payload["industry_medians"].items()
    }
    OUT_SITE.parent.mkdir(parents=True, exist_ok=True)
    OUT_SITE.write_text(json.dumps(site, separators=(",", ":")))


def main() -> int:
    years = window()
    print(f"Fiscal years {years[0]}-{years[-1]}")
    with COMPANIES.open() as f:
        roster = list(csv.DictReader(f))

    tickers = edgar.load_ticker_map()
    print(f"SEC ticker map: {len(tickers)} tickers")

    companies, coverage = [], []
    for c in roster:
        t = c["ticker"].upper()
        rec = {"industry": c["industry"], "company": c["company"], "ticker": t, "utah": c.get("utah") == "Y"}
        # Optional cik column: one or more CIKs separated by ";" (e.g. a company that
        # moved to a new holding company keeps its history under the old CIK).
        ciks = [int(x) for x in (c.get("cik") or "").split(";") if x.strip()]
        if not ciks:
            found_cik = tickers.get(t) or tickers.get(t.replace(".", "-"))
            ciks = [found_cik] if found_cik else []
        cik = ";".join(str(x) for x in ciks)
        if not ciks:
            coverage.append({**rec, "cik": "", "status": "not on EDGAR", "years_found": ""})
            print(f"  {t}: not on EDGAR")
            continue
        annuals = {}
        for one in ciks:
            facts_one = edgar.fetch_company_facts(one)
            if facts_one:
                for fy, row in edgar.extract_annuals(facts_one).items():
                    if fy not in annuals or (annuals[fy].get("revenue") is None and row.get("revenue") is not None):
                        annuals[fy] = row
        if not annuals:
            coverage.append({**rec, "cik": cik, "status": "no XBRL facts", "years_found": ""})
            print(f"  {t}: no XBRL facts")
            continue
        rec["cik"] = cik
        rec["years"] = {}
        for fy in years:
            row = annuals.get(fy)
            if not row or row.get("revenue") is None:
                continue
            usd = to_usd(row, fy)
            if usd is None:
                continue
            ratios, flags = compute(usd)
            rec["years"][str(fy)] = {
                "period_end": row["period_end"],
                "currency": row["currency"],
                "ratios": ratios,
                "flags": flags,
                "inputs": usd,
            }
        found = sorted(rec["years"])
        latest = rec["years"].get(found[-1]) if found else None
        missing = [k for k, v in (latest or {}).get("inputs", {}).items() if v is None]
        status = "ok" if len(found) == len(years) else ("partial" if found else "no data in window")
        coverage.append({**{k: rec[k] for k in ("industry", "company", "ticker", "utah")}, "cik": cik,
                         "status": status, "years_found": " ".join(found),
                         "missing_inputs_latest": " ".join(missing)})
        print(f"  {t}: {status} {found}")
        if found:
            companies.append(rec)

    payload = {
        "generated": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "SEC EDGAR XBRL company facts; FX: ECB yearly average via frankfurter.app",
        "years": years,
        "metrics": {k: {"label": v[0], "group": v[1], "higher_is_better": v[2], "unit": v[3]} for k, v in METRICS.items()},
        "industries": sorted({c["industry"] for c in roster}),
        "companies": companies,
        "industry_medians": median_by_industry(companies, years),
    }
    OUT_JSON.parent.mkdir(exist_ok=True)
    OUT_JSON.write_text(json.dumps(payload, indent=1, default=lambda x: None))
    write_site_data(payload)
    with OUT_COVERAGE.open("w", newline="") as f:
        w = csv.DictWriter(f, restval="", fieldnames=["industry", "company", "ticker", "utah", "cik", "status", "years_found", "missing_inputs_latest"])
        w.writeheader()
        w.writerows(coverage)
    ok = sum(1 for c in coverage if c["status"] == "ok")
    print(f"Done: {len(companies)} companies with data ({ok} complete) of {len(roster)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
