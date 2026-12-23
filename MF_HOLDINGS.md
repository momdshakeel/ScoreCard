# Monthly mutual fund holdings

## What is included

Phase 1 covers three selected PPFAS equity schemes, using their public monthly portfolio workbooks. It is a pilot and does not cover all Indian mutual funds. The scanner displays the change in reported share quantities between the latest disclosure and three months earlier. The CSV also includes the one-month change and the three-month quantity difference.

The updater matches holdings to the Nifty Total Market list by ISIN. All configured schemes must have four consecutive verified monthly files before a new snapshot is published. The previous snapshot remains in place if the update fails. A dash means there is no comparable holding in the covered sample. “New” means the current quantity is positive and the quantity three months earlier was zero.

These figures are changes in holdings, not verified market purchases or sales. Splits, bonuses, mergers, fund flows and portfolio transfers can affect them. Quantities are not adjusted for corporate actions. Check the original disclosure before acting on a large change. No scoring weights have been changed.

## Performance

The browser requests the small `mf_holdings.json` once in the background. It makes no AMC requests during scanning and uses an in-memory lookup for the table and filter. The larger `mf_history.json` is only used by the updater.

## Install and update

Upload `mf.js`, `mf_sources.json`, `mf_holdings.json`, `mf_history.json`, `update_mf_holdings.py`, `requirements-mf.txt`, `MF_HOLDINGS.md`, and `.github/workflows/update-mf-holdings.yml` to the same repository as the app. Also upload the updated `index.html`, `scan.js`, and `dashboard.js`. The new tests are in `tests/test_mf_holdings.py` and `tests/mf.test.cjs`.

In GitHub, open **Actions → Update monthly MF holdings → Run workflow** after committing the files. The workflow retries on the 12th, 15th, 20th and 25th of each month. It requires permission to write repository contents. If a source file is missing or changed, inspect the workflow log. The last published snapshot stays available.

For a local update, install Python and run the following from the project folder.

```powershell
python -m pip install -r requirements-mf.txt
python update_mf_holdings.py
```

Use `python update_mf_holdings.py --month 2026-11` to rebuild a specific month. An older month cannot overwrite a newer published snapshot. The newest month is checked for revisions on each run. Add `--refresh` to fetch all cached workbooks again.

## Rollback

The pre-feature backup is in `backups/mf-before-20261223-163826`. Restore the original app files from that folder. Disable the **Update monthly MF holdings** workflow in GitHub if you no longer want automatic updates. If the feature was committed separately, reverting that commit also removes the added files. Keep the backup until the restored app has been checked.

## Next phases

Expand to other AMCs only after verifying their disclosure formats, dates, identifiers and coverage. Add format-specific parsers for sources that differ from PPFAS. Corporate action adjustments and historical validation should precede any use in the setup score.
