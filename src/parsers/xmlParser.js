/**
 * Pure-JS XML utilities + China STA 数电票 XML parser.
 */

import { createInvoiceRecord, normalizeDate, parseMoney } from "./normalize.js";

export function decodeXmlEntities(str) {
  if (!str) return "";
  return String(str)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, "&")
    .trim();
}

export function getTagBlock(xml, tagName) {
  const re = new RegExp(`<(?:[\\w-]+:)?${tagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${tagName}>`, "i");
  const m = xml.match(re);
  return m ? m[1] : "";
}

export function getFirstTagText(xml, tagNames) {
  for (const name of tagNames) {
    const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*(?:<!\\[CDATA\\[[\\s\\S]*?\\]\\]>[^<]*)*)<\\/(?:[\\w-]+:)?${name}>`, "i");
    const m = xml.match(re);
    if (m) {
      const val = decodeXmlEntities(m[1]);
      if (val !== "") return val;
    }
  }
  return "";
}

export function getAllTagTexts(xml, tagNames) {
  const results = [];
  for (const name of tagNames) {
    const re = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*(?:<!\\[CDATA\\[[\\s\\S]*?\\]\\]>[^<]*)*)<\\/(?:[\\w-]+:)?${name}>`, "gi");
    for (const m of xml.matchAll(re)) {
      const val = decodeXmlEntities(m[1]);
      if (val) results.push(val);
    }
  }
  return results;
}

export function decodeXmlBytes(uint8) {
  const asciiHead = new TextDecoder("latin1").decode(uint8.subarray(0, Math.min(256, uint8.length)));
  const encMatch = asciiHead.match(/encoding=["']([^"']+)["']/i);
  const enc = (encMatch ? encMatch[1] : "utf-8").toLowerCase();
  if (enc.includes("gb")) {
    try {
      return new TextDecoder("gb18030").decode(uint8);
    } catch {
      return new TextDecoder("utf-8").decode(uint8);
    }
  }
  return new TextDecoder("utf-8").decode(uint8);
}

export function parseStaXmlInvoice(xmlText, meta = {}) {
  const xml = String(xmlText || "");

  const sellerBlock = getTagBlock(xml, "SellerInformation") || getTagBlock(xml, "Seller") || "";
  const buyerBlock = getTagBlock(xml, "BuyerInformation") || getTagBlock(xml, "Buyer") || "";
  const basicBlock = getTagBlock(xml, "BasicInformation") || "";
  const taxSupBlock = getTagBlock(xml, "TaxSupervisionInfo") || "";
  const headerBlock = getTagBlock(xml, "Header") || "";

  const invoiceNumber =
    getFirstTagText(taxSupBlock || xml, ["InvoiceNumber", "EInvoiceNumber", "ElectronicTicketNumber", "TicketNumber", "Fphm"]) ||
    getFirstTagText(xml, ["InvoiceNumber", "EInvoiceNumber", "Fphm"]);

  const invoiceCode = getFirstTagText(taxSupBlock || xml, ["InvoiceCode", "Fpdm"]);
  const rawDate =
    getFirstTagText(taxSupBlock || basicBlock || xml, ["IssueTime", "IssueDate", "RequestTime", "Kprq", "TravelDate"]) ||
    getFirstTagText(xml, ["IssueTime", "IssueDate", "Kprq"]);

  const sellerName = getFirstTagText(sellerBlock, ["SellerName", "Name"]) || getFirstTagText(xml, ["SellerName", "XsfMc"]);
  const sellerTaxId = getFirstTagText(sellerBlock, ["SellerIdNum", "SellerTaxId", "IdNum", "TaxID"]) || getFirstTagText(xml, ["SellerIdNum", "XsfNsrsbh"]);
  const buyerName = getFirstTagText(buyerBlock, ["BuyerName", "Name"]) || getFirstTagText(xml, ["BuyerName", "GmfMc"]);
  const buyerTaxId = getFirstTagText(buyerBlock, ["BuyerIdNum", "BuyerTaxId", "IdNum", "TaxID"]) || getFirstTagText(xml, ["BuyerIdNum", "GmfNsrsbh"]);

  const amountExTax = parseMoney(getFirstTagText(basicBlock || xml, ["TotalAmWithoutTax", "TaxExclusiveTotalAmount", "TotalAmount", "Hjje"]));
  const taxAmount = parseMoney(getFirstTagText(basicBlock || xml, ["TotalTaxAm", "TaxTotalAmount", "TotalTax", "Hjse"]));
  const totalAmount = parseMoney(
    getFirstTagText(basicBlock || xml, ["TotalTax-includedAmount", "TotalTaxIncludedAmount", "TaxInclusiveTotalAmount", "Jshj", "Fare"])
  );

  const rawType =
    getFirstTagText(headerBlock || xml, ["GeneralOrSpecialVAT", "InvoiceTypeName", "EInvoiceTypeName", "Fplx"]) ||
    (xml.includes("RailwayEInvoice") ? "铁路电子客票" : "数电票（电子发票）");

  let invoiceType = rawType;
  if (rawType === "01" || rawType === "81") invoiceType = "电子发票（增值税专用发票）";
  else if (rawType === "02" || rawType === "82") invoiceType = "电子发票（普通发票）";
  else if (rawType === "83") invoiceType = "机动车销售统一发票";

  const items = getAllTagTexts(xml, ["ItemName", "GoodsName", "Spmc", "ComName"]);
  const remark = getFirstTagText(xml, ["Remark", "Bz", "Note"]);

  return createInvoiceRecord({
    ...meta,
    fileFormat: meta.fileFormat || "XML",
    standard: meta.standard || "CN-STA-XML",
    currency: "CNY",
    invoiceType,
    invoiceCode,
    invoiceNumber,
    issueDate: normalizeDate(rawDate),
    sellerName,
    sellerTaxId,
    buyerName,
    buyerTaxId,
    amountExTax,
    taxAmount,
    totalAmount,
    itemSummary: [...new Set(items)].slice(0, 3).join("; "),
    remark,
  });
}
