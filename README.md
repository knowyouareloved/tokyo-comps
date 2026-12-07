# tokyo comps 東京コンプス

**Trading comparables and a football-field valuation for Japanese listed companies, built straight from EDINET filings.**

Pick a Tokyo-listed company, choose its peers, and see where it trades against them on EV/Sales, EV/EBITDA, P/E and P/B, plus the share price each peer multiple implies. In English or Japanese.

🔗 **Live:** https://hiroyukisen.com/tokyo-comps/

## Why I built it

Comps are the first thing an analyst builds on a deal, and for Japanese companies the source of truth is EDINET, the Financial Services Agency's filing system (Japan's EDGAR). Most comps tools are paywalled and English-only. I wanted to see how far a student could get with public filings, a bit of Python and careful definitions, and to make every number traceable back to the exact line of the annual report it came from.

## How it works

```
EDINET API v2 ──► find latest 有価証券報告書 per company ──► XBRL→CSV (UTF-16 TSV)
                                                                   │
price feed ──► latest close + 52-week range                        ▼
        │                                          parse.py: pick consolidated,
        └──────────────► build.py ◄──────────────  current-year values by XBRL element
                           │                        (JGAAP / IFRS / US GAAP fallbacks)
                           ▼
                    data/comps.json ──► static site: comps table + football field
```

- **Monthly refresh.** A GitHub Actions workflow runs the pipeline on the 3rd of every month (or on demand), scanning only the days since the last run, and commits the new `data/comps.json`. The site itself is static and has no backend.
- **Traceable numbers.** Every figure in `comps.json` records the XBRL element ID it came from (`provenance`), and anything estimated or missing is flagged and shown as `n/m` with the reason.
- **Three accounting standards.** Element mappings live in `pipeline/elements.yaml` with ordered fallbacks for Japanese GAAP, IFRS and US GAAP filers.

## Definitions

| | |
|---|---|
| Enterprise value | market cap + total debt + non-controlling interests − cash |
| Total debt | short- and long-term borrowings, bonds, commercial paper, and lease liabilities (leases included for every standard so EV and EBITDA match) |
| EBITDA | operating income + depreciation & amortisation (cash-flow statement) |
| P/E, P/B | on profit and equity attributable to owners of the parent |
| Implied price | peer multiple × target metric, bridged from EV to equity for EV multiples, divided by shares outstanding (issued less treasury) |
| Range | 25th–75th percentile of peers, median marked; linear interpolation |

**Why no banks or insurers:** their debt is raw material, not financing, so enterprise-value multiples don't describe them. They're valued on P/B against ROE instead.

**Read with care:** automakers and trading houses carry large captive-finance and trading balance sheets, which inflate "debt" and therefore EV. The maths is right, but their EV multiples are not comparable to an industrial company's, which is exactly the kind of judgment a real comps exercise has to make.

**Limitations:** trailing annual figures only (no forecasts or calendarisation), fiscal year-ends differ (most March, retail often February or August), and line items aren't perfectly comparable across standards.

## Coverage

24 companies across autos, trading houses, electronics, telecom and retail (`data/universe.json`). Adding a company is one line.

To add one, put its TSE code under a sector in `data/universe.json`:

```json
"7203": {"name_en": "Toyota Motor", "name_ja": "トヨタ自動車"}
```

Codes are 4 characters. Most are digits, but since 2024 new listings can get alphanumeric codes such as `509A`, so treat codes as strings, never numbers. The pipeline adds the trailing `0` that EDINET uses itself (`7203` → `72030`, `509A` → `509A0`), and a malformed code fails the tests and the EDINET scan instead of being skipped silently.

Every company has its own link: `#` plus its code, e.g. [hiroyukisen.com/tokyo-comps/#7203](https://hiroyukisen.com/tokyo-comps/#7203). Codes are case-insensitive.

## Run it yourself

```bash
pip install -r requirements.txt
export EDINET_API_KEY=...        # free from https://api.edinet-fsa.go.jp/
python -m pipeline.build --report
python3 -m http.server 8000      # open http://localhost:8000
```

Tests (synthetic fixtures only, no network):

```bash
pytest
node --test tests/*.test.mjs
```

## Data and credits

出典：EDINET（金融庁）. Source: EDINET, Financial Services Agency of Japan, used under the Public Data License (PDL) 1.0. Processed by this project. Prices from a public quote feed, noted in `comps.json`.

For education only. Not investment advice.

Built by Hiroyuki Sen · [github.com/knowyouareloved](https://github.com/knowyouareloved) · [hiroyukisen.com](https://hiroyukisen.com)
