"""Official monthly AMC adapters. Only verified, dated equity quantities are retained."""
import calendar
import datetime as dt
import io
import json
import math
import re
import time
import urllib.parse
import urllib.request
import uuid
import zipfile

import openpyxl

ISIN = re.compile(r"^INE[A-Z0-9]{9}$")


def request(url, body=None, headers=None, limit=90_000_000):
    req = urllib.request.Request(url, data=body, headers={"User-Agent": "Mozilla/5.0", **(headers or {})})
    with urllib.request.urlopen(req, timeout=90) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("AMC response exceeds size limit")
    return data


def normal(text):
    return re.sub(r"[^a-z0-9]", "", str(text).lower())


def month_shift(month, offset):
    y, m = map(int, month.split("-"))
    n = y * 12 + m - 1 + offset
    return f"{n // 12:04d}-{n % 12 + 1:02d}"


def safe_zip(data):
    z = zipfile.ZipFile(io.BytesIO(data))
    infos = z.infolist()
    if len(infos) > 1500 or sum(i.file_size for i in infos) > 400_000_000 or any(i.file_size > 40_000_000 for i in infos):
        z.close()
        raise ValueError("Unexpected AMC archive size")
    return z


def add_position(positions, isin, quantity):
    if not ISIN.fullmatch(isin):
        return
    try:
        qty = float(str(quantity).replace(",", ""))
    except (ValueError, TypeError):
        return
    if math.isfinite(qty) and qty > 0 and qty.is_integer():
        positions[isin] = positions.get(isin, 0) + int(qty)


def date_present(rows, month):
    y, m = map(int, month.split("-"))
    day = calendar.monthrange(y, m)[1]
    date = dt.date(y, m, day)
    formats = ("%d-%b-%Y", "%b %d,%Y", "%b %d, %Y", "%d/%m/%Y", "%d-%b-%y", "%d %b %Y", "%B %d, %Y", "%d-%m-%y")
    labels = [date.strftime(fmt).lower() for fmt in formats]
    return any(any(label in str(cell).lower() for label in labels) for row in rows[:15] for cell in row if cell is not None)


def parse_equity_file(data, month, expected_name):
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        return parse_equity_sheet(book.worksheets[0], month, expected_name)
    finally:
        book.close()


def parse_equity_sheet(sheet, month, expected_name):
    try:
        rows = sheet.iter_rows(max_col=12, values_only=True)
        first = [next(rows, ()) for _ in range(15)]
        if not date_present(first, month) or not any(normal(expected_name) in normal(c) for r in first for c in r if c):
            raise ValueError(f"Unverified title or date: {expected_name} {month}")
        header, equity, listed, positions = None, False, False, {}
        from itertools import chain
        for row in chain(first, rows):
            cells = [str(c or "").strip().lower() for c in row]
            isin_header = next((i for i, c in enumerate(cells) if c in ("isin", "isin code")), None)
            if isin_header is not None and "quantity" in cells:
                header = (isin_header, cells.index("quantity"))
                continue
            if any(c.startswith("equity & equity related") or c.startswith("equity and equity related") for c in cells):
                equity = True
                continue
            if equity and any("listed" in c and "stock exchanges" in c and "unlisted" not in c for c in cells):
                listed = True
                continue
            if not header or not listed:
                continue
            a, b = header
            isin = str(row[a] or "").strip().upper()
            if ISIN.fullmatch(isin):
                add_position(positions, isin, row[b])
            elif positions and any(c and c not in ("|", "-") for c in cells):
                listed = False
        if not header or len(positions) < 5:
            raise ValueError(f"Incomplete equity holdings: {expected_name} {month}")
        return positions
    except (IndexError, TypeError) as exc:
        raise ValueError(f"Invalid equity sheet: {expected_name} {month}") from exc


