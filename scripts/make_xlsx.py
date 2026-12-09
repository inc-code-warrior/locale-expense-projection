#!/usr/bin/env python3
"""Bundle template/*.csv into template/locale-expense-projection.xlsx (one tab per CSV).

Standard library only. Dates (YYYY-MM-DD) become real date cells, numbers become numbers,
everything else is text, so Google Sheets reads them the way the app expects.
Import: Google Sheets > File > Import > Upload > "Replace spreadsheet".
"""
import csv
import re
import sys
import zipfile
from datetime import date
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / "template"
TABS = ["Expenses", "Participation", "Settings", "Exceptions", "DistrictHelp", "Scenarios"]
EPOCH = date(1899, 12, 30)  # Excel/Sheets serial day 0

DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
NUM_RE = re.compile(r"^-?\d+(\.\d+)?$")


def col_letter(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def cell(ref: str, value: str, header: bool) -> str:
    if value == "":
        return ""
    if header:
        return f'<c r="{ref}" t="inlineStr" s="2"><is><t>{escape(value)}</t></is></c>'
    if DATE_RE.match(value):
        y, m, d = map(int, value.split("-"))
        return f'<c r="{ref}" s="1"><v>{(date(y, m, d) - EPOCH).days}</v></c>'
    if NUM_RE.match(value):
        return f'<c r="{ref}"><v>{value}</v></c>'
    return f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{escape(value)}</t></is></c>'


# Per-column rules so a typo in the sheet cannot break the app.
#   ("list", [values]) -> dropdown   ("date",) -> must be a date (Sheets shows a date picker)
#   ("whole", min, max) / ("decimal", min, max) -> number limits
FREQS = ["weekly", "biweekly", "monthly", "quarterly", "semiannual", "annual", "one-time"]
PCT = ("decimal", 0, 100)
MONEY = ("decimal", 0, None)
RULES = {
    "Expenses": {
        "Priority rank": ("whole", 1, None),
        "Estimated amount": MONEY,
        "Frequency": ("list", FREQS),
        "Next due date": ("date",),
        "Required or optional": ("list", ["required", "optional"]),
        "Paid from": ("list", ["locale", "CFO"]),
        "F-10 paid by": ("list", ["Maynard", "Locale", "CFO"]),
        "F-10 submitted": ("date",),
        "F-10 approved date": ("date",),
        "F-10 reimbursed date": ("date",),
        "Late fee type": ("list", ["flat", "percent"]),
        "Late fee amount": MONEY,
        "Late fee grace days": ("whole", 0, None),
        "Late fee repeats monthly": ("list", ["yes", "no"]),
    },
    "Participation": {
        "Sunday date": ("date",), "Total given": MONEY, "Givers": ("whole", 0, None),
        "Total members": ("whole", 0, None), "Local %": PCT,
    },
    "Exceptions": {"Date": ("date",), "Local %": PCT},
    "DistrictHelp": {
        "Start date": ("date",), "Amount": MONEY, "Type": ("list", ["monthly", "one-time"]), "End date": ("date",),
    },
    "Scenarios": {
        "Participation pct": PCT, "Avg per giver": MONEY, "Expense cut pct": PCT, "District help amount": MONEY,
        "District help type": ("list", ["monthly", "one-time"]),
        "District help start": ("date",), "District help end": ("date",),
    },
}
MIN_DATE = (date(2020, 1, 1) - EPOCH).days
MAX_DATE = (date(2100, 1, 1) - EPOCH).days
LAST_ROW = 1000


def validations_xml(tab: str, headers: list[str]) -> str:
    out = []
    for i, h in enumerate(headers):
        rule = RULES.get(tab, {}).get(h)
        if not rule:
            continue
        col = col_letter(i)
        ref = f"{col}2:{col}{LAST_ROW}"
        kind = rule[0]
        if kind == "list":
            f = '<formula1>"' + ",".join(rule[1]) + '"</formula1>'
            attrs, msg = 'type="list"', "Pick one of: " + ", ".join(rule[1])
        elif kind == "date":
            f = f"<formula1>{MIN_DATE}</formula1><formula2>{MAX_DATE}</formula2>"
            attrs, msg = 'type="date" operator="between"', "Enter a date (use the date picker), like 2026-12-31"
        else:
            lo, hi = rule[1], rule[2]
            if hi is None:
                f, attrs = f"<formula1>{lo}</formula1>", f'type="{kind}" operator="greaterThanOrEqual"'
                msg = f"Enter a number {lo} or higher (no $ or % signs)"
            else:
                f, attrs = f"<formula1>{lo}</formula1><formula2>{hi}</formula2>", f'type="{kind}" operator="between"'
                msg = f"Enter a number from {lo} to {hi} (no % sign)"
        out.append(
            f'<dataValidation {attrs} allowBlank="1" showErrorMessage="1" errorStyle="stop" '
            f'errorTitle="Not allowed" error="{escape(msg, {chr(34): "&quot;"})}" sqref="{ref}">{f}</dataValidation>'
        )
    return f'<dataValidations count="{len(out)}">' + "".join(out) + "</dataValidations>" if out else ""


def sheet_xml(tab: str, rows: list[list[str]]) -> str:
    width = max((len(r) for r in rows), default=1)
    cols = "".join(f'<col min="{i + 1}" max="{i + 1}" width="22" customWidth="1"/>' for i in range(width))
    body = []
    for r, row in enumerate(rows, start=1):
        cells = "".join(cell(f"{col_letter(c)}{r}", v, r == 1) for c, v in enumerate(row))
        body.append(f'<row r="{r}">{cells}</row>')
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
        f"<cols>{cols}</cols><sheetData>{''.join(body)}</sheetData>{validations_xml(tab, rows[0] if rows else [])}</worksheet>"
    )


STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts>'
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
    '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    '<cellXfs count="3">'
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
    "</cellXfs></styleSheet>"
)


def main() -> None:
    out = TEMPLATE / "locale-expense-projection.xlsx"
    sheets = []
    for tab in TABS:
        path = TEMPLATE / f"{tab}.csv"
        if not path.exists():
            sys.exit(f"missing {path}; run: node scripts/make-template.mjs")
        with path.open(newline="", encoding="utf-8") as f:
            sheets.append((tab, list(csv.reader(f))))

    ns = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        + "".join(
            f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            for i in range(1, len(sheets) + 1)
        )
        + "</Types>"
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    workbook = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        f'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="{ns}"><sheets>'
        + "".join(f'<sheet name="{escape(name)}" sheetId="{i}" r:id="rId{i}"/>' for i, (name, _) in enumerate(sheets, start=1))
        + "</sheets></workbook>"
    )
    wb_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(
            f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>'
            for i in range(1, len(sheets) + 1)
        )
        + f'<Relationship Id="rId{len(sheets) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        "</Relationships>"
    )

    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", content_types)
        z.writestr("_rels/.rels", root_rels)
        z.writestr("xl/workbook.xml", workbook)
        z.writestr("xl/_rels/workbook.xml.rels", wb_rels)
        z.writestr("xl/styles.xml", STYLES)
        for i, (tab, rows) in enumerate(sheets, start=1):
            z.writestr(f"xl/worksheets/sheet{i}.xml", sheet_xml(tab, rows))
    print(f"wrote {out.relative_to(ROOT)} ({len(sheets)} tabs)")


if __name__ == "__main__":
    main()
