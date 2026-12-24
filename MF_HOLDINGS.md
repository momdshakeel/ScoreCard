# Monthly mutual fund holdings

## Coverage

The snapshot is built from two monthly source files, not by scraping AMC workbooks:

- `mf_source/mf_holdings_3m.csv` — one row per Nifty Total Market stock with share quantities for three months, holders, schemes bought and schemes sold.
- `mf_source/mf_holdings_detail.json.gz` — scheme-level rows for the same stocks and months (scheme name, NAV, weight, monthly quantities and percentage changes).

For November 2026 the snapshot covers **728 stocks, 1,439 schemes and 71 AMC labels**. The detail file includes all reported scheme types (active equity, index funds, ETFs, hybrid and long-short/SIF schemes), so breadth is wider than the previous 126-scheme pilot. Quantities are unadjusted for corporate actions. The scheme's AMC is derived from the scheme-name prefix using the alias map in `mf_from_csv.py`; unknown prefixes fall back to their first word.

## Reading the scanner

**MF 3M** shows the percentage change in combined reported share quantities between the first and third month in the CSV (November versus September for the current file). "New" means the September baseline was zero and the current quantity is positive. A dash means no comparable holding. `MF 1M` compares November with October. These changes are recomputed from the monthly quantity columns; the CSV's `MF_Shares_Chg_M1` and `MF_Shares_Chg_M2` columns are inconsistent with the monthly quantities in some rows and are ignored.

**MF Signal** measures the breadth of changes. For each scheme, a quantity change of at least +5% votes up and at most −5% votes down. Smaller changes are neutral. A new position votes up. A position that more than triples over either horizon is excluded from the signal as a possible corporate action. The score gives each participating AMC equal weight, combining 70% three-month breadth and 30% one-month breadth. It ranges from 0 to 100.

The legacy signal compares the current month with one month earlier and three months earlier (August for a November snapshot). The detail file has September's percentage change versus August but not the August quantity itself, so the August baseline is reconstructed as `September × 100 / (100 + September change %)`. This is approximate near the ±5% vote boundary; rows where September is zero and the change is −100% are treated as previously held so they can still cast a three-month down vote.

At least three participating schemes and two AMCs are required for a score. Broad accumulation requires a score of at least 70, positive three-month votes at two or more AMCs, and nonnegative one-month breadth. A score of 30 or less is labeled Distribution. Other scored results are Mixed. Stocks without sufficient evidence show Limited. The filter can select each category.

These are changes in reported holdings, not verified purchases or sales. Splits, bonuses, mergers, fund flows and transfers can affect quantities. The large-jump exclusion catches only some possible distortions. Review the original disclosure before interpreting a signal.

The automated setup score assigns 5 of 100 points to MF Signal. A valid signal contributes its score multiplied by 0.05. Limited coverage or a snapshot more than three months old receives a neutral 2.5 points. Strong setup still requires at least 80 on the technical score and all existing eligibility checks. This weight is experimental and has not been validated by historical backtesting. The legacy checklist score remains unchanged.

## Performance and update

The browser still fetches `mf_holdings_v2.json` once in the background; `mf.js`, `scan.js` and the scan table are unchanged. `mf_from_csv.py` reads the two files in `mf_source/` and writes identical `mf_holdings.json` and `mf_holdings_v2.json` snapshots in the project root. It validates months, symbols, CSV columns, scheme row shape and that scheme quantities sum to the CSV totals, and refuses to replace a newer published `asOf` month unless `--force` is passed.

Monthly update:

1. Replace `mf_source/mf_holdings_3m.csv` and `mf_source/mf_holdings_detail.json.gz` with the new month's files (same names).
2. Run from the project folder:

```powershell
python -m unittest discover -s tests -p "test_mf_from_csv.py"
python mf_from_csv.py
```

The GitHub Actions workflow rebuilds the snapshots from `mf_source/` on push or manual dispatch; it no longer downloads AMC workbooks. The old scraper files and configuration remain in the repository for rollback but are no longer scheduled or used by the app.

## Rollback

Before the CSV migration, the previous snapshots were saved in `backups/mf-csv-before-20261224-152518` (`mf_holdings.json` and `mf_holdings_v2.json`). Copy both back to the project root to restore the 126-scheme scraper snapshot. Earlier phase backups remain under `backups/`.
