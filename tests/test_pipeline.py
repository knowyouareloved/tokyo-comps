"""Pipeline tests. All inputs are SYNTHETIC fixtures (tests/fixtures/); no network."""
import datetime as dt
import io
import json
import zipfile
from pathlib import Path

import pytest

from pipeline import build, edinet as ed, parse as ps, prices as px

FX = Path(__file__).parent / "fixtures"


def zip_of(*names):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for n in names:
            zf.writestr(f"XBRL_TO_CSV/{n.replace('SYNTHETIC_', '')}", (FX / n).read_bytes())
        zf.writestr("XBRL_TO_CSV/jpaud-aar-cn-001_SYNTHETIC.csv",
                    "要素ID\tコンテキストID\t単位\t値\njppfs_cor:NetSales\tCurrentYearDuration\t円\t1\n".encode("utf-16"))
    return buf.getvalue()


@pytest.fixture(scope="module")
def jgaap():
    return ps.parse_zip(zip_of("SYNTHETIC_jgaap_jpcrp.csv"))


@pytest.fixture(scope="module")
def ifrs():
    return ps.parse_zip(zip_of("SYNTHETIC_ifrs_jpcrp.csv"))


# -- parsing -----------------------------------------------------------------
def test_jgaap_current_year_consolidated_values(jgaap):
    f = jgaap.financials
    assert jgaap.accounting == "JGAAP"
    assert jgaap.fiscal_year_end == "2026-03-31"
    assert f["revenue"] == 1_000_000_000          # not prior year, not parent-only, not the audit CSV
    assert f["operating_income"] == 100_000_000
    assert f["d_and_a"] == 50_000_000
    assert f["ebitda"] == 150_000_000
    assert f["net_income"] == 60_000_000
    assert f["cash"] == 200_000_000
    assert jgaap.provenance["revenue"] == "jppfs_cor:NetSales"


def test_jgaap_equity_is_derived(jgaap):
    assert jgaap.financials["total_equity"] == 800_000_000 - 30_000_000 - 10_000_000
    assert "NetAssets" in jgaap.provenance["total_equity"]


def test_debt_sum_takes_first_alias_and_skips_dashes(jgaap):
    # ShortTermBorrowings (40m) wins over the old ShortTermLoansPayable alias;
    # current bonds 10m + bonds 100m + long-term borrowings 50m; lease is "－"
    assert jgaap.financials["total_debt"] == 200_000_000
    assert "ShortTermLoansPayable" not in jgaap.provenance["total_debt"]


def test_shares_outstanding_uses_member_fallback(jgaap):
    assert jgaap.financials["shares_outstanding"] == 1_000_000 - 50_000
    assert jgaap.financials["non_controlling_interests"] == 30_000_000


def test_ifrs_units_negatives_and_missing(ifrs):
    f = ifrs.financials
    assert ifrs.accounting == "IFRS"
    assert f["revenue"] == 5_000_000_000           # 百万円 scaled to yen
    assert f["net_income"] == -100_000_000         # △ means negative
    assert f["total_debt"] == 1_100_000_000        # CL + NCL borrowings + lease
    assert f["d_and_a"] is None and f["ebitda"] is None
    assert "d_and_a_missing" in ifrs.flags
    assert "treasury_shares_missing" in ifrs.flags
    assert f["shares_outstanding"] == 2_000_000


def test_missing_everything_degrades():
    p = ps.parse_facts([])
    assert all(v is None for k, v in p.financials.items() if k != "non_controlling_interests")
    assert {"debt_missing", "shares_missing", "nci_assumed_zero", "revenue_missing"} <= set(p.flags)


def test_accounting_detected_from_prefix_without_dei():
    facts = [ps.Fact("jpigp_cor:RevenueIFRS", "CurrentYearDuration", "円", "1")]
    assert ps.detect_accounting(ps.FactIndex(facts), ps.load_elements()) == "IFRS"


# -- market maths ---------------------------------------------------------------
def test_ev_and_multiples(jgaap):
    m, mult, flags = build.compute_market(jgaap.financials, {"price": 1000.0, "price_date": "2026-12-01",
                                                             "high_52w": 1200.0, "low_52w": 800.0})
    assert m["market_cap"] == 950_000_000
    assert m["enterprise_value"] == 950_000_000 + 200_000_000 + 30_000_000 - 200_000_000
    assert mult["ev_sales"] == pytest.approx(0.98)
    assert mult["ev_ebitda"] == pytest.approx(980 / 150, rel=1e-4)
    assert mult["pe"] == pytest.approx(950 / 60, rel=1e-4)
    assert mult["pb"] == pytest.approx(950 / 760, rel=1e-4)
    assert flags == []


def test_null_rules(ifrs):
    m, mult, _ = build.compute_market(ifrs.financials, {"price": 1000.0})
    assert mult["ev_ebitda"] is None      # EBITDA missing
    assert mult["pe"] is None             # negative earnings
    assert mult["pb"] == pytest.approx(2e9 / 3e9, rel=1e-4)


def test_no_price():
    m, mult, flags = build.compute_market({"shares_outstanding": 10, "total_debt": 1, "cash": 1}, None)
    assert "price_missing" in flags and m["market_cap"] is None
    assert all(v is None for v in mult.values())


