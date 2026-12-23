"""Build a small, monthly MF holdings snapshot from public AMC workbooks.

The configured PPFAS schemes are a pilot sample. Quantities are unadjusted for
corporate actions. No market value changes are interpreted as buying.
"""
import argparse
import calendar
import csv
import datetime as dt
import html
import io
import json
import math
import re
import subprocess
import time
import urllib.request
import urllib.parse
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


def download_sbi(url):
    # curl uses the platform trust store on Windows and verifies TLS normally.
    result = subprocess.run(["curl", "--fail", "--location", "--silent", "--show-error",
                             "--max-time", "45", "--max-filesize", "20000000", url],
                            capture_output=True, timeout=50, check=True)
    return result.stdout


def sbi_url(template, month):
    year, m = map(int, month.split("-"))
    day = calendar.monthrange(year, m)[1]
    suffix = "th" if 10 <= day % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(day % 10, "th")
    return template.format(ordinal=f"{day}{suffix}", monthLower=calendar.month_name[m].lower(), year=year)


def groww_links(page):
    """Read dated monthly workbook links from Groww's public disclosure page."""
    links = {}
    pattern = r'''["']([^"'<> ]+\.xlsx(?:\?[^"'<> ]*)?)["']'''
    for raw in re.findall(pattern, page, re.I):
        url = html.unescape(raw)
        parts = urllib.parse.urlsplit(url)
        if parts.scheme != "https" or parts.hostname != "assets-netstorage.growwmf.in":
            continue
        path = urllib.parse.unquote(parts.path)
        if "/portfolio/" not in path.lower():
            continue
        match = re.search(r"/Monthly Portfolio\s*-\s*([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})\.xlsx$", path, re.I)
        if not match:
            continue
        name, day, year = match.groups()
        month = next((i for i in range(1, 13) if name.lower() in
                      (calendar.month_name[i].lower(), calendar.month_abbr[i].lower())), None)
        if month and int(day) == calendar.monthrange(int(year), month)[1]:
            key = f"{year}-{month:02d}"
            links.setdefault(key, urllib.parse.quote(url, safe=":/%?=&"))
    return links


def parse_groww_workbook(data, schemes, month):
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    result = {}
    year, m = map(int, month.split("-"))
    date_label = f"portfolio as on {calendar.monthrange(year, m)[1]:02d}-{calendar.month_abbr[m]}-{year}".lower()
    wanted = {s["id"]: s["name"] for s in schemes}
    try:
        for sheet in book:
            rows = sheet.iter_rows(max_col=10, values_only=True)
            first = next(rows, ())
            title = str(first[1] or "") if len(first) > 1 else ""
            match = re.match(r"^(IB\d+)\s*-\s*(.+)$", title, re.I)
            if not match or match.group(1).upper() not in wanted:
                continue
            sid = match.group(1).upper()
            if match.group(2).strip().casefold() != wanted[sid].casefold() or sid in result:
                raise ValueError(f"Unexpected Groww scheme name for {sid}")
            dated = False
            header = None
            equity = False
            positions = {}
            for i, row in enumerate(rows):
                cells = [str(v or "").strip().lower() for v in row]
                if i < 12 and any(date_label in c for c in cells):
                    dated = True
                if "isin" in cells and "quantity" in cells:
                    header = (cells.index("isin"), cells.index("quantity"))
                    continue
                if "equity & equity related" in cells:
                    equity = True
                    continue
                if not header or not equity:
                    continue
                a, b = header
                isin = str(row[a] or "").strip().upper()
                if not ISIN.fullmatch(isin):
                    if positions and any(cells):
                        equity = False
                    continue
                try:
                    qty = float(str(row[b]).replace(",", ""))
                except (ValueError, TypeError):
                    continue
                if math.isfinite(qty) and qty > 0 and qty.is_integer():
                    positions[isin] = positions.get(isin, 0) + int(qty)
            if not dated or not header or len(positions) < 10:
                raise ValueError(f"Unrecognized or incomplete Groww portfolio {sid} {month}")
            result[sid] = positions
        if set(result) != set(wanted):
            raise ValueError("Missing Groww scheme sheets")
        return result
    finally:
        book.close()


