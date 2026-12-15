/**
 * Apify Pay-Per-Event + MCP Actor entrypoint:
 * Universal E-Invoice & China Fapiao Parser (PDF / OFD / UBL 2.1 / Factur-X CII / STA XML).
 */

import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Actor, log } from "apify";
import { strToU8, zipSync } from "fflate";
import { buildInvoiceXlsx } from "./exporters/xlsxExporter.js";
import { parseInvoiceFile } from "./parsers/index.js";
import { auditInvoices, computeSummary, createInvoiceRecord } from "./parsers/normalize.js";

const MAX_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per invoice
const FETCH_TIMEOUT_MS = 20_000;

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    return low === "::1" || low.startsWith("fc") || low.startsWith("fd") || low.startsWith("fe80");
  }
  return false;
}

export function assertSafeHttpUrl(rawUrl) {
  const u = new URL(rawUrl);
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || isPrivateIp(host)) {
    throw new Error(`Blocked private or local host: ${host}`);
  }
  return u;
}

async function fetchInvoiceUrl(rawUrl) {
  const u = assertSafeHttpUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(u.toString(), {
      signal: controller.signal,
      headers: { "User-Agent": "apify-universal-einvoice-parser/1.0" },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching ${u.hostname}`);
    const len = Number(resp.headers.get("content-length") || 0);
    if (len > MAX_FILE_BYTES) throw new Error(`File exceeds ${MAX_FILE_BYTES} byte limit`);
    const buf = new Uint8Array(await resp.arrayBuffer());
    if (buf.byteLength > MAX_FILE_BYTES) throw new Error(`File exceeds ${MAX_FILE_BYTES} byte limit`);
    const fallbackName = u.pathname.split("/").filter(Boolean).pop() || "invoice.pdf";
    return { bytes: buf, fileName: fallbackName };
  } finally {
    clearTimeout(timer);
  }
}

export function buildDemoBatch() {
  const cnXml = `<?xml version="1.0" encoding="UTF-8"?>
<EInvoice>
  <Header><GeneralOrSpecialVAT>82</GeneralOrSpecialVAT></Header>
  <EInvoiceData>
    <SellerInformation>
      <SellerName>滴滴出行科技有限公司</SellerName>
      <SellerIdNum>911201163409833307</SellerIdNum>
    </SellerInformation>
    <BuyerInformation>
      <BuyerName>Acme China Operations Ltd.</BuyerName>
      <BuyerIdNum>91310115MA1K4DEMO8</BuyerIdNum>
    </BuyerInformation>
    <BasicInformation>
      <TotalAmWithoutTax>124.76</TotalAmWithoutTax>
      <TotalTaxAm>3.74</TotalTaxAm>
      <TotalTax-includedAmount>128.50</TotalTax-includedAmount>
      <Remark>Shanghai client visit</Remark>
    </BasicInformation>
    <IssuItemInformation><ItemName>*运输服务*客运服务费</ItemName></IssuItemInformation>
  </EInvoiceData>
  <TaxSupervisionInfo>
    <InvoiceNumber>26312000000188492011</InvoiceNumber>
    <IssueTime>2026-12-10</IssueTime>
  </TaxSupervisionInfo>
</EInvoice>`;

  const cnOfd = zipSync({
    "OFD.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<ofd:OFD xmlns:ofd="http://www.ofdspec.org/2016"><ofd:DocBody><ofd:DocInfo><ofd:CustomDatas>
  <ofd:CustomData Name="发票类型">电子发票（普通发票）</ofd:CustomData>
  <ofd:CustomData Name="发票号码">26112000000299310455</ofd:CustomData>
  <ofd:CustomData Name="开票日期">2026年12月12日</ofd:CustomData>
  <ofd:CustomData Name="销售方名称">全季酒店管理有限公司北京朝阳店</ofd:CustomData>
  <ofd:CustomData Name="购买方名称">Acme China Operations Ltd.</ofd:CustomData>
  <ofd:CustomData Name="合计金额">452.83</ofd:CustomData>
  <ofd:CustomData Name="合计税额">27.17</ofd:CustomData>
  <ofd:CustomData Name="价税合计">480.00</ofd:CustomData>
  <ofd:CustomData Name="货物或应税劳务名称">*住宿服务*住宿费</ofd:CustomData>
</ofd:CustomDatas></ofd:DocInfo></ofd:DocBody></ofd:OFD>`),
  });

  const euUbl = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>INV-2026-00881</cbc:ID>
  <cbc:IssueDate>2026-12-15</cbc:IssueDate>
  <cbc:DueDate>2027-01-14</cbc:DueDate>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:Note>December managed cloud services</cbc:Note>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyTaxScheme><cbc:CompanyID>DE298765432</cbc:CompanyID></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Nordic Cloud GmbH</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyTaxScheme><cbc:CompanyID>NL851234567B01</cbc:CompanyID></cac:PartyTaxScheme>
    <cac:PartyLegalEntity><cbc:RegistrationName>Acme Logistics B.V.</cbc:RegistrationName></cac:PartyLegalEntity>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="EUR">190.00</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="EUR">1000.00</cbc:TaxExclusiveAmount>
    <cbc:PayableAmount currencyID="EUR">1190.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cac:Item><cbc:Name>Managed Kubernetes Cluster - Dec 2026</cbc:Name></cac:Item></cac:InvoiceLine>
