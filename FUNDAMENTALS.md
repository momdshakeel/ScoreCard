# Fundamentals snapshot

Open **Price Chart → Fundamentals**. The snapshot follows the selected stock.
You can also open the Fundamentals tab and enter a symbol.

## Connect an authorized feed

Under **Data source settings**, enter an HTTPS endpoint you are authorized to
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

## Screener

The **Open on Screener** link opens the company's public page in a new tab.
Screener's published service license restricts copying and public display,
and its help page says it does not provide APIs. This project does not
automatically scrape or republish Screener pages. Use an authorized feed
or obtain permission and implement an approved integration.

- [Screener terms](https://www.screener.in/guides/terms/)
- [Screener API and export guidance](https://support.screener.in/article/28-export-screen-results)
