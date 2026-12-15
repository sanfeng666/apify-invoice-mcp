/**
 * Shared bilingual (Chinese + International English/EUR/USD/GBP) invoice text field extractor.
 */

import { normalizeDate, parseMoney, roundMoney } from "./normalize.js";

function cleanPartyName(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/^(名\s*称|销售方名称|购买方名称|Seller|Supplier|Vendor|From|Bill\s*To|Customer)\s*[:：]?\s*/iu, "")
    .replace(/\s*(统一社会信用代码|纳税人识别号|地址|电话|开户行|账号|销售方信息|购买方信息|VAT\s*ID|Tax\s*ID).*$/iu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPartyFromColumn(colText) {
  let name = "";
  let taxId = "";
  const nameMatch = colText.match(/名\s*称\s*[:：]\s*([^\n\r]+?)(?=\s*(?:统一社会信用代码|纳税人识别号|开户|地址|$))/u);
  if (nameMatch) name = cleanPartyName(nameMatch[1]);
  const taxMatch = colText.match(/(?:统一社会信用代码\/纳税人识别号|纳税人识别号|统一社会信用代码)\s*[:：]\s*([0-9A-Za-z]{15,20})/u);
  if (taxMatch) taxId = taxMatch[1].toUpperCase();
  return { name, taxId };
}

function detectCurrency(flat) {
  if (/\bEUR\b|€/i.test(flat)) return "EUR";
  if (/\bGBP\b|£/i.test(flat)) return "GBP";
  if (/\bUSD\b|\$/i.test(flat) && !/人民币|CNY|RMB|发票/u.test(flat)) return "USD";
  if (/人民币|CNY|RMB|¥|￥|发票/u.test(flat)) return "CNY";
  if (/\bJPY\b/i.test(flat)) return "JPY";
  return "USD";
}

export function extractInvoiceFromText({
  fullText = "",
  leftColumnText = "",
  rightColumnText = "",
} = {}) {
  const text = String(fullText || "").replace(/\r\n/g, "\n");
  const flat = text.replace(/\s+/g, " ");
  const isChinese = /发票|税额|价税合计|购买方|销售方/u.test(flat);

  const out = {
    standard: isChinese ? "CN-PDF-Text" : "Global-PDF-Text",
    currency: isChinese ? "CNY" : detectCurrency(flat),
    invoiceType: "",
    invoiceCode: "",
    invoiceNumber: "",
    issueDate: "",
    dueDate: "",
    sellerName: "",
    sellerTaxId: "",
    buyerName: "",
    buyerTaxId: "",
    amountExTax: 0,
    taxAmount: 0,
    totalAmount: 0,
    itemSummary: "",
    remark: "",
  };

  if (isChinese) {
    if (/电子发票\s*[（(]\s*增值税专用发票\s*[）)]/u.test(flat)) out.invoiceType = "电子发票（增值税专用发票）";
    else if (/电子发票\s*[（(]\s*普通发票\s*[）)]/u.test(flat)) out.invoiceType = "电子发票（普通发票）";
    else if (/增值税电子专用发票/u.test(flat)) out.invoiceType = "增值税电子专用发票";
    else if (/增值税电子普通发票/u.test(flat)) out.invoiceType = "增值税电子普通发票";
    else if (/铁路电子客票/u.test(flat)) out.invoiceType = "铁路电子客票";
    else if (/航空运输电子客票行程单/u.test(flat)) out.invoiceType = "航空运输电子客票行程单";
    else out.invoiceType = "电子发票";

    const codeMatch = flat.match(/发\s*票\s*代\s*码\s*[:：]?\s*(\d{10,12})/u);
    if (codeMatch) out.invoiceCode = codeMatch[1];

    const numMatch =
      flat.match(/发\s*票\s*号\s*码\s*[:：]?\s*(\d{20}|\d{8})/u) ||
      flat.match(/电\s*子\s*客\s*票\s*号\s*[:：]?\s*(\d{16,25})/u) ||
      flat.match(/\b(2[0-9]{19})\b/);
    if (numMatch) out.invoiceNumber = numMatch[1];

    const dateMatch =
      flat.match(/开\s*票\s*日\s*期\s*[:：]?\s*(20\d{2}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}\s*日?)/u) ||
      flat.match(/填\s*开\s*日\s*期\s*[:：]?\s*(20\d{2}\s*[年\-/.]\s*\d{1,2}\s*[月\-/.]\s*\d{1,2}\s*日?)/u) ||
      flat.match(/(20\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)/u);
    if (dateMatch) out.issueDate = normalizeDate(dateMatch[1]);

    if (leftColumnText || rightColumnText) {
      const leftInfo = extractPartyFromColumn(leftColumnText);
      const rightInfo = extractPartyFromColumn(rightColumnText);
      if (/购\s*买\s*方/u.test(leftColumnText) || /销\s*售\s*方/u.test(rightColumnText)) {
        if (leftInfo.name) out.buyerName = leftInfo.name;
        if (leftInfo.taxId) out.buyerTaxId = leftInfo.taxId;
        if (rightInfo.name) out.sellerName = rightInfo.name;
        if (rightInfo.taxId) out.sellerTaxId = rightInfo.taxId;
      }
    }

    if (!out.buyerName || !out.sellerName) {
      const allNames = [...text.matchAll(/名\s*称\s*[:：]\s*([^\n\r]+)/gu)].map((m) => cleanPartyName(m[1])).filter(Boolean);
      if (!out.buyerName && allNames.length >= 1) out.buyerName = allNames[0];
      if (!out.sellerName && allNames.length >= 2) out.sellerName = allNames[1];
    }

    if (!out.buyerTaxId || !out.sellerTaxId) {
      const taxMatches = [
        ...flat.matchAll(/(?:统一社会信用代码\/纳税人识别号|纳税人识别号|统一社会信用代码)\s*[:：]?\s*([0-9A-Za-z]{15,20})/gu),
      ].map((m) => m[1].toUpperCase());
      if (!out.buyerTaxId && taxMatches.length >= 1) out.buyerTaxId = taxMatches[0];
      if (!out.sellerTaxId && taxMatches.length >= 2) out.sellerTaxId = taxMatches[1];
    }

    const totalMatch =
      flat.match(/(?:价\s*税\s*合\s*计[^¥￥\d]{0,40}(?:[（(]\s*小\s*写\s*[）)])?\s*[¥￥]?\s*|小\s*写\s*[）)]?\s*[¥￥]\s*)(-?\d[\d,]*\.\d{2})/u) ||
      flat.match(/票\s*价\s*[:：]?\s*[¥￥]?\s*(\d[\d,]*\.\d{2})/u);
    if (totalMatch) out.totalAmount = parseMoney(totalMatch[1]);

    const sumRowMatch = flat.match(/合\s*计\s+[¥￥]\s*(-?\d[\d,]*\.\d{2})\s+(?:[¥￥]\s*(-?\d[\d,]*\.\d{2})|(\*{2,}|免税|不征税|0\.00))/u);
    if (sumRowMatch) {
      out.amountExTax = parseMoney(sumRowMatch[1]);
      out.taxAmount = sumRowMatch[2] ? parseMoney(sumRowMatch[2]) : 0;
    }

    const itemMatches = [...text.matchAll(/(\*[^*\s\n]{1,20}\*[^\s\n]{1,40})/gu)].map((m) => m[1].trim());
    if (itemMatches.length > 0) out.itemSummary = [...new Set(itemMatches)].slice(0, 3).join("; ");

    const remarkMatch = text.match(/备\s*注\s*[:：]?\s*([^\n\r]{2,120})/u);
    if (remarkMatch) out.remark = remarkMatch[1].replace(/开票人.*$/u, "").trim();
  } else {
    // International English / EU / US PDF Invoice extraction
    out.invoiceType = /credit\s*note/i.test(flat) ? "Credit Note" : "Commercial Invoice";

    const invNum =
      flat.match(/Invoice\s*(?:Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9\-/]{2,30})/i) ||
      flat.match(/Receipt\s*(?:Number|No\.?|#)\s*[:#]?\s*([A-Za-z0-9][A-Za-z0-9\-/]{2,30})/i);
    if (invNum) out.invoiceNumber = invNum[1].trim();

    const issueM = flat.match(/(?:Invoice\s*Date|Issue\s*Date|Date\s*Issued|Date)\s*[:：]?\s*(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})/i);
    if (issueM) out.issueDate = normalizeDate(issueM[1]);

    const dueM = flat.match(/(?:Due\s*Date|Payment\s*Due)\s*[:：]?\s*(20\d{2}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}\/20\d{2})/i);
    if (dueM) out.dueDate = normalizeDate(dueM[1]);

    const sellerM = text.match(/(?:From|Seller|Vendor|Supplier)\s*[:：]\s*([^\n\r]{2,80})/i);
    if (sellerM) out.sellerName = cleanPartyName(sellerM[1]);

    const buyerM = text.match(/(?:Bill\s*To|Customer|Buyer|Sold\s*To)\s*[:：]\s*([^\n\r]{2,80})/i);
    if (buyerM) out.buyerName = cleanPartyName(buyerM[1]);

    const vatMatches = [...flat.matchAll(/(?:VAT|Tax)\s*(?:ID|No\.?|Number)?\s*[:：]?\s*([A-Z]{2}[0-9A-Z]{7,15})/gi)].map((m) => m[1].toUpperCase());
    if (vatMatches.length >= 1) out.sellerTaxId = vatMatches[0];
    if (vatMatches.length >= 2) out.buyerTaxId = vatMatches[1];

    const subM = flat.match(/\b(?:Subtotal|Net\s*Amount|Amount\s*Excluding\s*Tax)\b\s*[:：]?\s*(?:USD|EUR|GBP|CNY|\$|€|£|¥)?\s*(-?\d[\d.,]*\d)/i);
    if (subM) out.amountExTax = parseMoney(subM[1]);

    const taxM = flat.match(/\b(?:VAT|Sales\s*Tax|Tax)\b(?:\s*\(\d+%?\))?\s*[:：]?\s*(?:USD|EUR|GBP|CNY|\$|€|£|¥)?\s*(-?\d[\d.,]*\d)/i);
    if (taxM) out.taxAmount = parseMoney(taxM[1]);

    const totM = flat.match(/\b(?:Grand\s*Total|Total\s*Due|Amount\s*Due|Balance\s*Due|Total)\b\s*[:：]?\s*(?:USD|EUR|GBP|CNY|\$|€|£|¥)?\s*(-?\d[\d.,]*\d)/i);
    if (totM) out.totalAmount = parseMoney(totM[1]);
  }

  if (out.totalAmount === 0) {
    if (out.amountExTax > 0) {
      out.totalAmount = roundMoney(out.amountExTax + out.taxAmount);
    } else {
      const moneyMatches = [...flat.matchAll(/(?:¥|￥|\$|€|£)\s*(\d[\d,]*\.\d{2})/g)].map((m) => parseMoney(m[1]));
      if (moneyMatches.length > 0) out.totalAmount = Math.max(...moneyMatches);
    }
  }

  return out;
}
