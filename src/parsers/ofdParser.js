/**
 * Pure-JS offline parser for GB/T 33190 Chinese OFD e-invoices (*.ofd).
 */

import { unzipSync } from "fflate";
import { createInvoiceRecord, normalizeDate, parseMoney } from "./normalize.js";
import { extractInvoiceFromText } from "./textExtractor.js";
import { decodeXmlBytes, decodeXmlEntities, parseStaXmlInvoice } from "./xmlParser.js";

const CUSTOM_DATA_MAP = {
  发票代码: "invoiceCode",
  发票号码: "invoiceNumber",
  开票日期: "issueDate",
  合计金额: "amountExTax",
  不含税金额: "amountExTax",
  合计税额: "taxAmount",
  税额: "taxAmount",
  价税合计: "totalAmount",
  销售方名称: "sellerName",
  销方名称: "sellerName",
  销售方纳税人识别号: "sellerTaxId",
  销方税号: "sellerTaxId",
  购买方名称: "buyerName",
  购方名称: "buyerName",
  购买方纳税人识别号: "buyerTaxId",
  购方税号: "buyerTaxId",
  货物或应税劳务名称: "itemSummary",
  项目名称: "itemSummary",
  发票类型: "invoiceType",
  备注: "remark",
};

function parseCustomDatas(ofdXml) {
  const fields = {};
  const re = /<(?:[\w-]+:)?CustomData\b[^>]*Name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:[\w-]+:)?CustomData>/gi;
  for (const m of ofdXml.matchAll(re)) {
    const key = decodeXmlEntities(m[1]).trim();
    const val = decodeXmlEntities(m[2]).trim();
    const mapped = CUSTOM_DATA_MAP[key];
    if (mapped && val && !fields[mapped]) fields[mapped] = val;
  }
  return fields;
}

function extractTextFromContentXml(contentXml) {
  const spans = [];
  let maxX = 210;
  const objRe = /<(?:[\w-]+:)?TextObject\b[^>]*Boundary=["']([^"']+)["'][^>]*>([\s\S]*?)<\/(?:[\w-]+:)?TextObject>/gi;
  for (const m of contentXml.matchAll(objRe)) {
    const parts = m[1].trim().split(/\s+/).map(Number);
    const bx = Number.isFinite(parts[0]) ? parts[0] : 0;
    const by = Number.isFinite(parts[1]) ? parts[1] : 0;
    const bw = Number.isFinite(parts[2]) ? parts[2] : 0;
    if (bx + bw > maxX) maxX = bx + bw;

    const pieces = [];
    for (const tm of m[2].matchAll(/<(?:[\w-]+:)?TextCode\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?TextCode>/gi)) {
      const t = decodeXmlEntities(tm[1]);
      if (t) pieces.push(t);
    }
    const text = pieces.join("").trim();
    if (text) spans.push({ x: bx, y: by, text });
  }

  spans.sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const sp of spans) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - sp.y) <= 2.2) last.items.push(sp);
    else rows.push({ y: sp.y, items: [sp] });
  }

  const midX = maxX * 0.48;
  const fullLines = [];
  const leftLines = [];
  const rightLines = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    fullLines.push(row.items.map((i) => i.text).join(" "));
    const l = row.items.filter((i) => i.x < midX).map((i) => i.text).join(" ").trim();
    const r = row.items.filter((i) => i.x >= midX).map((i) => i.text).join(" ").trim();
    if (l) leftLines.push(l);
    if (r) rightLines.push(r);
  }
  return { fullText: fullLines.join("\n"), leftColumnText: leftLines.join("\n"), rightColumnText: rightLines.join("\n") };
}