def parse_sbi_workbook(data, schemes, month):
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    result = {}
    try:
        for scheme in schemes:
            if scheme not in book.sheetnames:
                raise ValueError(f"Missing SBI sheet {scheme}")
            header = None
            dated = False
            equity = False
            positions = {}
            for i, row in enumerate(book[scheme].iter_rows(max_col=10, values_only=True)):
                cells = [str(v or "").strip().lower() for v in row]
                if i < 15 and "portfolio statement as on :" in cells:
                    dates = [v for v in row if isinstance(v, (dt.date, dt.datetime))]
                    dated = any(v.strftime("%Y-%m-%d") == month + "-" +
                                str(calendar.monthrange(*map(int, month.split("-")))[1]) for v in dates)
                if "isin" in cells and "quantity" in cells:
                    header = (cells.index("isin"), cells.index("quantity"))
                    continue
                if "equity shares" in cells:
                    equity = True
                    continue
                if not header or not equity:
                    continue
                a, b = header
                isin = str(row[a] or "").strip().upper()
                if not ISIN.fullmatch(isin):
                    if positions and any(cells):
                        equity = False
                    continue
                try:
                    qty = float(str(row[b]).replace(",", ""))
                except (ValueError, TypeError):
                    continue
                if math.isfinite(qty) and qty > 0 and qty.is_integer():
                    positions[isin] = positions.get(isin, 0) + int(qty)
            if not dated or not header or len(positions) < 10:
                raise ValueError(f"Unrecognized or incomplete SBI portfolio {scheme} {month}")
            result[scheme] = positions
        return result
    finally:
        book.close()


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


def accumulation_signal(pairs):
    """Breadth across schemes, with large jumps excluded as possible corporate actions."""
    votes = {"3m": {}, "1m": {}}
    amc_votes = {}
    flagged = 0
    for amc, current, one, three in pairs:
        if current == one == three == 0:
            continue
        if (three and current / three > 3) or (one and current / one > 3):
            flagged += 1
            continue
        for horizon, old in (("3m", three), ("1m", one)):
            if not current and not old:
                continue
            change = (current - old) / old if old else 1
            vote = 1 if change >= .05 else -1 if change <= -.05 else 0
            votes[horizon].setdefault(amc, []).append(vote)
            if horizon == "3m":
                amc_votes[amc] = amc_votes.get(amc, 0) + vote
    n = sum(len(v) for v in votes["3m"].values())
    positive_amcs = sum(v > 0 for v in amc_votes.values())
    result = {"participatingSchemes": n, "participatingAmcs": len(amc_votes),
              "positiveAmcs": positive_amcs, "flaggedSchemes": flagged,
              "score": None, "status": "Limited coverage"}
    if n < 3 or len(amc_votes) < 2 or not votes["1m"]:
        return result
    # Give each AMC equal weight so a house with more selected schemes cannot dominate.
    def breadth(horizon):
        groups = votes[horizon].values()
        return sum(sum(group) / len(group) for group in groups) / len(votes[horizon])
    breadth3 = breadth("3m")
    breadth1 = breadth("1m")
    score = round(50 + 50 * (.7 * breadth3 + .3 * breadth1))
    status = ("Broad accumulation" if score >= 70 and positive_amcs >= 2 and breadth1 >= 0
              else "Distribution" if score <= 30 else "Mixed")
    result.update(score=score, status=status)
    return result


