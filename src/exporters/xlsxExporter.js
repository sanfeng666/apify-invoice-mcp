/**
 * Native zero-bloat OOXML (.xlsx) exporter via fflate (multi-currency ledger + summary sheet).
 */

import { strToU8, zipSync } from "fflate";
import { computeSummary } from "../parsers/normalize.js";

function escXml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(n) {
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function cellXml(rowIdx, colIdx, cell) {
  const ref = `${colLetter(colIdx)}${rowIdx}`;
  const st = cell.s != null ? ` s="${cell.s}"` : "";
  if (cell.f) return `<c r="${ref}"${st}><f>${escXml(cell.f)}</f>${cell.v != null ? `<v>${cell.v}</v>` : ""}</c>`;
  if (typeof cell.v === "number" && Number.isFinite(cell.v)) return `<c r="${ref}"${st}><v>${cell.v}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${st}><is><t>${escXml(cell.v ?? "")}</t></is></c>`;
}

function buildSheetXml(rows, widths) {
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  const body = rows
    .map((r, i) => `<row r="${i + 1}" ht="${i === 0 ? 24 : 20}" customHeight="1">${r.map((c, j) => cellXml(i + 1, j + 1, c)).join("")}</row>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>${cols}</cols>
  <sheetData>${body}</sheetData>
</worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
  <fonts count="3">
    <font><sz val="10"/><name val="Arial"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
    <font><b/><sz val="10"/><color rgb="FF0F172A"/><name val="Arial"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" applyNumberFormat="1" applyBorder="1"/>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
</styleSheet>`;

export function buildInvoiceXlsx(records) {
  const summary = computeSummary(records);
  const headers1 = [
    "#", "Standard", "Invoice Type", "Invoice Number", "Issue Date", "Due Date", "Currency",
    "Seller", "Seller Tax ID", "Buyer", "Buyer Tax ID", "Category", "Items",
    "Net Amount", "Tax Amount", "Total Amount", "Duplicate", "Math OK", "Audit Issues", "File",
  ];
  const rows1 = [headers1.map((h) => ({ v: h, s: 1 }))];

  records.forEach((r, idx) => {
    rows1.push([
      { v: idx + 1, s: 0 }, { v: r.standard, s: 0 }, { v: r.invoiceType, s: 0 },
      { v: r.invoiceNumber, s: 0 }, { v: r.issueDate, s: 0 }, { v: r.dueDate, s: 0 },
      { v: r.currency, s: 0 }, { v: r.sellerName, s: 0 }, { v: r.sellerTaxId, s: 0 },
      { v: r.buyerName, s: 0 }, { v: r.buyerTaxId, s: 0 }, { v: r.category, s: 0 },
      { v: r.itemSummary, s: 0 }, { v: r.amountExTax, s: 2 }, { v: r.taxAmount, s: 2 },
      { v: r.totalAmount, s: 2 }, { v: r.isDuplicate ? "YES" : "NO", s: 0 },
      { v: r.mathValid ? "OK" : "CHECK", s: 0 }, { v: r.auditIssues.join("; "), s: 0 },
      { v: r.fileName, s: 0 },
    ]);
  });

  const rows2 = [["Currency", "Valid Invoices", "Net Total", "Tax Total", "Grand Total"].map((h) => ({ v: h, s: 1 }))];
  for (const [cur, t] of Object.entries(summary.totalsByCurrency)) {
    rows2.push([
      { v: cur, s: 3 },
      { v: t.count, s: 0 },
      { v: t.amountExTax, s: 2 },
      { v: t.taxAmount, s: 2 },
      { v: t.totalAmount, s: 2 },
    ]);
  }

  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Invoice Ledger" sheetId="1" r:id="rId1"/>
    <sheet name="Currency Summary" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    "xl/styles.xml": strToU8(STYLES_XML),
    "xl/worksheets/sheet1.xml": strToU8(buildSheetXml(rows1, [6, 16, 24, 24, 12, 12, 10, 28, 20, 26, 20, 18, 28, 13, 12, 13, 10, 10, 32, 24])),
    "xl/worksheets/sheet2.xml": strToU8(buildSheetXml(rows2, [12, 16, 15, 15, 15])),
  });
}
