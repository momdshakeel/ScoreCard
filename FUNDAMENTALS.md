# Fundamentals snapshot

Open **Price Chart → Fundamentals**. The snapshot follows the selected stock.
You can also open the Fundamentals tab and enter a symbol.

## Automatic Screener data

Deploy the updated `worker.js` to the Cloudflare Worker already configured as
`CUSTOM_PROXY` in `index.html`. Open the Worker in Cloudflare, choose
**Edit code**, replace its contents with the complete local `worker.js`, then
**Deploy**. The existing Yahoo routes remain available.

Check `https://YOUR-WORKER.workers.dev/?fundamentals=SAILIFE` in a browser.
It should return JSON with quarterly, annual, ratios and growth fields.
Then publish the updated dashboard files, including `index.html` and
`fundamentals.js`. Open **Price Chart → Fundamentals** after analyzing a stock.
The Worker requests consolidated results first and tries standalone if needed.
The displayed source identifies the statement type. Data is fetched on demand
and may be unavailable if Screener blocks requests or changes its page layout.
The displayed date is the fetch date, not the filing date.

The parser follows the supplied Python implementation. The Worker accepts only
a validated symbol and constructs the Screener URL itself. Review
[Screener's terms](https://www.screener.in/guides/terms/) and obtain any
permissions required for your intended use, especially public redistribution.

## Optional custom feed

Under **Data source settings**, optionally enter an HTTPS endpoint you are authorized to
use. The browser sends a GET request with `?symbol=SAILIFE`. The endpoint must
permit your site's origin through CORS and return JSON in the format below.
Keep API keys on your own backend. Do not put credentials in the URL.

```json
{
  "symbol": "EXAMPLE",
  "company": "Example Company",
  "asOf": "2026-12-01",
  "quarterly": [
    {"period": "2026-09", "eps": 4.6, "sales": 650},
    {"period": "2025-09", "eps": 4.0, "sales": 530}
  ],
  "annual": [{"year": 2026, "eps": 16.5}, {"year": 2025, "eps": 8.2}],
  "ratios": {"pe": 118, "roe": 15.4},
  "growth": {
    "sales": {"10Y": null, "5Y": 24, "3Y": 22, "TTM": 16},
    "profit": {"10Y": null, "5Y": 42, "3Y": 227, "TTM": 33},
    "price": {"10Y": null, "5Y": null, "3Y": null, "1Y": 136},
    "roe": {"10Y": null, "5Y": 9, "3Y": 13, "LastYear": 15}
  }
}
```

The example is illustrative. EPS is rupees per share, sales are ₹ crore,
and growth and ROE are percentage values (15 means 15%). Missing values
should be null. Quarterly YoY compares the same month one year earlier.
Growth is blank when the prior value is zero, negative or unavailable.
The source should consistently identify consolidated or standalone figures.

## Import a snapshot

Use **Import JSON** in Data source settings to load a file you have permission
to use. Imported snapshots are saved in this browser's local storage.
With no endpoint configured, loading a symbol uses its imported snapshot.

The **Open on Screener** link opens the company's public page in a new tab.
If no Worker or custom endpoint is configured, loading a symbol can use its
imported snapshot.
