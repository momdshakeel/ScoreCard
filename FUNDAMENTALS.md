# Fundamentals popup

Analyze a stock, open **Price Chart**, and click **Fundamentals**. The dialog
loads the selected symbol through the Cloudflare Worker configured by
`CUSTOM_PROXY` in `index.html`. Close it with the × button, Escape, or by
clicking the backdrop.

The Worker requests consolidated results first and falls back to standalone
results. The source label identifies the statement type. The displayed date is
the fetch date. Quarterly growth compares the same month one year earlier and
is unavailable when the prior value is zero, negative, or missing.

To test the Worker, open
`https://YOUR-WORKER.workers.dev/?fundamentals=SAILIFE`.
The response should contain quarterly, annual, ratios and growth fields.
The Worker depends on Screener's page layout and availability. Review
[Screener's terms](https://www.screener.in/guides/terms/) for your intended use.