def uti_index(month):
    y, m = map(int, month.split("-"))
    url = f"https://www.utimf.com/api/get-consolidate-portfolio-disclosure?year={y}&month={calendar.month_name[m]}"
    rows = json.loads(request(url))["rows"]
    matches = [r for r in rows if r.get("category") == "Consolidate portfolio disclosure"
               and normal(r.get("name")) == normal(f"Consolidated Portfolio {calendar.month_name[m]} {y}")]
    if len(matches) != 1:
        raise ValueError(f"UTI monthly archive not found: {month}")
    url = matches[0].get("doc") or matches[0].get("url")
    p = urllib.parse.urlsplit(url)
    if p.scheme != "https" or p.hostname != "d3ce1o48hc5oli.cloudfront.net":
        raise ValueError("Unexpected UTI archive host")
    return url


def parse_uti(data, schemes, month):
    with safe_zip(data) as z:
        files = [n for n in z.namelist() if re.search(r"(?i)sebi exposure as on .*\.xlsx$", n)]
        if len(files) != 1:
            raise ValueError("UTI SEBI exposure workbook missing")
        book = openpyxl.load_workbook(io.BytesIO(z.read(files[0])), read_only=True, data_only=True)
        result, sid, dated, header, positions, name_ok = {}, None, False, None, {}, False
        y, m = map(int, month.split("-"))
        date_label = f"{calendar.monthrange(y, m)[1]:02d}/{m:02d}/{y}"
        try:
            for row in book.active.iter_rows(max_col=10, values_only=True):
                text = str(row[0] or "").strip()
                start = re.fullmatch(r"SCHEME CODE(\d+)STARTS", text, re.I)
                end = re.fullmatch(r"SCHEME CODE(\d+)ENDS", text, re.I)
                if start:
                    sid = start.group(1) if start.group(1) in schemes else None
                    dated, header, positions, name_ok = False, None, {}, False
                    continue
                if not sid:
                    continue
                if end:
                    if end.group(1) != sid or not dated or not header or not name_ok or len(positions) < 5:
                        raise ValueError(f"Unverified UTI scheme {sid} {month}")
                    result[sid] = positions
                    sid = None
                    continue
                if text.upper().startswith("SCHEME:"):
                    name_ok = normal(text.split(":", 1)[1]) == normal(schemes[sid])
                if "PORTFOLIO DISCLOSURE AS OF" in text.upper() and date_label in text:
                    dated = True
                cells = [str(c or "").strip().lower() for c in row]
                if "isin" in cells and "quantity" in cells:
                    header = (cells.index("isin"), cells.index("quantity"))
                if header and text.upper().startswith("EQ -"):
                    a, b = header
                    add_position(positions, str(row[a] or "").strip().upper(), row[b])
            return result
        finally:
            book.close()


def hdfc_index(month):
    y, m = map(int, month.split("-"))
    body = "".join(f'--MFBOUNDARY\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'
                   for k, v in (("year", y), ("type", "monthly"), ("month", m))) + "--MFBOUNDARY--\r\n"
    data = json.loads(request("https://cms.hdfcfund.com/en/hdfc/api/v2/disclosures/monthfortportfolio", body.encode(),
                              {"Content-Type": "multipart/form-data; boundary=MFBOUNDARY", "Origin": "https://www.hdfcfund.com",
                               "Referer": "https://www.hdfcfund.com/"}))
    result = {}
    for row in data["data"]["files"]:
        title = str(row.get("title") or "")
        match = re.fullmatch(r"Monthly (.+) - (\d{1,2}) ([A-Za-z]+) (\d{4})(?:_\d+)?\.xlsx", title, re.I)
        if not match:
            continue
        name, day, mon, year = match.groups()
        if f"{year}-{calendar.month_name[m].lower()}" != f"{y}-{mon.lower()}" or int(day) != calendar.monthrange(y, m)[1]:
            continue
        url = (row.get("file") or {}).get("url", "")
        p = urllib.parse.urlsplit(url)
        if p.scheme == "https" and p.hostname == "files.hdfcfund.com":
            result[normal(name)] = url
    return result


