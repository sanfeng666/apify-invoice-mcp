/**
 * Node.js offline PDF invoice text-layer parser powered by pdfjs-dist (with local CJK cmaps).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
import { createInvoiceRecord } from "./normalize.js";
import { extractInvoiceFromText } from "./textExtractor.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CMAP_DIR = path.join(ROOT, "node_modules", "pdfjs-dist", "cmaps");

function getCmapOptions() {
  if (fs.existsSync(CMAP_DIR)) {
    const href = pathToFileURL(CMAP_DIR).href;
    return {
      cMapUrl: href.endsWith("/") ? href : `${href}/`,
      cMapPacked: true,
    };
  }
  return {};
}

export async function parsePdfInvoice(uint8, meta = {}) {
  let loadingTask;
  let doc;
  try {
    loadingTask = pdfjsLib.getDocument({
      data: uint8.slice(),
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
      ...getCmapOptions(),
    });
    doc = await loadingTask.promise;
  } catch (err) {
    return createInvoiceRecord({
      ...meta,
      fileFormat: "PDF",
      standard: "PDF-Error",
      parseWarnings: [`Failed to load PDF (encrypted or malformed): ${err.message}`],
    });
  }

  try {
    const maxPages = Math.min(doc.numPages, 3);
    const fullLines = [];
    const leftLines = [];
    const rightLines = [];
    let totalChars = 0;

    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1.0 });
      const midX = viewport.width * 0.48;
      const content = await page.getTextContent();

      const spans = [];
      for (const item of content.items) {
        if (!item || typeof item.str !== "string") continue;
        const txt = item.str.trim();
        if (!txt) continue;
        totalChars += txt.length;
        const x = item.transform ? item.transform[4] : 0;
        const y = item.transform ? item.transform[5] : 0;
        spans.push({ x, y, text: txt });
      }

      spans.sort((a, b) => b.y - a.y || a.x - b.x);
      const rows = [];
      for (const sp of spans) {
        const last = rows[rows.length - 1];
        if (last && Math.abs(last.y - sp.y) <= 3.5) last.items.push(sp);
        else rows.push({ y: sp.y, items: [sp] });
      }

      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        fullLines.push(row.items.map((i) => i.text).join(" "));
        const left = row.items.filter((i) => i.x < midX).map((i) => i.text).join(" ").trim();
        const right = row.items.filter((i) => i.x >= midX).map((i) => i.text).join(" ").trim();
        if (left) leftLines.push(left);
        if (right) rightLines.push(right);
      }
    }

    if (totalChars < 15) {
      return createInvoiceRecord({
        ...meta,
        fileFormat: "PDF",
        standard: "PDF-ImageOnly",
        parseWarnings: ["Scanned image-only PDF (no selectable text layer); OCR fallback required."],
      });
    }

    const extracted = extractInvoiceFromText({
      fullText: fullLines.join("\n"),
      leftColumnText: leftLines.join("\n"),
      rightColumnText: rightLines.join("\n"),
    });

    return createInvoiceRecord({
      ...meta,
      ...extracted,
      fileFormat: "PDF",
    });
  } finally {
    if (typeof doc?.destroy === "function") await doc.destroy();
    else if (typeof loadingTask?.destroy === "function") await loadingTask.destroy();
  }
}
