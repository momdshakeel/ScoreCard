"""Build a small, monthly MF holdings snapshot from public AMC workbooks.

The configured PPFAS schemes are a pilot sample. Quantities are unadjusted for
corporate actions. No market value changes are interpreted as buying.
"""
import argparse
import calendar
import csv
import datetime as dt
import io
import json
import math
import re
import time
import urllib.request
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent
ISIN = re.compile(r"^INE[A-Z0-9]{9}$")


def read_json(path, default=None):
    return json.loads(path.read_text(encoding="utf-8-sig")) if path.exists() else default


def write_json(path, obj):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)


def download(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; NSE-MF-Research/1.0)"})
    with urllib.request.urlopen(req, timeout=35) as response:
        data = response.read(20_000_001)
    if len(data) > 20_000_000:
        raise ValueError("Download exceeds size limit")
    return data


def shift_month(month, offset):
    year, m = map(int, month.split("-"))
    if not 1 <= m <= 12:
        raise ValueError("Invalid month")
    n = year * 12 + m - 1 + offset
    return f"{n // 12:04d}-{n % 12 + 1:02d}"


def source_url(template, scheme, month):
    year, m = map(int, month.split("-"))
    return template.format(scheme=scheme, year=year, monthName=calendar.month_name[m],
                           day=calendar.monthrange(year, m)[1])


def parse_universe(data, allowed):
    reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig")))
    result = {}
    for row in reader:
        symbol = (row.get("Symbol") or "").strip().upper()
        isin = (row.get("ISIN Code") or "").strip().upper()
        if symbol in allowed and ISIN.fullmatch(isin):
            result[isin] = symbol
    if len(result) < min(100, len(allowed)) or not result:
        raise ValueError("NSE identifier coverage too low")
    return result


def parse_workbook(data, scheme, month):
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        if scheme not in book.sheetnames:
            raise ValueError("Expected scheme sheet missing")
        sheet = book[scheme]
        year, m = map(int, month.split("-"))
        date_marker = f"{calendar.month_name[m]} {calendar.monthrange(year, m)[1]}, {year}".lower()
        header = None
        date_found = False
        positions = {}
        for i, row in enumerate(sheet.iter_rows(values_only=True)):
            cells = [str(v).strip().lower() if v is not None else "" for v in row]
            if i < 15 and any(date_marker in v for v in cells):
                date_found = True
            if header is None and "isin" in cells and "quantity" in cells:
                header = (cells.index("isin"), cells.index("quantity"))
                continue
            if header is None:
                continue
            a, b = header
            if max(a, b) >= len(row):
                continue
            isin = str(row[a] or "").strip().upper()
            qty = row[b]
            if not ISIN.fullmatch(isin):
                continue
            try:
                qty = float(str(qty).replace(",", ""))
            except (TypeError, ValueError):
                continue
            if math.isfinite(qty) and qty > 0 and qty.is_integer():
                positions[isin] = positions.get(isin, 0) + int(qty)
        if not date_found or header is None or len(positions) < 10:
            raise ValueError("Unrecognized or incomplete dated equity portfolio")
        return positions
    finally:
        book.close()


def build_snapshot(history, mapping, config, month):
    months = [shift_month(month, -i) for i in range(4)]
    schemes = [s["id"] for s in config["schemes"]]
    common = [s for s in schemes if all(m in history.get(s, {}) for m in months)]
    if not common:
        raise ValueError("No schemes have four consecutive verified months")
    stocks = {}
    for isin, symbol in mapping.items():
        quantities = [history[s][m].get(isin, 0) for s in common for m in months]
        if not any(quantities):
            continue
        current = sum(history[s][months[0]].get(isin, 0) for s in common)
        prev1 = sum(history[s][months[1]].get(isin, 0) for s in common)
        prev3 = sum(history[s][months[3]].get(isin, 0) for s in common)
        changes = [history[s][months[0]].get(isin, 0) - history[s][months[3]].get(isin, 0) for s in common]
        def pct(before):
            return round((current - before) / before * 100, 2) if before else None
        stocks[symbol] = {"change1mPct": pct(prev1), "change3mPct": pct(prev3),
                          "delta1m": current - prev1, "delta3m": current - prev3,
                          "increased3m": sum(d > 0 for d in changes),
                          "decreased3m": sum(d < 0 for d in changes),
                          "currentQty": current, "baseline3mQty": prev3}
    return {"version": 1, "asOf": month, "baseline3m": months[3], "scope": config["scope"],
            "schemesExpected": len(schemes), "schemesCompared": len(common),
            "schemeIds": common, "universeMapped": len(mapping), "adjustedForCorporateActions": False,
            "stocks": stocks}


def main():
    parser = argparse.ArgumentParser()
    ist = dt.timezone(dt.timedelta(hours=5, minutes=30))
    now = dt.datetime.now(ist).strftime("%Y-%m")
    parser.add_argument("--month", default=shift_month(now, -1), help="Latest disclosure month, YYYY-MM")
    parser.add_argument("--refresh", action="store_true", help="Download even cached months again")
    args = parser.parse_args()
    shift_month(args.month, 0)
    config = read_json(ROOT / "mf_sources.json")
    allowed = set(read_json(ROOT / "nse_total.json"))
    mapping = parse_universe(download(config["universeUrl"]), allowed)
    history_path = ROOT / "mf_history.json"
    history = read_json(history_path, {})
    months = [shift_month(args.month, -i) for i in range(4)]
    for scheme in config["schemes"]:
        sid = scheme["id"]
        cache = history.setdefault(sid, {})
        for month in months:
            # Recheck the newest disclosure for revisions on each scheduled run.
            if month in cache and month != args.month and not args.refresh:
                continue
            url = source_url(config["urlTemplate"], sid, month)
            try:
                positions = parse_workbook(download(url), sid, month)
                mapped_count = sum(k in mapping for k in positions)
                if mapped_count < 5:
                    raise ValueError("Too few mapped positions")
                cache[month] = positions
                print(f"Verified {sid} {month}: {mapped_count} mapped positions", flush=True)
            except Exception as exc:
                print(f"Unavailable {sid} {month}: {exc}", flush=True)
            time.sleep(0.3)
        # Keep a bounded history for future retries and comparisons.
        keep = {shift_month(args.month, -i) for i in range(15)}
        for old in list(cache):
            if old not in keep:
                del cache[old]
    snapshot = build_snapshot(history, mapping, config, args.month)
    if snapshot["schemesCompared"] != snapshot["schemesExpected"]:
        raise ValueError("Incomplete scheme coverage; previous published data retained")
    if not snapshot["stocks"]:
        raise ValueError("Empty snapshot; previous published data retained")
    previous = read_json(ROOT / "mf_holdings.json", {})
    if previous.get("asOf", "") > args.month:
        raise ValueError("Refusing to replace a newer published snapshot")
    write_json(history_path, history)
    write_json(ROOT / "mf_holdings.json", snapshot)
    print(f"Published {args.month}: {snapshot['schemesCompared']}/{snapshot['schemesExpected']} schemes")


if __name__ == "__main__":
    main()