def icici_index():
    payload = {"categoryId": "26a073d7-08d2-4a95-95fa-f83a4ee51e40", "schemeCategory": "", "userType": "Investor",
               "fileType": "All", "page": "1", "size": "500", "filter": [], "categoryName": "OTHERS"}
    data = json.loads(request("https://apps.digital.icicipruamc.com/nms/v1/downloads/files", json.dumps(payload).encode(),
                              {"Content-Type": "application/json", "Origin": "https://www.icicipruamc.com",
                               "Referer": "https://www.icicipruamc.com/", "env": "api", "requestAPIId": str(uuid.uuid4())}))
    page = data["success"]["data"]
    if page.get("isNext"):
        raise ValueError("ICICI index pagination changed")
    result = {}
    for row in page["files"]:
        title = str((row.get("title") or {}).get("text") or "")
        match = re.fullmatch(r"Monthly Portfolio Disclosure ([A-Za-z]+) (\d{4})", title, re.I)
        if not match or row.get("categoryName") != "Monthly Portfolio Disclosures":
            continue
        mon, year = match.groups()
        m = next((i for i in range(1, 13) if calendar.month_name[i].lower() == mon.lower()), None)
        path = str(row.get("url") or "")
        if m and path.startswith("/downloads/Files/Monthly Portfolio Disclosures/"):
            result[f"{year}-{m:02d}"] = "https://www.icicipruamc.com" + urllib.parse.quote(
                path.replace("/downloads/", "/blob/downloads/", 1), safe="/%._-()")
    return result


def consolidated_index(adapter):
    if adapter == "tata_book":
        page = request("https://www.tatamutualfund.com/schemes-related/portfolio").decode(errors="replace").replace(r'\"', '"')
        result = {}
        for title, url in re.findall(r'"field_document_title":"(Portfolio as on [^"]+)","field_media_document":"([^"]+)"', page):
            match = re.fullmatch(r"Portfolio as on (\d{1,2})(?:st|nd|rd|th) ([A-Za-z]+), (\d{4})", title.strip(), re.I)
            host = urllib.parse.urlsplit(url)
            if not match or host.scheme != "https" or host.hostname != "www.tatamutualfund.com" or not url.lower().endswith(".xlsx"):
                continue
            day, mon, year = match.groups()
            m = next((i for i in range(1, 13) if calendar.month_name[i].lower() == mon.lower()), None)
            if m and int(day) == calendar.monthrange(int(year), m)[1]:
                result[f"{year}-{m:02d}"] = url
        return result
    if adapter == "dsp_book":
        page = request("https://www.dspim.com/mandatory-disclosures/portfolio-disclosures").decode(errors="replace")
        result = {}
        for url, label in re.findall(
            r'<a\s+href="(https://www\.dspim\.com/media/pages/mandatory-disclosures/portfolio-disclosures/[^"]+\.zip)"[^>]*>\s*Portfolio Details as on\s+([^<]+)</a>',
            page, re.I
        ):
            try:
                date = dt.datetime.strptime(" ".join(label.split()), "%B %d, %Y").date()
            except ValueError:
                continue
            if date.day == calendar.monthrange(date.year, date.month)[1]:
                result[date.strftime("%Y-%m")] = url
        return result
    page = request("https://www.quantumamc.com/portfolio/combined/-1/1/0/0").decode(errors="replace")
    result = {}
    for url, month, year in re.findall(
        r"GTMcodeforxml\(\s*'(https://www\.quantumamc\.com/FileCDN/FactSheet/[a-f0-9\-]+\.xlsx)'\s*,\s*'[^']*'\s*,\s*'([A-Za-z]+) (\d{4}) - All Funds'",
        page, re.I
    ):
        m = next((i for i in range(1, 13) if calendar.month_name[i].lower() == month.lower()), None)
        if m:
            result[f"{year}-{m:02d}"] = url
    return result


