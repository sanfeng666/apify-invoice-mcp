/**
 * Unified Global + China e-invoice parser router (UBL/CII XML, China STA XML, OFD, PDF).
 */

import crypto from "node:crypto";
import { createInvoiceRecord } from "./normalize.js";
import { parseOfdInvoice } from "./ofdParser.js";
import { parsePdfInvoice } from "./pdfParser.js";
import { isUblOrCiiXml, parseUblOrCiiXml } from "./ublParser.js";
import { decodeXmlBytes, parseStaXmlInvoice } from "./xmlParser.js";

export function sha256Hex(uint8) {
  return crypto.createHash("sha256").update(uint8).digest("hex");
}

export function detectFormat(fileName, uint8) {
  const low = String(fileName || "").toLowerCase();
  if (low.endsWith(".pdf")) return "PDF";
  if (low.endsWith(".ofd")) return "OFD";
  if (low.endsWith(".xml")) return "XML";

  if (uint8.length >= 4 && uint8[0] === 0x25 && uint8[1] === 0x50 && uint8[2] === 0x44 && uint8[3] === 0x46) return "PDF";
  if (uint8.length >= 2 && uint8[0] === 0x50 && uint8[1] === 0x4b) return "OFD";
  const head = new TextDecoder("utf-8").decode(uint8.subarray(0, 64)).trim();
  if (head.startsWith("<")) return "XML";
  return "UNKNOWN";
}

export async function parseInvoiceFile(fileName, uint8) {
  const format = detectFormat(fileName, uint8);
  const meta = {
    fileName,
    fileFormat: format,
    fileSize: uint8.byteLength,
    fileHash: sha256Hex(uint8),
  };

  if (format === "XML") {
    const xmlText = decodeXmlBytes(uint8);
    if (isUblOrCiiXml(xmlText)) return parseUblOrCiiXml(xmlText, meta);
    return parseStaXmlInvoice(xmlText, meta);
  }
  if (format === "OFD") return parseOfdInvoice(uint8, meta);
  if (format === "PDF") return await parsePdfInvoice(uint8, meta);

  return createInvoiceRecord({
    ...meta,
    standard: "Unsupported",
    parseWarnings: ["Unsupported file format. Provide PDF, OFD, UBL/CII XML, or China STA XML."],
  });
}
