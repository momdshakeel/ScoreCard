import io
import unittest

import openpyxl

from update_mf_holdings import build_snapshot, parse_universe, parse_workbook, shift_month, source_url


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


if __name__ == '__main__':
    unittest.main()