</Invoice>`;

  return [
    { fileName: "demo_cn_didi_sta.xml", bytes: strToU8(cnXml) },
    { fileName: "demo_cn_hotel.ofd", bytes: cnOfd },
    { fileName: "demo_eu_peppol_ubl.xml", bytes: strToU8(euUbl) },
    { fileName: "demo_cn_didi_duplicate.xml", bytes: strToU8(cnXml) },
  ];
}

async function safeCharge(eventName, count = 1) {
  try {
    if (typeof Actor.charge === "function") {
      await Actor.charge({ eventName, count });
    }
  } catch (err) {
    log.debug(`PPE charge skipped locally (${eventName}): ${err.message}`);
  }
}

export async function runActor() {
  await Actor.init();
  try {
    const input = (await Actor.getInput()) || {};
    const deduplicate = input.deduplicate !== false;
    const validateMath = input.validateMath !== false;
    const exportXlsx = Boolean(input.exportXlsx);
    const demoMode = input.demoMode !== false;

    await safeCharge("actor-start", 1);

    const rawItems = Array.isArray(input.files) ? input.files : [];
    const jobs = [];

    if (rawItems.length === 0 && demoMode) {
      log.info("No input files provided; running built-in 4-invoice demo batch (China STA XML, OFD, EU UBL 2.1, duplicate).");
      jobs.push(...buildDemoBatch());
    } else {
      for (let i = 0; i < rawItems.length; i++) {
        const entry = rawItems[i];
        if (!entry || typeof entry !== "object") continue;
        jobs.push({ entry, idx: i + 1 });
      }
    }

    const records = [];
    for (const job of jobs) {
      try {
        let fileName = job.fileName || job.entry?.fileName || `invoice_${job.idx || 1}.bin`;
        let bytes = job.bytes;

        if (!bytes && job.entry) {
          if (job.entry.xmlText) {
            bytes = strToU8(String(job.entry.xmlText));
            if (!fileName.toLowerCase().endsWith(".xml")) fileName = `${fileName}.xml`;
          } else if (job.entry.base64) {
            const b64 = String(job.entry.base64).replace(/^data:[^;]+;base64,/, "").trim();
            bytes = new Uint8Array(Buffer.from(b64, "base64"));
          } else if (job.entry.url) {
            const fetched = await fetchInvoiceUrl(job.entry.url);
            bytes = fetched.bytes;
            if (!job.entry.fileName) fileName = fetched.fileName;
          } else {
            throw new Error("Each file item must specify one of: url, base64, or xmlText");
          }
        }

        const rec = await parseInvoiceFile(fileName, bytes);
        records.push(rec);
        await safeCharge("invoice-parsed", 1);
      } catch (err) {
        records.push(
          createInvoiceRecord({
            fileName: job.fileName || job.entry?.fileName || job.entry?.url || "unknown",
            fileFormat: "ERROR",
            standard: "InputError",
            parseWarnings: [err.message],
          })
        );
      }
    }

    auditInvoices(records, { deduplicate, validateMath });
    const summary = computeSummary(records);

    if (records.length > 0) {
      await Actor.pushData(records);
    }

    let xlsxKey = null;
    if (exportXlsx && records.length > 0) {
      const xlsxBytes = buildInvoiceXlsx(records);
      await Actor.setValue(
        "INVOICE_LEDGER.xlsx",
        Buffer.from(xlsxBytes),
        { contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }
      );
      xlsxKey = "INVOICE_LEDGER.xlsx";
      await safeCharge("xlsx-exported", 1);
    }

    await Actor.setValue("SUMMARY", { ...summary, xlsxKey, generatedAt: new Date().toISOString() });
    log.info("Invoice batch processed", {
      totalFiles: summary.totalFiles,
      validCount: summary.validCount,
      duplicateCount: summary.duplicateCount,
      totalsByCurrency: summary.totalsByCurrency,
    });
  } finally {
    await Actor.exit();
  }
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
if (isDirectRun) {
  runActor();
}
