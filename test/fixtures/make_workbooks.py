"""Writes the small workbooks for test/xlsx.test.ts with two common libraries.

    pip install openpyxl xlsxwriter
    python test/fixtures/make_workbooks.py

`excel.xlsx` holds the same sheets and was saved by Excel itself, with make_workbook.ps1.
"""

import datetime as dt
from pathlib import Path

import openpyxl
import xlsxwriter
from openpyxl.styles import numbers

HERE = Path(__file__).parent
HEAD = ["Lead Score", "Outcome", "Create Date", "Won At", "Company", "Ratio", "Called", "Double", "Notes"]
ROWS = [
    [72, "Won", dt.date(2026, 3, 1), dt.datetime(2026, 3, 9, 14, 30), "Köln & Söhne <GmbH>", 0.1 + 0.2, True, 144, "two\nlines"],
    [15, "Lost", dt.date(2026, 3, 2), None, "Málaga \"Sol\"", 1.234, False, 30, None],
    [8.5, "Open", dt.date(2024, 2, 29), None, "🚀 Labs", 1234567.891, False, 17, "  spaces  "],
]


def with_openpyxl(name: str, epoch=None) -> None:
    book = openpyxl.Workbook()
    if epoch:
        book.epoch = epoch
    cover = book.active
    cover.title = "Summary"
    cover.append(["Leads", 3])
    sheet = book.create_sheet("All & leads")
    sheet.append(HEAD)
    for r in ROWS:
        sheet.append(r)
    for r in sheet.iter_rows(min_row=2):
        r[2].number_format = "d-mmm-yy"
        r[3].number_format = '[$-409]d "of" mmm yyyy h:mm;@'
        r[4].number_format = '"day" 0'
        r[5].number_format = numbers.FORMAT_PERCENTAGE_00
    old = book.create_sheet("Old")
    old.sheet_state = "hidden"
    for i in range(20):
        old.append([i, "hidden"])
    book.save(HERE / name)


def with_xlsxwriter() -> None:
    # `constant_memory` writes text into the cells instead of a shared list.
    book = xlsxwriter.Workbook(HERE / "xlsxwriter.xlsx", {"constant_memory": True})
    book.add_worksheet("Summary").write_row(0, 0, ["Leads", 3])
    sheet = book.add_worksheet("All & leads")
    day, moment = book.add_format({"num_format": 14}), book.add_format({"num_format": 22})
    sheet.write_row(0, 0, HEAD)
    for i, r in enumerate(ROWS, 1):
        for c, v in enumerate(r):
            if c == 7:
                sheet.write_formula(i, c, f"=A{i + 1}*2", None, v)
            elif isinstance(v, dt.datetime):
                sheet.write_datetime(i, c, v, moment)
            elif isinstance(v, dt.date):
                sheet.write_datetime(i, c, v, day)
            elif v is not None:
                sheet.write(i, c, v)
    book.close()


with_openpyxl("openpyxl.xlsx")
with_openpyxl("since1904.xlsx", openpyxl.utils.datetime.CALENDAR_MAC_1904)
with_xlsxwriter()
