# Monthly mutual fund holdings

## Coverage

The expanded snapshot tracks selected active equity schemes from PPFAS, SBI, Groww, UTI, HDFC, ICICI Prudential, DSP, Quantum and Tata. The November 2026 snapshot compares 126 of 128 configured schemes. Two schemes lack four matching monthly statements and remain pending. Coverage is still partial across the Indian mutual fund industry. The snapshot records the latest verified month separately for each AMC. SBI can lag by one month when its latest workbook is unavailable.

Sources are the public [PPFAS](https://amc.ppfas.com/downloads/portfolio-disclosure/), [SBI](https://www.sbimf.com/portfolios), [Groww](https://www.growwmf.in/statutory-disclosure/portfolio), [UTI](https://www.utimf.com/downloads/consolidate-all-portfolio-disclosure), [HDFC](https://www.hdfcfund.com/statutory-disclosure/portfolio/monthly-portfolio), [ICICI Prudential](https://www.icicipruamc.com/), [DSP](https://www.dspim.com/mandatory-disclosures/portfolio-disclosures) and [Quantum](https://www.quantumamc.com/portfolio/combined/-1/1/0/0) disclosures. Holdings are matched to Nifty Total Market constituents by ISIN. Each scheme needs four consecutive verified monthly statements. Pending schemes do not vote. An update that drops previously covered schemes or regresses a source date is rejected.

Tata disclosures are available on the [Tata portfolio page](https://www.tatamutualfund.com/schemes-related/portfolio).

## Reading the scanner

**MF 3M** shows the percentage change in combined reported share quantities across the selected schemes. Each AMC uses its own latest month and its three-month baseline. When source months differ, the combined figure spans different calendar periods. “New” means the combined baseline was zero and the current quantity is positive. A dash means no comparable holding.

**MF Signal** measures the breadth of changes. For each scheme, a quantity change of at least +5% votes up and at most −5% votes down. Smaller changes are neutral. A new position votes up. A position that more than triples over either horizon is excluded from the signal as a possible corporate action. The score gives each participating AMC equal weight, combining 70% three-month breadth and 30% one-month breadth. It ranges from 0 to 100.

At least three participating schemes and two AMCs are required for a score. Broad accumulation requires a score of at least 70, positive three-month votes at two or more AMCs, and nonnegative one-month breadth. A score of 30 or less is labeled Distribution. Other scored results are Mixed. Stocks without sufficient evidence show Limited. The filter can select each category.

These are changes in reported holdings, not verified purchases or sales. Splits, bonuses, mergers, fund flows and transfers can affect quantities. The large-jump exclusion catches only some possible distortions. Review the original disclosure before interpreting a signal.

The automated setup score now assigns 5 of 100 points to MF Signal. A valid signal contributes its score multiplied by 0.05. Limited coverage or a snapshot more than three months old receives a neutral 2.5 points. Strong setup still requires at least 80 on the technical score and all existing eligibility checks. This weight is experimental and has not been validated by historical backtesting. The legacy checklist score remains unchanged.

## Performance

The browser fetches `mf_holdings_v2.json` once in the background and uses in-memory lookups. The versioned filename prevents older cached snapshots from hiding signals. AMC downloads and workbook processing run in GitHub Actions. `mf_history.json` is used only by the updater. The updater also maintains `mf_holdings.json` for older clients.

## Install and update

Upload `mf_additional.py`, `mf_amcs_extra.json`, `mf_sources.json`, `mf_holdings.json`, `mf_holdings_v2.json`, `mf_history.json`, `update_mf_holdings.py`, `MF_HOLDINGS.md`, `tests/test_mf_additional.py` and `tests/mf.test.cjs`. Keep the existing `mf.js`, `requirements-mf.txt` and `.github/workflows/update-mf-holdings.yml` in place.

In GitHub, open **Actions → Update monthly MF holdings → Run workflow**. The workflow retries on the 12th, 15th, 20th and 25th of each month and needs repository contents write permission. Inspect the logs for the verified source months. If GitHub Pages does not publish changes made by the workflow, check the repository's Pages deployment configuration. Commits made with `GITHUB_TOKEN` do not trigger a branch-based Pages build.

For a local update, install Python, `curl` and the requirements, then run from the project folder.

```powershell
python -m pip install -r requirements-mf.txt
python update_mf_holdings.py
```

Use `python update_mf_holdings.py --month 2026-11` to specify the PPFAS target month. Add `--refresh` to download historical workbooks again. SBI may use the preceding month when the target workbook is unavailable.

## Rollback

The backup before phase 2 is in `backups/mf-phase2-before-20261223-170527`. Restore the app and data files from it. If the phase was committed separately, reverting that commit restores the previous version. Keep the backup until the restored app has been checked.

The phase 3 backup is in `backups/mf-expand-before-20261223-173606`. Restore the updater, source configuration, history and both holdings snapshots together to return to phase 2.

The backup before this expansion is in `backups/mf-all-before-20261223-174541`. Restore the updater, source configuration, history and both snapshots together to return to the previous coverage.

## Further expansion

Add other AMCs after verifying their public workbook formats, dates, identifiers and usage terms. Corporate-action adjustments and historical testing are recommended before relying on the experimental weight. Each AMC receives equal weight in the breadth calculation, including Groww.

## Scoring phase rollback

The backup is in `backups/mf-scoring-before-20261223-183018`. Restore `scoring.js`, `scoring-ui.js`, `mf.js`, `scan.js` and `index.html` together to revert the scoring change.
