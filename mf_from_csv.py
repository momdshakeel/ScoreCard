"""Build the monthly MF holdings snapshot from the supplied CSV and detail file.

Reads mf_source/mf_holdings_3m.csv for combined share quantities and
mf_source/mf_holdings_detail.json.gz for scheme-level holdings, then writes
mf_holdings.json and mf_holdings_v2.json for the browser app. Quantities are
unadjusted for corporate actions.

The detail file has September's percentage change versus August, so the
August baseline used by the existing three-month signal is reconstructed from
that percentage and is approximate near the +/-5% vote boundaries.
"""
import argparse
import csv
import gzip
import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE_DIR = ROOT / "mf_source"
CSV_FILE = "mf_holdings_3m.csv"
DETAIL_FILE = "mf_holdings_detail.json.gz"
SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9&-]*$")
DIGITS_RE = re.compile(r"^\d+$")
MONTHS = {"Jan": 1, "Feb": 2, "Mar": 3, "Apr": 4, "May": 5, "Jun": 6,
          "Jul": 7, "Aug": 8, "Sep": 9, "Oct": 10, "Nov": 11, "Dec": 12}
CSV_COLUMNS = (
    "Symbol", "MF_Data_Month", "MF_Data_Month_2", "MF_Data_Month_3",
    "MF_Shares_M1", "MF_Shares_M2", "MF_Shares_M3",
    "MF_Shares_Chg_M1", "MF_Shares_Chg_M2", "MF_Shares_Chg_%",
    "MF_Shares_Chg_3M", "MF_Shares_3M_Chg_%",
    "MFs_Holders", "MFs_Bought", "MFs_Sold",
)
FUND_COLUMNS = 10

# Scheme names start with the AMC name. Map the observed first tokens (and
# glued NFO names) to one canonical AMC label so variants are grouped.
AMC_BY_TOKEN = {
    "360": "360 ONE",
    "Abakkus": "Abakkus",
    "Aditya": "Aditya Birla Sun Life",
    "AlphaGrep": "AlphaGrep",
    "Altiva": "Altiva",
    "Angel": "Angel One",
    "ANGEL": "Angel One",
    "Arthaya": "Arthaya",
    "Arudha": "Arudha",
    "Axis": "Axis",
    "Bajaj": "Bajaj",
    "Bandhan": "Bandhan",
    "Bank": "Bank of India",
    "Baroda": "Baroda BNP Paribas",
    "BHARAT": "BHARAT 22 ETF",
    "Canara": "Canara Robeco",
    "Capitalmind": "Capitalmind",
    "Choice": "Choice",
    "CPSE": "CPSE ETF",
    "Diviniti": "Diviniti",
    "DSP": "DSP",
    "DynaSIF": "DynaSIF",
    "Edelweiss": "Edelweiss",
    "EdelweissNftyLMc250P813yGSc7030IdRgGr": "Edelweiss",
    "Franklin": "Franklin Templeton",
    "Templeton": "Franklin Templeton",
    "Groww": "Groww",
    "HDFC": "HDFC",
    "HDFCNiftyLMdcp250Pl813yGsc7030IdxRgGr": "HDFC",
    "Helios": "Helios",
    "HSBC": "HSBC",
    "ICICI": "ICICI Prudential",
    "Infinity": "Infinity",
    "Invesco": "Invesco",
    "iSIF": "iSIF",
    "ITI": "ITI",
    "JioBlackRock": "Jio BlackRock",
    "JM": "JM Financial",
    "Kotak": "Kotak",
    "LIC": "LIC MF",
    "Magnum": "Magnum",
    "Mahindra": "Mahindra Manulife",
    "Mirae": "Mirae Asset",
    "MiraeAstNfty200Mom30P813yGS7525IdRgGr": "Mirae Asset",
    "Motilal": "Motilal Oswal",
    "MotilalOswalNftyMc150Pl813yGSc7030IdRgGr": "Motilal Oswal",
    "MSIF": "MSIF",
    "Navi": "Navi",
    "Nippon": "Nippon India",
    "NJ": "NJ",
    "Old": "Old Bridge",
    "Parag": "Parag Parikh",
    "PGIM": "PGIM India",
    "Platinum": "Platinum",
    "Prism": "Prism",
    "qsif": "qsif",
    "Quant": "Quant",
    "quant": "Quant",
    "Quantum": "Quantum",
    "RedHex": "RedHex",
    "Samco": "Samco",
    "Sapphire": "Sapphire",
    "SBI": "SBI",
    "Select": "Select",
    "Shriram": "Shriram",
    "Summit": "Summit",
    "Sundaram": "Sundaram",
    "Tata": "Tata",
    "TataNfty500Mltcp": "Tata",
    "Taurus": "Taurus",
    "The": "The Wealth Company",
    "Titanium": "Titanium",
    "TrustMF": "Trust MF",
    "TRUSTMF": "Trust MF",
    "Unifi": "Unifi",
    "Union": "Union",
    "UTI": "UTI",
    "WhiteOak": "WhiteOak Capital",
    "Whiteoak": "WhiteOak Capital",
    "WSIF": "WSIF",
    "Zerodha": "Zerodha",
    "ZerodhaCASEELSSTxSvrNftyLgMcap250IdxDrGr": "Zerodha",
    "ZerodhaCASENfyLgMcp250Pl813yGSc7030IdDGr": "Zerodha",
}
# Fallback for future scheme names whose first token is glued to the scheme.
AMC_PREFIXES = sorted((
    ("Aditya Birla Sun Life", "Aditya Birla Sun Life"),
    ("Aditya BSL", "Aditya Birla Sun Life"),
    ("Canara Robeco", "Canara Robeco"),
    ("Baroda BNP", "Baroda BNP Paribas"),
    ("Bank of India", "Bank of India"),
    ("Franklin Templeton", "Franklin Templeton"),
    ("Templeton", "Franklin Templeton"),
    ("JioBlackRock", "Jio BlackRock"),
    ("Jio BlackRock", "Jio BlackRock"),
    ("Motilal Oswal", "Motilal Oswal"),
    ("MotilalOswal", "Motilal Oswal"),
    ("Mirae Asset", "Mirae Asset"),
    ("MiraeAst", "Mirae Asset"),
    ("Edelweiss", "Edelweiss"),
    ("HDFC", "HDFC"),
    ("Tata", "Tata"),
    ("ZerodhaCASE", "Zerodha"),
    ("Whiteoak", "WhiteOak Capital"),
    ("WhiteOak", "WhiteOak Capital"),
    ("TrustMF", "Trust MF"),
    ("TRUSTMF", "Trust MF"),
    ("quant", "Quant"),
    ("Quant", "Quant"),
    ("ICICI Pru", "ICICI Prudential"),
    ("Nippon Ind", "Nippon India"),
    ("LIC MF", "LIC MF"),
), key=lambda rule: -len(rule[0]))


