/**
 * EU & Global E-Invoice XML parser:
 * - Peppol BIS / OASIS UBL 2.1 (<Invoice>, <CreditNote>)
 * - UN/CEFACT CII / ZUGFeRD / Factur-X / EN 16931 (<CrossIndustryInvoice>)
 */

import { createInvoiceRecord, normalizeDate, parseMoney } from "./normalize.js";
import { getAllTagTexts, getFirstTagText, getTagBlock } from "./xmlParser.js";

export function isUblOrCiiXml(xmlText) {
  return (
    /AccountingSupplierParty|LegalMonetaryTotal|urn:oasis:names:specification:ubl/i.test(xmlText) ||
    /CrossIndustryInvoice|SupplyChainTradeTransaction|urn:un:unece:uncefact/i.test(xmlText)
  );
}

export function parseUblOrCiiXml(xmlText, meta = {}) {
  const xml = String(xmlText || "");

  // 1. UN/CEFACT CII / ZUGFeRD / Factur-X
  if (/CrossIndustryInvoice|SupplyChainTradeTransaction/i.test(xml)) {
    const docBlock = getTagBlock(xml, "ExchangedDocument");
    const agreement = getTagBlock(xml, "ApplicableHeaderTradeAgreement");
    const settlement = getTagBlock(xml, "ApplicableHeaderTradeSettlement");
    const sellerBlock = getTagBlock(agreement || xml, "SellerTradeParty");
    const buyerBlock = getTagBlock(agreement || xml, "BuyerTradeParty");
    const sumBlock = getTagBlock(settlement || xml, "SpecifiedTradeSettlementHeaderMonetarySummation");

    const invoiceNumber = getFirstTagText(docBlock || xml, ["ID"]);
    const rawDate = getFirstTagText(docBlock || xml, ["DateTimeString"]);
    const dueBlock = getTagBlock(settlement, "DueDateDateTime");
    const dueDate = getFirstTagText(dueBlock, ["DateTimeString"]);
    const currency = getFirstTagText(settlement || xml, ["InvoiceCurrencyCode"]) || "EUR";
    const typeCode = getFirstTagText(docBlock, ["TypeCode"]);
    const invoiceType = typeCode === "381" ? "Credit Note (CII)" : "Commercial Invoice (CII / Factur-X)";

    const sellerName = getFirstTagText(sellerBlock, ["Name"]);
    const sellerTaxBlock = getTagBlock(sellerBlock, "SpecifiedTaxRegistration");
    const sellerTaxId = getFirstTagText(sellerTaxBlock || sellerBlock, ["ID"]);

    const buyerName = getFirstTagText(buyerBlock, ["Name"]);
    const buyerTaxBlock = getTagBlock(buyerBlock, "SpecifiedTaxRegistration");
    const buyerTaxId = getFirstTagText(buyerTaxBlock || buyerBlock, ["ID"]);

    const amountExTax = parseMoney(getFirstTagText(sumBlock, ["TaxBasisTotalAmount", "LineTotalAmount"]));
    const taxAmount = parseMoney(getFirstTagText(sumBlock, ["TaxTotalAmount"]));
    const totalAmount = parseMoney(getFirstTagText(sumBlock, ["GrandTotalAmount", "DuePayableAmount"]));

    const lineBlocks = [...xml.matchAll(/<(?:[\w-]+:)?SpecifiedTradeProduct\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?SpecifiedTradeProduct>/gi)]
      .map((m) => getFirstTagText(m[1], ["Name"]))
      .filter(Boolean);
    const remark = getFirstTagText(docBlock, ["Content"]);

    return createInvoiceRecord({
      ...meta,
      fileFormat: meta.fileFormat || "XML",
      standard: "EU-CII-FacturX",
      currency,
      invoiceType,
      invoiceNumber,
      issueDate: normalizeDate(rawDate),
      dueDate: normalizeDate(dueDate),
      sellerName,
      sellerTaxId,
      buyerName,
      buyerTaxId,
      amountExTax,
      taxAmount,
      totalAmount,
      itemSummary: [...new Set(lineBlocks)].slice(0, 3).join("; "),
      remark,
    });
  }

  // 2. OASIS UBL 2.1 / Peppol BIS
  const headerCut = xml.search(/<(?:[\w-]+:)?AccountingSupplierParty\b/i);
  const headerXml = headerCut > 0 ? xml.slice(0, headerCut) : xml;

  const invoiceNumber = getFirstTagText(headerXml, ["ID"]);
  const issueDate = getFirstTagText(headerXml, ["IssueDate"]);
  const dueDate = getFirstTagText(headerXml, ["DueDate"]);
  const currencyAttr = xml.match(/currencyID=["']([A-Z]{3})["']/i);
  const currency = getFirstTagText(headerXml, ["DocumentCurrencyCode"]) || (currencyAttr ? currencyAttr[1] : "EUR");
  const isCredit = /<(?:[\w-]+:)?CreditNote\b/i.test(headerXml);
  const invoiceType = isCredit ? "Credit Note (UBL 2.1)" : "Commercial Invoice (UBL 2.1 / Peppol)";

  const supplierBlock = getTagBlock(xml, "AccountingSupplierParty");
  const customerBlock = getTagBlock(xml, "AccountingCustomerParty");
  const monetaryBlock = getTagBlock(xml, "LegalMonetaryTotal");
  const taxTotalBlock = getTagBlock(xml, "TaxTotal");

  const sellerName = getFirstTagText(supplierBlock, ["RegistrationName", "Name"]);
  const sellerTaxBlock = getTagBlock(supplierBlock, "PartyTaxScheme") || getTagBlock(supplierBlock, "PartyLegalEntity");
  const sellerTaxId = getFirstTagText(sellerTaxBlock || supplierBlock, ["CompanyID"]);

  const buyerName = getFirstTagText(customerBlock, ["RegistrationName", "Name"]);
  const buyerTaxBlock = getTagBlock(customerBlock, "PartyTaxScheme") || getTagBlock(customerBlock, "PartyLegalEntity");
  const buyerTaxId = getFirstTagText(buyerTaxBlock || customerBlock, ["CompanyID"]);

  const amountExTax = parseMoney(getFirstTagText(monetaryBlock, ["TaxExclusiveAmount", "LineExtensionAmount"]));
  const taxAmount = parseMoney(getFirstTagText(taxTotalBlock, ["TaxAmount"]));
  const totalAmount = parseMoney(getFirstTagText(monetaryBlock, ["PayableAmount", "TaxInclusiveAmount"]));

  const itemBlocks = [...xml.matchAll(/<(?:[\w-]+:)?Item\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?Item>/gi)]
    .map((m) => getFirstTagText(m[1], ["Name", "Description"]))
    .filter(Boolean);
  const remark = getAllTagTexts(headerXml, ["Note"]).slice(0, 2).join(" | ");

  return createInvoiceRecord({
    ...meta,
    fileFormat: meta.fileFormat || "XML",
    standard: "UBL-2.1",
    currency,
    invoiceType,
    invoiceNumber,
    issueDate: normalizeDate(issueDate),
    dueDate: normalizeDate(dueDate),
    sellerName,
    sellerTaxId,
    buyerName,
    buyerTaxId,
    amountExTax,
    taxAmount,
    totalAmount,
    itemSummary: [...new Set(itemBlocks)].slice(0, 3).join("; "),
    remark,
  });
}