def parse_consolidated(data, adapter, schemes, month):
    if adapter == "dsp_book":
        with safe_zip(data) as archive:
            names = [n for n in archive.namelist() if n.lower().endswith(".xlsx") and "equity" in n.lower()]
            if len(names) != 1:
                raise ValueError(f"Unrecognized DSP equity archive {month}")
            data = archive.read(names[0])
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        result = {}
        titles = {}
        for sheet in book.worksheets:
            if sheet.title.lower() in ("index", "tata scheme risk-o-meter", "dividend history"):
                continue
            rows = sheet.iter_rows(max_row=10, values_only=True)
            titles[sheet.title] = [normal(c) for row in rows for c in row if c]
        for sid, name in schemes.items():
            # Some AMCs change worksheet codes between monthly releases.
            candidates = [s for s, cells in titles.items() if any(
                cell.startswith(normal(name)) for cell in cells)]
            if sid in candidates:
                candidates = [sid]
            if len(candidates) != 1:
                continue
            try:
                result[sid] = parse_equity_sheet(book[candidates[0]], month, name)
            except ValueError as exc:
                print(f"Unverified {sid} {month}: {exc}", flush=True)
        return result
    finally:
        book.close()


def update_additional(config, history, target, refresh=False):
    """Update each AMC independently. Missing schemes remain pending until four months exist."""
    months = {}
    for amc, spec in config.items():
        adapter = spec["adapter"]
        schemes = spec["schemes"]
        index = (icici_index() if adapter == "icici_zip" else consolidated_index(adapter)
                 if adapter in ("dsp_book", "quantum_book", "tata_book") else None)
        def available(month):
            if adapter == "uti_zip":
                try:
                    return uti_index(month)
                except ValueError:
                    return None
            return index.get(month) if index is not None else True
        latest = None
        for candidate in (target, month_shift(target, -1)):
            if adapter == "hdfc_files":
                found = hdfc_index(candidate)
                if found:
                    latest = candidate
                    break
            else:
                found = available(candidate)
                if found:
                    latest = candidate
                    break
        if not latest:
            raise ValueError(f"No recent {amc} monthly disclosure")
        months[amc] = latest
        ids = list(schemes) if isinstance(schemes, dict) else schemes
        for offset in range(4):
            month = month_shift(latest, -offset)
            needed = [sid for sid in ids if refresh or offset == 0 or month not in history.get(f"{amc}:{sid}", {})]
            if not needed:
                continue
            parsed = {}
            if adapter in ("dsp_book", "quantum_book", "tata_book"):
                if month not in index:
                    raise ValueError(f"Missing {amc} archive index {month}")
                parsed = parse_consolidated(request(index[month], headers={"Referer": (
                    {"dsp_book": "https://www.dspim.com/", "quantum_book": "https://www.quantumamc.com/",
                     "tata_book": "https://www.tatamutualfund.com/"}[adapter]
                )}), adapter, schemes, month)
            elif adapter == "uti_zip":
                parsed = parse_uti(request(uti_index(month)), schemes, month)
            elif adapter == "hdfc_files":
                links = hdfc_index(month)
                for sid in needed:
                    url = links.get(normal(sid))
                    if url:
                        try:
                            parsed[sid] = parse_equity_file(request(url, headers={"Referer": "https://www.hdfcfund.com/"}), month, sid)
                        except ValueError as exc:
                            print(f"Unverified {amc} {sid} {month}: {exc}", flush=True)
                        time.sleep(.15)
            elif adapter == "icici_zip":
                if month not in index:
                    raise ValueError(f"Missing ICICI archive index {month}")
                with safe_zip(request(index[month], headers={"Referer": "https://www.icicipruamc.com/"})) as z:
                    files = {normal(n[:-5]): n for n in z.namelist() if n.lower().endswith(".xlsx") and "/" not in n}
                    for sid in needed:
                        name = files.get(normal(sid))
                        if name:
                            try:
                                parsed[sid] = parse_equity_file(z.read(name), month, sid)
                            except ValueError as exc:
                                print(f"Unverified {amc} {sid} {month}: {exc}", flush=True)
            else:
                raise ValueError(f"Unknown AMC adapter {adapter}")
            for sid in needed:
                if sid in parsed:
                    history.setdefault(f"{amc}:{sid}", {})[month] = parsed[sid]
                else:
                    print(f"Pending {amc} {sid} {month}: no matching disclosure", flush=True)
        for sid in ids:
            cache = history.get(f"{amc}:{sid}", {})
            for old in list(cache):
                if old not in {month_shift(latest, -i) for i in range(15)}:
                    del cache[old]
        print(f"Verified {amc} monthly disclosures through {latest}", flush=True)
    return months