export function parseOfdInvoice(uint8, meta = {}) {
  let entries;
  try {
    entries = unzipSync(uint8);
  } catch (err) {
    return createInvoiceRecord({
      ...meta,
      fileFormat: "OFD",
      standard: "CN-OFD-Error",
      parseWarnings: [`Corrupted or encrypted OFD archive: ${err.message}`],
    });
  }

  const names = Object.keys(entries);
  const xmlAttach = names.find((n) => {
    const low = n.toLowerCase();
    if (!low.endsWith(".xml")) return false;
    const base = low.split("/").pop() || "";
    if (["ofd.xml", "document.xml", "content.xml", "publicres.xml", "documentres.xml", "signature.xml", "signatures.xml", "annotations.xml", "attachments.xml"].includes(base)) {
      return false;
    }
    return low.includes("attach") || low.includes("invoice") || low.includes("einvoice") || low.includes("original");
  });

  let embeddedRecord = null;
  if (xmlAttach) {
    const rec = parseStaXmlInvoice(decodeXmlBytes(entries[xmlAttach]), {
      ...meta,
      fileFormat: "OFD",
      standard: "CN-OFD-EmbeddedXML",
    });
    if (rec.invoiceNumber || rec.totalAmount > 0) embeddedRecord = rec;
  }

  const ofdXmlName = names.find((n) => n.toLowerCase() === "ofd.xml" || n.toLowerCase().endsWith("/ofd.xml"));
  const custom = ofdXmlName ? parseCustomDatas(decodeXmlBytes(entries[ofdXmlName])) : {};

  const contentFiles = names.filter((n) => /pages\/page_\d+\/content\.xml$/i.test(n.replace(/\\/g, "/"))).sort();
  let textExtracted = {};
  if (contentFiles.length > 0 && (!embeddedRecord || !embeddedRecord.sellerName || !embeddedRecord.totalAmount)) {
    const full = [];
    const left = [];
    const right = [];
    for (const cf of contentFiles.slice(0, 3)) {
      const part = extractTextFromContentXml(decodeXmlBytes(entries[cf]));
      full.push(part.fullText);
      left.push(part.leftColumnText);
      right.push(part.rightColumnText);
    }
    textExtracted = extractInvoiceFromText({
      fullText: full.join("\n"),
      leftColumnText: left.join("\n"),
      rightColumnText: right.join("\n"),
    });
  }

  const base = embeddedRecord || {};
  return createInvoiceRecord({
    ...meta,
    fileFormat: "OFD",
    currency: "CNY",
    standard: embeddedRecord
      ? embeddedRecord.standard
      : Object.keys(custom).length > 0
        ? "CN-OFD-CustomData"
        : "CN-OFD-TextLayer",
    invoiceType: base.invoiceType || custom.invoiceType || textExtracted.invoiceType || "电子发票（OFD）",
    invoiceCode: base.invoiceCode || custom.invoiceCode || textExtracted.invoiceCode || "",
    invoiceNumber: base.invoiceNumber || custom.invoiceNumber || textExtracted.invoiceNumber || "",
    issueDate: base.issueDate || normalizeDate(custom.issueDate) || textExtracted.issueDate || "",
    sellerName: base.sellerName || custom.sellerName || textExtracted.sellerName || "",
    sellerTaxId: base.sellerTaxId || custom.sellerTaxId || textExtracted.sellerTaxId || "",
    buyerName: base.buyerName || custom.buyerName || textExtracted.buyerName || "",
    buyerTaxId: base.buyerTaxId || custom.buyerTaxId || textExtracted.buyerTaxId || "",
    amountExTax: base.amountExTax || parseMoney(custom.amountExTax) || textExtracted.amountExTax || 0,
    taxAmount: base.taxAmount || parseMoney(custom.taxAmount) || textExtracted.taxAmount || 0,
    totalAmount: base.totalAmount || parseMoney(custom.totalAmount) || textExtracted.totalAmount || 0,
    itemSummary: base.itemSummary || custom.itemSummary || textExtracted.itemSummary || "",
    remark: base.remark || custom.remark || textExtracted.remark || "",
  });
}