def month_key(label):
    """Convert a label such as 'Nov-2026' to '2026-11'."""
    parts = str(label or "").strip().split("-")
    if len(parts) != 2 or parts[0] not in MONTHS or not re.fullmatch(r"\d{4}", parts[1]):
        raise ValueError(f"Invalid month label: {label!r}")
    return f"{parts[1]}-{MONTHS[parts[0]]:02d}"


def shift_month(month, offset):
    year, mon = (int(part) for part in month.split("-"))
    index = year * 12 + mon - 1 + offset
    return f"{index // 12}-{index % 12 + 1:02d}"


def amc_name(fund_name):
    name = str(fund_name or "").strip()
    if not name:
        raise ValueError("Scheme name is empty")
    token = name.split()[0]
    if token in AMC_BY_TOKEN:
        return AMC_BY_TOKEN[token]
    for prefix, amc in AMC_PREFIXES:
        if name.startswith(prefix):
            return amc
    return token


def prior_month_qty(sep_qty, sep_pct):
    """Approximate August holdings from September quantity and change %."""
    if sep_qty == 0:
        # A -100% move means it was held a month earlier. A small non-zero
        # baseline lets the scheme cast a down vote in the existing formula.
        return 1 if sep_pct is not None and sep_pct <= -100 else 0
    if sep_pct is None or sep_pct <= -100:
        return sep_qty
    return max(0, round(sep_qty / (1 + sep_pct / 100)))


def accumulation_signal(pairs):
    """Breadth across schemes, with large jumps excluded as possible corporate actions.

    Kept identical to update_mf_holdings.accumulation_signal so the MF Signal
    column keeps the same meaning and thresholds.
    """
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
    # Give each AMC equal weight so a house with more schemes cannot dominate.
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


def load_csv(path):
    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        fields = reader.fieldnames or []
        missing = [column for column in CSV_COLUMNS if column not in fields]
        if missing:
            raise ValueError("CSV is missing columns: " + ", ".join(missing))
        rows = list(reader)
    if not rows:
        raise ValueError("The CSV contains no stock rows")
    return rows


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, obj):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)


def csv_int(value, column, symbol):
    text = str(value if value is not None else "").strip().replace(",", "")
    if not DIGITS_RE.fullmatch(text):
        raise ValueError(f"{symbol}: invalid {column} value {value!r}")
    return int(text)


def detail_qty(value, symbol, fund):
    text = str(value if value is not None else "").strip().replace(",", "")
    if text in ("", "-"):
        return 0
    if not DIGITS_RE.fullmatch(text):
        raise ValueError(f"{symbol}: invalid quantity {value!r} for {fund!r}")
    return int(text)


