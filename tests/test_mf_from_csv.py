import gzip
import json
import tempfile
import unittest
from pathlib import Path

from mf_from_csv import (accumulation_signal, amc_name, build_snapshot, detail_pct, detail_qty,
                         load_csv, month_key, prior_month_qty, shift_month)

ROOT = Path(__file__).resolve().parent.parent
MONTHS = ('Nov-2026', 'Oct-2026', 'Sep-2026')


def csv_row(symbol, m1, m2, m3, holders=4, bought=3, sold=1, months=MONTHS):
    return {
        'Symbol': symbol, 'MF_Data_Month': months[0], 'MF_Data_Month_2': months[1],
        'MF_Data_Month_3': months[2], 'MF_Shares_M1': str(m1), 'MF_Shares_M2': str(m2),
        'MF_Shares_M3': str(m3), 'MF_Shares_Chg_M1': str(m1 - m2), 'MF_Shares_Chg_M2': str(m2 - m3),
        'MF_Shares_Chg_%': '', 'MF_Shares_Chg_3M': str(m1 - m3), 'MF_Shares_3M_Chg_%': '',
        'MFs_Holders': str(holders), 'MFs_Bought': str(bought), 'MFs_Sold': str(sold),
    }


def fund(name, m1, m2, m3, sep_pct='0%'):
    return [name, '10.00', '1.00%', f'{m1:,}', '', '0%', f'{m2:,}', '', f'{m3:,}', sep_pct]


def detail_entry(symbol, funds, months=('Nov-2026', 'Oct-2026', 'Sep-2026')):
    return {'symbol': symbol, 'summary': {}, 'detail': {'months': list(months), 'funds': funds}}


