# Automatic NSE delivery updates

## How it works

`update-delivery.cjs` downloads the most recent available NSE Multiple Trade
Orders (MTO) delivery report and the daily bulk-deal CSV. It checks the
report's embedded trade date, keeps EQ-series delivery rows, and stores the
largest disclosed bulk transaction per symbol for the latest bulk date.
Delivery and bulk dates can differ. The file records both dates.

The updater searches backward up to 14 calendar days using India time and
tries both NSE MTO archive hosts. It refuses delivery reports older than 7 days,
suspiciously small reports, and regressions to an older date. A failed delivery
fetch leaves the existing JSON untouched. A failed bulk fetch preserves the
previous tape and marks bulk data unavailable. Writes use a temporary file and rename.

Downloads use `curl` with browser-like headers, a cookie jar and retries, with
Node's `fetch` as a fallback. NSE's CDN frequently resets Node's built-in TLS
connections from GitHub-hosted runners; `curl` uses OpenSSL and proxy settings,
which are usually accepted. A missing `curl` falls back to `fetch` automatically.

The page displays the loaded delivery trade date and warns after 4 calendar
days. It reloads the deployed JSON every 30 minutes while visible. **Reload
report** only reloads the file. The updater or GitHub workflow must generate
and deploy a newer file first. Run a fresh scan after an update to refresh
saved scan results.

## Apply to GitHub

1. Copy these project files into your repository, preserving their paths.
   Include `.github/workflows/update-nse-delivery.yml`,
   `update-delivery.cjs`, `delivery_bulk.json`,
   `tests/update-delivery.test.cjs`, `index.html`, `scan.js`,
   `dashboard.css`, `.gitignore` and this guide. Keep the other application
   files already in the repository.
2. Commit and merge them into the repository's default branch.
3. In GitHub, open **Actions → Update NSE delivery data → Run workflow**.
   Run it once and inspect the logs. The workflow needs permission to write
   repository contents. Branch protection may require an authorized maintainer
   to arrange an approved PR-based process.
4. The schedule runs weekdays at 18:30 and 21:00 IST. GitHub schedules can
   be delayed. Use **Run workflow** for special trading sessions or retries.
5. If the site is deployed separately, configure deployment from the branch
   containing the updated JSON. Verify the date on the deployed page.

The workflow commits only `delivery_bulk.json` when its contents change.
If GitHub-hosted runners cannot access NSE or receive HTTP 403, check the
Actions log and NSE availability. Use an authorized environment or an
appropriately licensed data source. The workflow does not bypass access
restrictions.

## Run locally

Install Node.js 22, then run from the project root

```powershell
node --test tests/update-delivery.test.cjs
node update-delivery.cjs --dry-run
node update-delivery.cjs
```

The dry run fetches and validates reports without writing the file. The last
command updates `delivery_bulk.json` locally. Commit and deploy it if needed.
Check NSE's data usage and redistribution terms before publishing exchange data.

## Sources

- [NSE MTO archive](https://nsearchives.nseindia.com/archives/equities/mto/)
- [NSE daily bulk CSV](https://archives.nseindia.com/content/equities/bulk.csv)
- [NSE reports](https://www.nseindia.in/all-reports)