def detail_pct(value, symbol, fund):
    text = str(value if value is not None else "").strip().replace(",", "")
    if text in ("", "-", "-%", "%"):
        return None
    if text.endswith("%"):
        text = text[:-1].strip()
    try:
        number = float(text)
    except ValueError:
        raise ValueError(f"{symbol}: invalid percentage {value!r} for {fund!r}") from None
    if not math.isfinite(number):
        raise ValueError(f"{symbol}: invalid percentage {value!r} for {fund!r}")
    return number


def pct_change(current, before):
    return round((current - before) / before * 100, 2) if before else None


def build_amc_holdings(rows, detail):
    """Per-symbol per-AMC monthly holding totals from the detail gz."""
    if not isinstance(detail, dict):
        raise ValueError("Detail file must be an object keyed by symbol")
    out = {}
    for raw in rows:
        symbol = str(raw.get("Symbol", "")).strip()
        if not SYMBOL_RE.fullmatch(symbol) or symbol not in detail:
            continue
        entry = detail[symbol]
        record = entry.get("detail") if isinstance(entry.get("detail"), dict) else entry
        funds = record.get("funds") if isinstance(record, dict) else None
        if not isinstance(funds, list):
            continue
        amcs = {}
        for fund in funds:
            if not isinstance(fund, list) or len(fund) != FUND_COLUMNS:
                continue
            name = str(fund[0]).strip()
            if not name:
                continue
            amc = amc_name(name)
            m1 = detail_qty(fund[3], symbol, name)
            m2 = detail_qty(fund[6], symbol, name)
            m3 = detail_qty(fund[8], symbol, name)
            rec = amcs.setdefault(amc, {"amc": amc, "m1": 0, "m2": 0, "m3": 0, "schemes": 0})
            rec["m1"] += m1
            rec["m2"] += m2
            rec["m3"] += m3
            rec["schemes"] += 1
        rows_out = []
        for rec in amcs.values():
            m1, m2, m3 = rec["m1"], rec["m2"], rec["m3"]
            rec["d1"] = round((m1 - m2) / m2 * 100, 2) if m2 > 0 else (100.0 if m1 > 0 else None)
            rec["d3"] = round((m1 - m3) / m3 * 100, 2) if m3 > 0 else (100.0 if m1 > 0 else None)
            rec["delta3m"] = m1 - m3
            rows_out.append(rec)
        rows_out.sort(key=lambda x: (-x["m1"], -(x["m3"] or 0), x["amc"]))
        out[symbol] = rows_out
    return out


