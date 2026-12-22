# Relative strength

Run a fresh full scan of nse_total.json to populate RS Rating. The rating uses
63/126/189/252-session price returns weighted 40/20/20/20. Percentiles run
from 1 to 99 with shared midranks for ties. Stocks need 253 observations and
the latest common scan date. Ratings are withheld if the scan is stopped,
the Total Market list is unavailable or fewer than 80% of requests succeed.
The displayed count indicates how many stocks received ratings.

The chart overlay divides the stock close by the Nifty Total Market price
index close on matching dates and rebases the first matching point to 100.
Enable RS vs Total Market in chart overlays. Weekly and monthly views sample
the daily line at period ends. The score uses the existing 25-point relative
strength allocation for the rating. These weights are screening heuristics.

Deploy the updated worker.js to the existing Cloudflare Worker and publish
the updated app files, including rs.js. Test the Worker at
/?rsBenchmark=1. It should return an index name and rows. The upstream
Nifty Indices endpoint may reject requests or change its format. If it fails,
the line remains unavailable. Ratings still work from stock prices.

Prices currently use Yahoo daily close values. Corporate action adjustments
depend on Yahoo's close series. The rating excludes dividends and is not an
official IBD rating.
