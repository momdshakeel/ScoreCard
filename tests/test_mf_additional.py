import io
import unittest
import zipfile
from unittest.mock import patch

import openpyxl

from mf_additional import (consolidated_index, date_present, parse_consolidated,
                           parse_equity_file, safe_zip)
from update_mf_holdings import build_snapshot


def workbook():
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "FLEXI"
    sheet.append(["Example Flexi Cap Fund"])
    sheet.append(["Portfolio as on November 30, 2026"])
    sheet.append(["Name", "ISIN", "Quantity"])
    sheet.append(["Equity & Equity Related"])
    sheet.append(["Units of Real Estate Investment Trust"])
    sheet.append(["REIT", "INE999999999", 100])
    sheet.append(["Listed / awaiting listing on Stock Exchanges"])
    for i in range(8):
        sheet.append(["Stock", f"INE{i:09d}", 100])
    sheet.append(["Debt instruments"])
    sheet.append(["Debt", "INE888888888", 100])
    buf = io.BytesIO()
    book.save(buf)
    return buf.getvalue()


class AdditionalTests(unittest.TestCase):
    def test_dated_equity_only(self):
        positions = parse_equity_file(workbook(), "2026-11", "Example Flexi Cap Fund")
        self.assertEqual(len(positions), 8)
        self.assertNotIn("INE999999999", positions)
        self.assertNotIn("INE888888888", positions)
        with self.assertRaises(ValueError):
            parse_equity_file(workbook(), "2026-10", "Example Flexi Cap Fund")
        with self.assertRaises(ValueError):
            parse_equity_file(workbook(), "2026-11", "Different Fund")

    def test_consolidated_and_archive_limits(self):
        result = parse_consolidated(workbook(), "quantum_book",
                                    {"FLEXI": "Example Flexi Cap Fund"}, "2026-11")
        self.assertEqual(len(result["FLEXI"]), 8)
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as archive:
            for i in range(1501):
                archive.writestr(str(i), "")
        with self.assertRaises(ValueError):
            safe_zip(buf.getvalue())

    def test_dsp_index_uses_matching_anchor(self):
        page = (
            '<a href="https://www.dspim.com/media/pages/mandatory-disclosures/portfolio-disclosures/a.zip">'
            'Other label</a><a href="https://www.dspim.com/media/pages/mandatory-disclosures/portfolio-disclosures/b.zip">'
            'Portfolio Details as on November 30, 2026</a>'
        )
        with patch("mf_additional.request", return_value=page.encode()):
            self.assertTrue(consolidated_index("dsp_book")["2026-11"].endswith("/b.zip"))

    def test_pending_schemes_do_not_vote(self):
        months = ["2026-11", "2026-10", "2026-09", "2026-08"]
        history = {"P": {m: {"INE000000001": 100} for m in months},
                   "X:F": {m: {"INE000000001": 120} for m in months},
                   "X:NEW": {months[0]: {"INE000000001": 900}}}
        config = {"scope": "test", "schemes": [{"id": "P"}],
                  "additional": {"X": {"schemes": {"F": "Fund", "NEW": "New"}}}}
        result = build_snapshot(history, {"INE000000001": "ABC"}, config,
                                months[0], extra_months={"X": months[0]})
        self.assertEqual(result["schemesCompared"], 2)
        self.assertEqual(result["pendingSchemes"], ["X:NEW"])
        self.assertEqual(result["stocks"]["ABC"]["currentQty"], 220)


if __name__ == "__main__":
    unittest.main()