def build_snapshot(rows, detail, universe_size=None):
    if not isinstance(detail, dict):
        raise ValueError("Detail file must be an object keyed by symbol")
    stocks, schemes, amcs, seen = {}, set(), set(), set()
    months = None
    for raw in rows:
        symbol = str(raw.get("Symbol", "")).strip()
        if not SYMBOL_RE.fullmatch(symbol):
            raise ValueError(f"Invalid symbol {symbol!r}")
        if symbol in seen:
            raise ValueError(f"Duplicate symbol {symbol}")
        seen.add(symbol)
        row_months = tuple(month_key(raw[column])
                           for column in ("MF_Data_Month", "MF_Data_Month_2", "MF_Data_Month_3"))
        if (row_months[1] != shift_month(row_months[0], -1) or
                row_months[2] != shift_month(row_months[0], -2)):
            raise ValueError(f"{symbol}: months must be three consecutive months")
        if months is None:
            months = row_months
        elif row_months != months:
            raise ValueError(f"{symbol}: month columns differ from other CSV rows")
        m1 = csv_int(raw["MF_Shares_M1"], "MF_Shares_M1", symbol)
        m2 = csv_int(raw["MF_Shares_M2"], "MF_Shares_M2", symbol)
        m3 = csv_int(raw["MF_Shares_M3"], "MF_Shares_M3", symbol)
        for column in ("MFs_Holders", "MFs_Bought", "MFs_Sold"):
            csv_int(raw[column], column, symbol)
        if symbol not in detail:
            raise ValueError(f"Missing detail for {symbol}")
        entry = detail[symbol]
        if not isinstance(entry, dict):
            raise ValueError(f"{symbol}: detail entry must be an object")
        # The supplied gz wraps each stock as {"summary": ..., "detail": ...};
        # also accept a flattened {"months": ..., "funds": ...} shape.
        record = entry.get("detail") if isinstance(entry.get("detail"), dict) else entry
        if not isinstance(record.get("funds"), list):
            raise ValueError(f"{symbol}: detail must contain a funds list")
        detail_months = record.get("months")
        if detail_months is not None:
            if (not isinstance(detail_months, list) or len(detail_months) < 3 or
                    tuple(month_key(item) for item in detail_months[:3]) != months):
                raise ValueError(f"{symbol}: detail months do not match the CSV")
        pairs, parsed = [], []
        total1 = total2 = total3 = 0
        for fund in record["funds"]:
            if not isinstance(fund, list) or len(fund) != FUND_COLUMNS:
                raise ValueError(f"{symbol}: unexpected scheme row {fund!r}")
            name = str(fund[0]).strip()
            if not name:
                raise ValueError(f"{symbol}: scheme name is empty")
            current = detail_qty(fund[3], symbol, name)
            one = detail_qty(fund[6], symbol, name)
            sep = detail_qty(fund[8], symbol, name)
            sep_pct = detail_pct(fund[9], symbol, name)
            total1 += current
            total2 += one
            total3 += sep
            amc = amc_name(name)
            pairs.append((amc, current, one, prior_month_qty(sep, sep_pct)))
            parsed.append((current, sep))
            schemes.add(name)
            amcs.add(amc)
        if (total1, total2, total3) != (m1, m2, m3):
            raise ValueError(f"{symbol}: detail share totals {total1}/{total2}/{total3} "
                             f"do not match the CSV {m1}/{m2}/{m3}")
        stocks[symbol] = {
            "change1mPct": pct_change(m1, m2),
            "change3mPct": pct_change(m1, m3),
            "delta1m": m1 - m2,
            "delta3m": m1 - m3,
            "increased3m": sum(1 for current, sep in parsed if current > sep),
            "decreased3m": sum(1 for current, sep in parsed if current < sep),
            "currentQty": m1,
            "baseline3mQty": m3,
            "accumulation": accumulation_signal(pairs),
        }
    if not stocks:
        raise ValueError("No stocks to publish")
    month1, _, month3 = months
    scheme_ids = sorted(schemes)
    return {
        "version": 1,
        "signalVersion": 1,
        "asOf": month1,
        "baseline3m": month3,
        "scope": "All-AMC monthly disclosures",
        "sourceMonths": {amc: month1 for amc in sorted(amcs)},
        "schemesExpected": len(scheme_ids),
        "schemesCompared": len(scheme_ids),
        "pendingSchemes": [],
        "schemeIds": scheme_ids,
        "universeMapped": int(universe_size) if universe_size else len(stocks),
        "adjustedForCorporateActions": False,
        "stocks": dict(sorted(stocks.items())),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="Build mf_holdings snapshots from mf_source files")
    parser.add_argument("--source-dir", type=Path, default=SOURCE_DIR)
    parser.add_argument("--out-dir", type=Path, default=ROOT)
    parser.add_argument("--force", action="store_true",
                        help="Allow replacing a snapshot with an older month")
    args = parser.parse_args(argv)
    rows = load_csv(args.source_dir / CSV_FILE)
    with gzip.open(args.source_dir / DETAIL_FILE, "rt", encoding="utf-8") as fh:
        detail = json.load(fh)
    universe_size = None
    universe_path = ROOT / "nse_total.json"
    if universe_path.exists():
        universe = read_json(universe_path)
        if isinstance(universe, list):
            universe_size = len(universe)
    snapshot = build_snapshot(rows, detail, universe_size)
    previous_path = args.out_dir / "mf_holdings.json"
    if previous_path.exists() and not args.force:
        previous = read_json(previous_path)
        if str(previous.get("asOf", "")) > snapshot["asOf"]:
            raise SystemExit(f"Refusing to replace {previous['asOf']} snapshot with older "
                             f"{snapshot['asOf']}; use --force to override")
    write_json(args.out_dir / "mf_holdings.json", snapshot)
    write_json(args.out_dir / "mf_holdings_v2.json", snapshot)
    amc_holdings = {
        "version": 1,
        "asOf": snapshot["asOf"],
        "months": [snapshot["asOf"], shift_month(snapshot["asOf"], -1), snapshot["baseline3m"]],
        "stocks": build_amc_holdings(rows, detail),
    }
    write_json(args.out_dir / "mf_amc_holdings.json", amc_holdings)
    scored = sum(1 for row in snapshot["stocks"].values()
                 if isinstance(row["accumulation"]["score"], (int, float)))
    statuses = {}
    for row in snapshot["stocks"].values():
        status = row["accumulation"]["status"]
        statuses[status] = statuses.get(status, 0) + 1
    print(f"Published {snapshot['asOf']}: {len(snapshot['stocks'])} stocks, "
          f"{len(snapshot['sourceMonths'])} AMCs, {snapshot['schemesCompared']} schemes, "
          f"{scored} scored signals, {len(amc_holdings['stocks'])} AMC-detail stocks")
    print("Statuses: " + ", ".join(f"{name}={count}" for name, count in sorted(statuses.items())))


if __name__ == "__main__":
    main()