class ConverterTests(unittest.TestCase):
    def test_month_helpers(self):
        self.assertEqual(month_key('Nov-2026'), '2026-11')
        self.assertEqual(month_key('Sep-2026'), '2026-09')
        self.assertEqual(shift_month('2026-01', -3), '2025-10')
        with self.assertRaises(ValueError):
            month_key('2026-11')

    def test_amc_names_group_variants_and_glued_prefixes(self):
        self.assertEqual(amc_name('HDFCNiftyLMdcp250Pl813yGsc7030IdxRgGr'), 'HDFC')
        self.assertEqual(amc_name('HDFC Flexi Cap Reg Gr'), 'HDFC')
        self.assertEqual(amc_name('Whiteoak Capital Large & Mid Cap Reg Gr'), 'WhiteOak Capital')
        self.assertEqual(amc_name('WhiteOak Capital Flexi Cap Reg Gr'), 'WhiteOak Capital')
        self.assertEqual(amc_name('quant Nifty Midcap 150 Index Reg Gr'), 'Quant')
        self.assertEqual(amc_name('Quant Small Cap Regular Gr'), 'Quant')
        self.assertEqual(amc_name('Templeton India Value Gr'), 'Franklin Templeton')
        self.assertEqual(amc_name('Bank of India Small Cap Reg Gr'), 'Bank of India')
        self.assertEqual(amc_name('ANGEL ONE NIFTY TTL MKT MOMT QUAL 50 ETF'), 'Angel One')
        self.assertEqual(amc_name('New AMC Fund'), 'New')

    def test_detail_parsers_handle_dashes(self):
        self.assertEqual(detail_qty('1,880,000', 'X', 'F'), 1880000)
        self.assertEqual(detail_qty('-', 'X', 'F'), 0)
        self.assertIsNone(detail_pct('-%', 'X', 'F'))
        self.assertIsNone(detail_pct('-', 'X', 'F'))
        self.assertEqual(detail_pct('13.94%', 'X', 'F'), 13.94)
        self.assertEqual(detail_pct('-1.21%', 'X', 'F'), -1.21)
        with self.assertRaises(ValueError):
            detail_pct('n/a', 'X', 'F')

    def test_prior_month_baseline_from_percentage(self):
        self.assertEqual(prior_month_qty(100, 25), 80)
        self.assertEqual(prior_month_qty(100, 0), 100)
        self.assertEqual(prior_month_qty(100, None), 100)
        self.assertEqual(prior_month_qty(100, -100), 100)
        self.assertEqual(prior_month_qty(0, -100), 1)
        self.assertEqual(prior_month_qty(0, None), 0)

    def test_signal_matches_legacy_rules(self):
        self.assertIsNone(accumulation_signal([('A', 110, 100, 100)] * 3)['score'])
        signal = accumulation_signal([('A', 110, 105, 100), ('A', 120, 110, 100),
                                      ('B', 110, 105, 100), ('B', 500, 100, 100)])
        self.assertEqual(signal['status'], 'Broad accumulation')
        self.assertEqual(signal['flaggedSchemes'], 1)
        self.assertEqual(signal['positiveAmcs'], 2)
        self.assertEqual(signal['score'], 89)
        self.assertEqual(accumulation_signal([('A', 50, 60, 100), ('B', 50, 60, 100),
                                              ('B', 50, 60, 100)])['status'], 'Distribution')

    def test_build_snapshot_maps_csv_and_scheme_breadth(self):
        rows = [csv_row('ABC', 8400, 4200, 4000, holders=4, bought=3, sold=1),
                csv_row('NEW', 50, 0, 0, holders=1, bought=1, sold=0)]
        funds = [
            fund('Alpha Flexi Cap Reg Gr', 1100, 1050, 1000),
            fund('Alpha Small Cap Reg Gr', 1200, 1100, 1000),
            fund('Beta Mid Cap Reg Gr', 1100, 1050, 1000),
            fund('Beta Contra Reg Gr', 5000, 1000, 1000),
        ]
        detail = {
            'ABC': detail_entry('ABC', funds),
            'NEW': detail_entry('NEW', [fund('Alpha New Fund Reg Gr', 50, 0, 0, '-%')]),
        }
        snapshot = build_snapshot(rows, detail, universe_size=42)
        self.assertEqual((snapshot['version'], snapshot['signalVersion']), (1, 1))
        self.assertEqual((snapshot['asOf'], snapshot['baseline3m']), ('2026-11', '2026-09'))
        self.assertEqual((snapshot['schemesCompared'], snapshot['schemesExpected']), (5, 5))
        self.assertEqual(len(snapshot['schemeIds']), 5)
        self.assertEqual(snapshot['pendingSchemes'], [])
        self.assertEqual(snapshot['sourceMonths'], {'Alpha': '2026-11', 'Beta': '2026-11'})
        self.assertEqual(snapshot['universeMapped'], 42)
        self.assertFalse(snapshot['adjustedForCorporateActions'])

        abc = snapshot['stocks']['ABC']
        self.assertEqual(abc['currentQty'], 8400)
        self.assertEqual(abc['baseline3mQty'], 4000)
        self.assertEqual((abc['delta1m'], abc['delta3m']), (4200, 4400))
        self.assertEqual((abc['change1mPct'], abc['change3mPct']), (100.0, 110.0))
        self.assertEqual((abc['increased3m'], abc['decreased3m']), (4, 0))
        signal = abc['accumulation']
        self.assertEqual(signal['status'], 'Broad accumulation')
        self.assertEqual(signal['score'], 89)
        self.assertEqual(signal['flaggedSchemes'], 1)
        self.assertEqual(signal['positiveAmcs'], 2)
        self.assertEqual(signal['participatingSchemes'], 3)
        self.assertEqual(signal['participatingAmcs'], 2)

        new = snapshot['stocks']['NEW']
        self.assertEqual((new['currentQty'], new['baseline3mQty']), (50, 0))
        self.assertEqual((new['delta1m'], new['delta3m']), (50, 50))
        self.assertIsNone(new['change1mPct'])
        self.assertIsNone(new['change3mPct'])
        self.assertEqual(new['accumulation']['status'], 'Limited coverage')
        self.assertIsNone(new['accumulation']['score'])

    def test_snapshot_rejects_inconsistent_inputs(self):
        rows = [csv_row('ABC', 100, 90, 80)]
        good = {'ABC': detail_entry('ABC', [fund('Alpha Fund', 100, 90, 80)])}
        wrong_totals = {'ABC': detail_entry('ABC', [fund('Alpha Fund', 99, 90, 80)])}
        with self.assertRaisesRegex(ValueError, 'do not match the CSV'):
            build_snapshot(rows, wrong_totals)
        with self.assertRaisesRegex(ValueError, 'Missing detail'):
            build_snapshot(rows, {})
        with self.assertRaisesRegex(ValueError, 'consecutive months'):
            build_snapshot([csv_row('ABC', 100, 90, 80, months=('Nov-2026', 'Sep-2026', 'Oct-2026'))],
                           good)
        with self.assertRaisesRegex(ValueError, 'Duplicate symbol'):
            build_snapshot(rows + rows, good)
        bad_months = {'ABC': detail_entry('ABC', [fund('Alpha Fund', 100, 90, 80)],
                                          months=('Nov-2026', 'Oct-2026', 'Aug-2026'))}
        with self.assertRaisesRegex(ValueError, 'detail months do not match'):
            build_snapshot(rows, bad_months)

    def test_load_csv_requires_expected_columns(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'bad.csv'
            path.write_text('Symbol,MF_Data_Month\nABC,Nov-2026\n', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'missing columns'):
                load_csv(path)

    def test_published_snapshot_matches_mf_source(self):
        snapshot = json.loads((ROOT / 'mf_holdings_v2.json').read_text(encoding='utf-8'))
        legacy = json.loads((ROOT / 'mf_holdings.json').read_text(encoding='utf-8'))
        self.assertEqual(snapshot, legacy)
        rows = load_csv(ROOT / 'mf_source' / 'mf_holdings_3m.csv')
        with gzip.open(ROOT / 'mf_source' / 'mf_holdings_detail.json.gz', 'rt',
                       encoding='utf-8') as fh:
            detail = json.load(fh)
        universe = json.loads((ROOT / 'nse_total.json').read_text(encoding='utf-8-sig'))
        rebuilt = build_snapshot(rows, detail, len(universe))
        self.assertEqual(snapshot, rebuilt)
        self.assertEqual(len(snapshot['stocks']), 728)
        self.assertTrue(any(isinstance(row['accumulation']['score'], int)
                            for row in snapshot['stocks'].values()))
        for symbol in ('360ONE', 'ABB', 'RELIANCE'):
            self.assertIn(symbol, snapshot['stocks'])


if __name__ == '__main__':
    unittest.main()