def test_build_company_shape():
    class FakeClient:
        key = "SECRET"
        def csv_zip(self, doc_id):
            return zip_of("SYNTHETIC_jgaap_jpcrp.csv")
    rec = build.build_company("7203", {"name_en": "X", "name_ja": "X"}, "autos",
                              {"doc_id": "S1", "edinet_code": "E1", "filing_date": "2026-06-18",
                               "period_end": "2026-03-31"},
                              FakeClient(), ps.load_elements(),
                              quote_fn=lambda c: {"price": 1000.0, "provider": "Test"})
    assert set(rec) >= {"code", "name_en", "name_ja", "sector", "edinet_code", "doc_id", "filing_date",
                        "fiscal_year_end", "accounting", "units", "financials", "market", "multiples",
                        "flags", "provenance"}
    assert list(rec["financials"]) == build.FIN_KEYS
    assert rec["multiples"]["ev_ebitda"] is not None


# -- prices ---------------------------------------------------------------------
def test_yahoo_parse():
    q = px.from_yahoo_json(json.loads((FX / "SYNTHETIC_yahoo_chart.json").read_text()))
    assert q["price"] == 110.0 and q["high_52w"] == 120.0 and q["low_52w"] == 90.0
    assert q["price_date"] == "2025-12-03"   # 15:00 JST close


def test_stooq_parse():
    text = "Date,Open,High,Low,Close,Volume\n2026-11-30,1,12,8,10,5\n2026-12-01,1,15,9,11,5\n"
    q = px.from_stooq_csv(text, today=dt.date(2026, 12, 2))
    assert q == {"price": 11.0, "price_date": "2026-12-01", "high_52w": 15.0, "low_52w": 8.0,
                 "provider": "Stooq"}


# -- EDINET client ----------------------------------------------------------------
def test_key_required(monkeypatch):
    monkeypatch.delenv("EDINET_API_KEY", raising=False)
    with pytest.raises(ed.EdinetError, match="EDINET_API_KEY"):
        ed.Edinet()


def test_key_redacted_in_errors(monkeypatch, tmp_path):
    class Resp:
        status_code = 500
    class Sess:
        def get(self, url, params=None, timeout=None):
            return Resp()
    monkeypatch.setattr(ed.time, "sleep", lambda s: None)
    c = ed.Edinet(key="TOPSECRET123", cache_dir=tmp_path, session=Sess(), retries=2, min_interval=0)
    with pytest.raises(ed.EdinetError) as e:
        c.documents(dt.date(2026, 6, 18))
    assert "TOPSECRET123" not in str(e.value)
    assert ed.redact("https://x?a=1&Subscription-Key=abc&b=2") == "https://x?a=1&Subscription-Key=***&b=2"


class ScanClient(ed.Edinet):
    def __init__(self, today, tmp):
        super().__init__(key="k", cache_dir=tmp, today=today)
        self.calls = []
        self.page = json.loads((FX / "SYNTHETIC_documents.json").read_text())["results"]

    def documents(self, date):
        self.calls.append(date)
        return self.page if date == dt.date(2026, 6, 18) else []


def test_scan_finds_annual_report_and_is_incremental(tmp_path):
    c = ScanClient(dt.date(2026, 7, 1), tmp_path)
    state = ed.scan_filings(c, ["7203", "6758"], {}, max_days=20, log=lambda *a: None)
    f = state["filings"]["7203"]
    assert f["doc_id"] == "S100SYN1" and f["doc_type"] == "120" and f["filing_date"] == "2026-06-18"
    assert "6758" not in state["filings"]
    assert len(c.calls) == 21 and state["scanned_through"] == "2026-07-01"

    c2 = ScanClient(dt.date(2026, 7, 5), tmp_path)
    ed.scan_filings(c2, ["7203"], state, max_days=20, log=lambda *a: None)
    assert c2.calls[0] == dt.date(2026, 6, 30)   # re-checks 1 day back, not the whole window
    assert len(c2.calls) == 6
    assert state["filings"]["7203"]["doc_id"] == "S100SYN1"


def test_original_beats_amendment_for_same_period():
    orig = {"doc_type": "120", "filing_date": "2026-06-18", "period_end": "2026-03-31"}
    amend = {"doc_type": "130", "filing_date": "2026-08-01", "period_end": "2026-03-31"}
    nxt = {"doc_type": "130", "filing_date": "2027-07-01", "period_end": "2027-03-31"}
    assert not ed._is_better(amend, orig)
    assert ed._is_better(orig, amend)
    assert ed._is_better(nxt, orig)


def test_documents_cache(tmp_path):
    class Resp:
        status_code = 200
        def json(self):
            return {"metadata": {"status": "200"}, "results": [{"docID": "A"}]}
    class Sess:
        n = 0
        def get(self, url, params=None, timeout=None):
            Sess.n += 1
            assert params["Subscription-Key"] == "k"
            return Resp()
    c = ed.Edinet(key="k", cache_dir=tmp_path, session=Sess(), min_interval=0, today=dt.date(2026, 7, 1))
    c.documents(dt.date(2026, 6, 1)); c.documents(dt.date(2026, 6, 1))
    assert Sess.n == 1                      # old day served from cache
    c.documents(dt.date(2026, 7, 1)); c.documents(dt.date(2026, 7, 1))
    assert Sess.n == 3                      # today's list is never cached