def build_snapshot(history, mapping, config, month, sbi_month=None, groww_month=None, extra_months=None):
    schemes = [s["id"] for s in config["schemes"]]
    sbi_ids = ["SBI:" + s["id"] for s in config.get("sbi", {}).get("schemes", [])] if sbi_month else []
    groww_ids = ["GROWW:" + s["id"] for s in config.get("groww", {}).get("schemes", [])] if groww_month else []
    schemes += sbi_ids + groww_ids
    scheme_months = {s: sbi_month if s in sbi_ids else groww_month if s in groww_ids else month for s in schemes}
    scheme_amcs = {s: "SBI" if s in sbi_ids else "Groww" if s in groww_ids else "PPFAS" for s in schemes}
    extra_months = extra_months or {}
    extra_ids = []
    for amc, latest in extra_months.items():
        for sid in config["additional"][amc]["schemes"]:
            key = f"{amc}:{sid}"
            extra_ids.append(key)
            schemes.append(key)
            scheme_months[key] = latest
            scheme_amcs[key] = amc
    common = [s for s in schemes if all(shift_month(scheme_months[s], -i) in history.get(s, {}) for i in range(4))]
    if not common:
        raise ValueError("No schemes have four consecutive verified months")
    stocks = {}
    for isin, symbol in mapping.items():
        quantities = [history[s][shift_month(scheme_months[s], -i)].get(isin, 0) for s in common for i in range(4)]
        if not any(quantities):
            continue
        pairs = [(scheme_amcs[s], *[history[s][shift_month(scheme_months[s], -i)].get(isin, 0)
                  for i in (0, 1, 3)]) for s in common]
        current = sum(p[1] for p in pairs)
        prev1 = sum(p[2] for p in pairs)
        prev3 = sum(p[3] for p in pairs)
        changes = [p[1] - p[3] for p in pairs]
        def pct(before):
            return round((current - before) / before * 100, 2) if before else None
        stocks[symbol] = {"change1mPct": pct(prev1), "change3mPct": pct(prev3),
                          "delta1m": current - prev1, "delta3m": current - prev3,
                          "increased3m": sum(d > 0 for d in changes),
                          "decreased3m": sum(d < 0 for d in changes),
                          "currentQty": current, "baseline3mQty": prev3,
                          "accumulation": accumulation_signal(pairs)}
    return {"version": 1, "signalVersion": 1, "asOf": max(scheme_months.values()), "baseline3m": shift_month(month, -3), "scope": config["scope"],
            "sourceMonths": {"PPFAS": month, **({"SBI": sbi_month} if sbi_month else {}),
                             **({"Groww": groww_month} if groww_month else {}), **extra_months},
            "schemesExpected": len(schemes), "schemesCompared": len(common),
            "pendingSchemes": [s for s in extra_ids if s not in common],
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
    config["additional"] = read_json(ROOT / "mf_amcs_extra.json", {})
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
    sbi_month = None
    if config.get("sbi"):
        sbi = config["sbi"]
        ids = [s["id"] for s in sbi["schemes"]]
        for candidate in (args.month, shift_month(args.month, -1)):
            try:
                data = download_sbi(sbi_url(sbi["urlTemplate"], candidate))
                latest = parse_sbi_workbook(data, ids, candidate)
                sbi_month = candidate
                break
            except Exception as exc:
                print(f"SBI {candidate} unavailable: {exc}", flush=True)
        if not sbi_month:
            raise ValueError("No recent verified SBI workbook; previous snapshot retained")
        for sid in ids:
            history.setdefault("SBI:" + sid, {})[sbi_month] = latest[sid]
        for i in range(1, 4):
            month = shift_month(sbi_month, -i)
            if not args.refresh and all(month in history["SBI:" + sid] for sid in ids):
                continue
            positions = parse_sbi_workbook(download_sbi(sbi_url(sbi["urlTemplate"], month)), ids, month)
            for sid in ids:
                history["SBI:" + sid][month] = positions[sid]
            time.sleep(0.3)
        for sid in ids:
            cache = history["SBI:" + sid]
            for old in list(cache):
                if old not in {shift_month(sbi_month, -i) for i in range(15)}:
                    del cache[old]
        print(f"Verified SBI {sbi_month}: {len(ids)} selected schemes", flush=True)
    groww_month = None
    if config.get("groww"):
        groww = config["groww"]
        links = groww_links(download(groww["pageUrl"]).decode("utf-8"))
        for candidate in (args.month, shift_month(args.month, -1)):
            if candidate in links:
                groww_month = candidate
                break
        if not groww_month:
            raise ValueError("No recent Groww monthly disclosure link; previous snapshot retained")
        for i in range(4):
            month = shift_month(groww_month, -i)
            ids = [s["id"] for s in groww["schemes"]]
            if i and not args.refresh and all(month in history.get("GROWW:" + sid, {}) for sid in ids):
                continue
            if month not in links:
                raise ValueError(f"Missing official Groww workbook link for {month}")
            positions = parse_groww_workbook(download(links[month]), groww["schemes"], month)
            for sid in ids:
                history.setdefault("GROWW:" + sid, {})[month] = positions[sid]
            time.sleep(0.3)
        for sid in ids:
            cache = history["GROWW:" + sid]
            for old in list(cache):
                if old not in {shift_month(groww_month, -i) for i in range(15)}:
                    del cache[old]
        print(f"Verified Groww {groww_month}: {len(ids)} selected schemes", flush=True)
    from mf_additional import update_additional
    extra_months = update_additional(config["additional"], history, args.month, args.refresh)
    snapshot = build_snapshot(history, mapping, config, args.month, sbi_month, groww_month, extra_months)
    base_ids = ({s["id"] for s in config["schemes"]}
                | {"SBI:" + s["id"] for s in config.get("sbi", {}).get("schemes", [])}
                | {"GROWW:" + s["id"] for s in config.get("groww", {}).get("schemes", [])})
    if not base_ids.issubset(snapshot["schemeIds"]):
        raise ValueError("Incomplete scheme coverage; previous published data retained")
    if not snapshot["stocks"]:
        raise ValueError("Empty snapshot; previous published data retained")
    previous = read_json(ROOT / "mf_holdings.json", {})
    if not set(previous.get("schemeIds", [])).issubset(snapshot["schemeIds"]):
        raise ValueError("Refusing to drop previously covered schemes")
    if previous.get("asOf", "") > args.month:
        raise ValueError("Refusing to replace a newer published snapshot")
    for amc, month in previous.get("sourceMonths", {}).items():
        if snapshot["sourceMonths"].get(amc, "") < month:
            raise ValueError(f"Refusing to regress {amc} disclosure date")
    write_json(history_path, history)
    write_json(ROOT / "mf_holdings.json", snapshot)
    write_json(ROOT / "mf_holdings_v2.json", snapshot)
    print(f"Published {args.month}: {snapshot['schemesCompared']}/{snapshot['schemesExpected']} schemes")


if __name__ == "__main__":
    main()
