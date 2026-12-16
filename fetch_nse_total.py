import csv, io, json, urllib.request, ssl

urls = [
    "https://nsearchives.nseindia.com/content/indices/ind_niftytotalmarket_list.csv",
    "https://archives.nseindia.com/content/indices/ind_niftytotalmarket_list.csv",
    "https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv",
]
headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"}
text = None
for url in urls:
    try:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, context=ssl.create_default_context(), timeout=25) as r:
            text = r.read().decode("utf-8", errors="ignore")
        print("Downloaded from", url)
        break
    except Exception as e:
        print("Failed", url, e)

if not text:
    raise SystemExit("Could not download NSE list")

reader = csv.DictReader(io.StringIO(text))
syms, seen = [], set()
for row in reader:
    sym = (row.get("Symbol") or "").strip().upper()
    if sym and sym not in seen:
        seen.add(sym)
        syms.append(sym)

with open("nse_total.json", "w") as f:
    json.dump(syms, f, indent=0)

print(len(syms), "symbols written to nse_total.json")