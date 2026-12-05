"""Build data/comps.json from EDINET annual reports and market prices.

    python -m pipeline.build            # scan new filing days, parse, price, write
    python -m pipeline.build --report   # also print what was found per company
    python -m pipeline.build --skip-scan  # reuse data/filings.json as is
    python -m pipeline.build --dump-elements  # also write data/debug/<code>.tsv
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path

from . import edinet as ed
from . import parse as ps
from . import prices as px

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"

FIN_KEYS = ["revenue", "operating_income", "d_and_a", "ebitda", "net_income", "total_equity",
            "cash", "total_debt", "non_controlling_interests", "shares_outstanding"]


def ratio(num, den):
    if num is None or den is None or den <= 0:
        return None
    return num / den


def split_factor(quote: dict | None, since: str | None) -> float:
    """Product of stock-split ratios after `since` (ISO date). Annual-report share
    counts are as of fiscal year end; prices are post-split, so shares must be too."""
    if not quote or not since:
        return 1.0
    f = 1.0
    for d, r in quote.get("splits") or []:
        if d > since and r > 0:
            f *= r
    return f


def compute_market(fin: dict, quote: dict | None, fy_end: str | None = None) -> tuple[dict, dict, list]:
    flags: list[str] = []
    m = {"price": None, "price_date": None, "high_52w": None, "low_52w": None,
         "market_cap": None, "enterprise_value": None}
    if quote:
        for k in ("price", "price_date", "high_52w", "low_52w"):
            m[k] = quote.get(k)
        m["provider"] = quote.get("provider")
    else:
        flags.append("price_missing")
    sh = fin.get("shares_outstanding")
    sf = split_factor(quote, fy_end)
    if sh and sf != 1.0:
        sh = sh * sf
        m["split_adjustment"] = sf
        flags.append("shares_split_adjusted")
    if m["price"] is not None and sh:
        m["market_cap"] = m["price"] * sh
    if m["market_cap"] is not None and fin.get("total_debt") is not None and fin.get("cash") is not None:
        m["enterprise_value"] = (m["market_cap"] + fin["total_debt"]
                                 + (fin.get("non_controlling_interests") or 0) - fin["cash"])
    elif m["market_cap"] is not None:
        flags.append("ev_missing")
    ev, mc = m["enterprise_value"], m["market_cap"]
    mult = {
        "ev_sales": ratio(ev, fin.get("revenue")),
        "ev_ebitda": ratio(ev, fin.get("ebitda")),
        "pe": ratio(mc, fin.get("net_income")),
        "pb": ratio(mc, fin.get("total_equity")),
    }
    for k, v in mult.items():
        if v is not None:
            mult[k] = round(v, 4)
    # sanity checks: numbers this far out usually mean a mapping problem
    if mult["ev_ebitda"] is not None and mult["ev_ebitda"] > 60:
        flags.append("ev_ebitda_outlier")
    if mult["ev_sales"] is not None and mult["ev_sales"] > 20:
        flags.append("ev_sales_outlier")
    if ev is not None and ev <= 0:
        flags.append("ev_non_positive")
    return m, mult, flags


def build_company(code: str, meta: dict, sector: str, filing: dict | None,
                  client: ed.Edinet | None, cfg: dict, quote_fn=px.fetch,
                  quote: dict | None = None, dump_dir: Path | None = None) -> dict:
    rec = {
        "code": code, "name_en": meta["name_en"], "name_ja": meta["name_ja"], "sector": sector,
        "edinet_code": None, "doc_id": None, "filing_date": None, "fiscal_year_end": None,
        "accounting": None, "units": "JPY",
        "financials": {k: None for k in FIN_KEYS},
        "market": {}, "multiples": {"ev_sales": None, "ev_ebitda": None, "pe": None, "pb": None},
        "flags": [], "provenance": {},
    }
    if filing:
        rec.update(edinet_code=filing.get("edinet_code"), doc_id=filing["doc_id"],
                   filing_date=filing["filing_date"], fiscal_year_end=filing.get("period_end"))
        try:
            data = client.csv_zip(filing["doc_id"])
            if filing.get("doc_type") == ed.ANNUAL_REPORT_AMENDED:
                rec["flags"].append("amendment_used")
            if dump_dir is not None:
                dump_dir.mkdir(parents=True, exist_ok=True)
                (dump_dir / f"{code}.tsv").write_text(ps.dump_zip(data, cfg), encoding="utf-8")
            parsed = ps.parse_zip(data, cfg)
            rec["accounting"] = parsed.accounting
            rec["fiscal_year_end"] = parsed.fiscal_year_end or rec["fiscal_year_end"]
            rec["financials"] = parsed.financials
            rec["provenance"] = parsed.provenance
            rec["flags"] += parsed.flags
        except Exception as e:  # keep going; the company shows as incomplete
            rec["flags"].append("parse_failed")
            print(f"  ! {code}: {ed.redact(str(e), client.key if client else None)}", file=sys.stderr)
    else:
        rec["flags"].append("filing_not_found")
    if quote is None:
        quote = quote_fn(code)
    rec["market"], rec["multiples"], mflags = compute_market(rec["financials"], quote,
                                                             rec.get("fiscal_year_end"))
    rec["flags"] += mflags
    fin = rec["financials"]
    if fin.get("revenue") and fin["revenue"] > 1e12 and not fin.get("total_debt"):
        rec["flags"].append("debt_zero_for_large_company")
    rec["_provider"] = quote.get("provider") if quote else None
    return rec


def fmt(v):
    if v is None:
        return "—"
    if abs(v) >= 1e12:
        return f"{v / 1e12:.2f}tn"
    if abs(v) >= 1e9:
        return f"{v / 1e9:.1f}bn"
    return f"{v:,.0f}"


def report(companies: dict) -> str:
    lines = []
    for code, c in companies.items():
        lines.append(f"\n{code} {c['name_en']} [{c.get('accounting') or '?'}] doc={c.get('doc_id')} "
                     f"fy={c.get('fiscal_year_end')}")
        for k in FIN_KEYS:
            el = c["provenance"].get(k, "")
            lines.append(f"   {k:26s} {fmt(c['financials'].get(k)):>12s}  {el}")
        mk = c["market"]
        lines.append(f"   price {mk.get('price')} ({mk.get('price_date')}, {mk.get('provider')})  "
                     f"mcap {fmt(mk.get('market_cap'))}  EV {fmt(mk.get('enterprise_value'))}  "
                     f"multiples {c['multiples']}")
        if c["flags"]:
            lines.append(f"   flags: {', '.join(c['flags'])}")
    return "\n".join(lines)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--report", action="store_true")
    ap.add_argument("--skip-scan", action="store_true")
    ap.add_argument("--days", type=int, default=400)
    ap.add_argument("--cache", default=str(ROOT / "cache"))
    ap.add_argument("--dump-elements", action="store_true",
                    help="write data/debug/<code>.tsv with the relevant raw facts per filing")
    args = ap.parse_args(argv)

    try:
        client = ed.Edinet(cache_dir=args.cache)
    except ed.EdinetError as e:
        print(f"error: {e}", file=sys.stderr)
        return 2

    universe = json.loads((DATA / "universe.json").read_text(encoding="utf-8"))
    codes = {c: (s, meta) for s, sec in universe["sectors"].items() for c, meta in sec["companies"].items()}

    fpath = DATA / "filings.json"
    state = json.loads(fpath.read_text(encoding="utf-8")) if fpath.exists() else {}
    if not args.skip_scan:
        print(f"scanning EDINET filing lists (up to {args.days} days)…")
        state = ed.scan_filings(client, list(codes), state, max_days=args.days)
        fpath.write_text(json.dumps(state, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
                         encoding="utf-8")
    filings = state.get("filings", {})

    cfg = ps.load_elements()
    print("fetching prices…")
    quotes = px.fetch_all(list(codes))
    dump_dir = DATA / "debug" if args.dump_elements else None
    companies, providers = {}, set()
    for code, (sector, meta) in codes.items():
        print(f"building {code} {meta['name_en']}")
        rec = build_company(code, meta, sector, filings.get(code), client, cfg,
                            quote=quotes.get(code) or {}, dump_dir=dump_dir)
        providers.add(rec.pop("_provider"))
        companies[code] = rec

    prov_names = sorted({p for p in providers if p}) or ["unavailable"]
    out = {
        "generated_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "source_note": "出典：EDINET（金融庁） / Source: EDINET, Financial Services Agency of Japan. "
                       f"Prices: {', '.join(prov_names)}",
        "currency": "JPY",
        "companies": companies,
    }
    (DATA / "comps.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    found = sum(1 for c in companies.values() if c["multiples"]["ev_ebitda"] is not None)
    print(f"wrote data/comps.json: {len(companies)} companies, {found} with EV/EBITDA")
    if args.report:
        print(report(companies))
    return 0


if __name__ == "__main__":
    sys.exit(main())
