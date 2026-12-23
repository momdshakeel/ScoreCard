import datetime as dt
import io
import unittest

import openpyxl

from update_mf_holdings import (accumulation_signal, build_snapshot, parse_sbi_workbook,
                                parse_universe, parse_workbook, sbi_url, shift_month, source_url)


class HoldingsTests(unittest.TestCase):
    def test_month_rollover(self):
        self.assertEqual(shift_month('2026-01', -3), '2025-10')
        self.assertIn('February_28_2026', source_url('{monthName}_{day}_{year}', 'X', '2026-02'))

    def test_workbook_requires_correct_date_and_sheet(self):
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.title = 'TEST'
        sheet.append(['Monthly Portfolio Statement as on November 30, 2026'])
        sheet.append(['ISIN', 'Quantity'])
        for i in range(12):
            sheet.append([f'INE{i:09d}', i + 1])
        buf = io.BytesIO()
        book.save(buf)
        self.assertEqual(len(parse_workbook(buf.getvalue(), 'TEST', '2026-11')), 12)
        with self.assertRaises(ValueError):
            parse_workbook(buf.getvalue(), 'TEST', '2026-10')
        with self.assertRaises(ValueError):
            parse_workbook(buf.getvalue(), 'OTHER', '2026-11')

    def test_same_cohort_and_zero_baseline(self):
        months = ['2026-11', '2026-10', '2026-09', '2026-08']
        history = {'A': {m: {'INE000000001': q} for m, q in zip(months, [150, 140, 120, 100])},
                   'B': {m: {} for m in months[:3]}}
        history['A']['2026-11']['INE000000002'] = 20
        config = {'scope': 'test', 'schemes': [{'id': 'A'}, {'id': 'B'}]}
        result = build_snapshot(history, {'INE000000001': 'ONE', 'INE000000002': 'TWO'}, config, months[0])
        self.assertEqual(result['schemesCompared'], 1)
        self.assertEqual(result['stocks']['ONE']['change3mPct'], 50)
        self.assertIsNone(result['stocks']['TWO']['change3mPct'])
        self.assertEqual(result['stocks']['TWO']['delta3m'], 20)

    def test_universe_uses_exact_isin(self):
        data = b'Symbol,ISIN Code\nABC,INE000000001\nOTHER,INE000000002\n'
        self.assertEqual(parse_universe(data, {'ABC'}), {'INE000000001': 'ABC'})

    def test_sbi_dated_equity_only(self):
        book = openpyxl.Workbook()
        sheet = book.active
        sheet.title = 'FUND'
        sheet.append(['PORTFOLIO STATEMENT AS ON :', dt.datetime(2026, 10, 31)])
        sheet.append(['Name', 'ISIN', 'Quantity'])
        sheet.append(['Equity Shares'])
        for i in range(12):
            sheet.append(['Stock', f'INE{i:09d}', 100])
        sheet.append(['Debt securities'])
        sheet.append(['Debt', 'INE999999999', 500])
        buf = io.BytesIO()
        book.save(buf)
        parsed = parse_sbi_workbook(buf.getvalue(), ['FUND'], '2026-10')['FUND']
        self.assertEqual(len(parsed), 12)
        self.assertNotIn('INE999999999', parsed)
        with self.assertRaises(ValueError):
            parse_sbi_workbook(buf.getvalue(), ['FUND'], '2026-09')
        self.assertEqual(sbi_url('{ordinal}-{monthLower}-{year}', '2026-10'), '31st-october-2026')

    def test_signal_requires_multiple_amcs_and_excludes_large_jumps(self):
        self.assertIsNone(accumulation_signal([('A', 110, 100, 100)] * 3)['score'])
        signal = accumulation_signal([('A', 110, 105, 100), ('A', 120, 110, 100),
                                      ('B', 110, 105, 100), ('B', 500, 100, 100)])
        self.assertEqual(signal['status'], 'Broad accumulation')
        self.assertEqual(signal['flaggedSchemes'], 1)
        self.assertEqual(signal['positiveAmcs'], 2)
        self.assertEqual(accumulation_signal([('A', 50, 60, 100), ('B', 50, 60, 100),
                                              ('B', 50, 60, 100)])['status'], 'Distribution')

    def test_source_specific_dates(self):
        config = {'scope': 'test', 'schemes': [{'id': 'P'}], 'sbi': {'schemes': [{'id': 'S'}]}}
        history = {'P': {shift_month('2026-11', -i): {'INE000000001': 100 + i} for i in range(4)},
                   'SBI:S': {shift_month('2026-10', -i): {'INE000000001': 200 + i} for i in range(4)}}
        result = build_snapshot(history, {'INE000000001': 'ABC'}, config, '2026-11', '2026-10')
        self.assertEqual(result['sourceMonths'], {'PPFAS': '2026-11', 'SBI': '2026-10'})
        self.assertEqual(result['stocks']['ABC']['delta3m'], -6)


if __name__ == '__main__':
    unittest.main()
