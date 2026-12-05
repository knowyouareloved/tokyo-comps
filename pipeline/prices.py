"""Latest close and 52-week range for a TSE code. Yahoo Finance's chart
endpoint first, Stooq's daily CSV as fallback. Fails soft: returns None."""
from __future__ import annotations

import csv
import datetime as dt
import io
import time

import requests

JST = dt.timezone(dt.timedelta(hours=9))
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")


def from_yahoo_json(body: dict) -> dict | None:
    res = (body.get("chart") or {}).get("result") or []
    if not res:
        return None
    r = res[0]
    ts = r.get("timestamp") or []
    q = ((r.get("indicators") or {}).get("quote") or [{}])[0]
    closes, highs, lows = q.get("close") or [], q.get("high") or [], q.get("low") or []
    rows = [(t, c) for t, c in zip(ts, closes) if c is not None]
    if not rows:
        return None
    t, close = rows[-1]
    hi = [h for h in highs if h is not None]
    lo = [x for x in lows if x is not None]
    return {
        "price": float(close),
        "price_date": dt.datetime.fromtimestamp(t, JST).date().isoformat(),
        "high_52w": float(max(hi)) if hi else None,
        "low_52w": float(min(lo)) if lo else None,
        "provider": "Yahoo Finance",
    }


def from_stooq_csv(text: str, today: dt.date | None = None) -> dict | None:
    rows = [r for r in csv.DictReader(io.StringIO(text)) if r.get("Close") not in (None, "", "N/D")]
    if not rows:
        return None
    today = today or dt.date.today()
    cutoff = (today - dt.timedelta(days=365)).isoformat()
    year = [r for r in rows if r["Date"] >= cutoff] or rows[-252:]
    last = rows[-1]
    return {
        "price": float(last["Close"]),
        "price_date": last["Date"],
        "high_52w": max(float(r["High"]) for r in year),
        "low_52w": min(float(r["Low"]) for r in year),
        "provider": "Stooq",
    }


def fetch(code: str, session: requests.Session | None = None, pause: float = 0.5) -> dict | None:
    s = session or requests.Session()
    headers = {"User-Agent": UA}
    try:
        r = s.get(f"https://query1.finance.yahoo.com/v8/finance/chart/{code}.T",
                  params={"range": "1y", "interval": "1d"}, headers=headers, timeout=30)
        if r.status_code == 200:
            out = from_yahoo_json(r.json())
            if out:
                return out
    except (requests.RequestException, ValueError):
        pass
    time.sleep(pause)
    try:
        r = s.get("https://stooq.com/q/d/l/", params={"s": f"{code}.jp", "i": "d"},
                  headers=headers, timeout=30)
        if r.status_code == 200 and r.text.startswith("Date"):
            return from_stooq_csv(r.text)
    except requests.RequestException:
        pass
    return None
