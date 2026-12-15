/**
 * Unified InvoiceRecord model, multi-currency normalizers, duplicate detector, and financial auditor.
 */

export function roundMoney(value) {
  const n = typeof value === "number" ? value : parseMoney(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function parseMoney(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? roundMoney(raw) : 0;
  if (raw == null) return 0;
  let s = String(raw).trim();
  // Handle European decimal comma like "1.234,56" -> "1234.56"
  if (/^-?\d{1,3}(?:\.\d{3})+,\d{2}$/.test(s.replace(/[€$£¥￥\s]/g, ""))) {
    s = s.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d+,\d{2}$/.test(s.replace(/[€$£¥￥\s]/g, ""))) {
    s = s.replace(",", ".");
  }
  const cleaned = s
    .replace(/[¥￥$€£,\s元]/g, "")
    .replace(/[^\d.\-]/g, "");
  if (!cleaned || cleaned === "-" || cleaned === ".") return 0;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function normalizeDate(raw) {
  if (!raw) return "";
  const s = String(raw).trim();
  let m = s.match(/(20\d{2})\s*[年\-/.]\s*(\d{1,2})\s*[月\-/.]\s*(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/\b(20\d{2})(\d{2})(\d{2})\b/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  // US MM/DD/YYYY or DD/MM/YYYY fallback (only if unambiguous or explicit)
  m = s.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12) return `${m[3]}-${String(b).padStart(2, "0")}-${String(a).padStart(2, "0")}`;
    return `${m[3]}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
  }
  return s.slice(0, 10);
}

export function normalizeTaxId(raw) {
  if (!raw) return "";
  return String(raw).toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function inferCategory(itemSummary = "", sellerName = "", invoiceType = "") {
  const blob = `${itemSummary} ${sellerName} ${invoiceType}`.toLowerCase();
  if (/铁路|客票|高铁|12306|航空|机票|flight|airline|rail|train|amtrak|lufthansa/.test(blob)) return "Travel & Transport";
  if (/滴滴|出行|客运|打车|网约车|uber|lyft|taxi|parking|toll|etc/.test(blob)) return "Local Transit";
  if (/住宿|酒店|宾馆|hotel|marriott|hilton|airbnb|lodging/.test(blob)) return "Lodging";
  if (/餐饮|餐费|外卖|咖啡|restaurant|cafe|coffee|catering|food|starbucks/.test(blob)) return "Meals & Dining";
  if (/云服务|软件|技术服务|信息技术|cloud|saas|kubernetes|hosting|aws|azure|software|license|api|github|openai/.test(blob)) return "Cloud & Software";
  if (/办公|文具|打印|耗材|office|supplies|stationery|hardware/.test(blob)) return "Office & Hardware";
  if (/快递|物流|顺丰|shipping|freight|fedex|dhl|ups|logistics/.test(blob)) return "Logistics & Shipping";
  if (/咨询|顾问|法务|审计|consulting|advisory|legal|audit/.test(blob)) return "Professional Services";
  return "General Expense";
}

export function createInvoiceRecord(partial = {}) {
  const rawTotal = roundMoney(partial.totalAmount ?? 0);
  let amountExTax = roundMoney(partial.amountExTax ?? 0);
  let taxAmount = roundMoney(partial.taxAmount ?? 0);
  let totalAmount = rawTotal;

  if (totalAmount > 0 && amountExTax === 0 && taxAmount === 0) {
    amountExTax = totalAmount;
  } else if (totalAmount === 0 && (amountExTax > 0 || taxAmount > 0)) {
    totalAmount = roundMoney(amountExTax + taxAmount);
  } else if (totalAmount > 0 && amountExTax > 0 && taxAmount === 0 && totalAmount >= amountExTax) {
    taxAmount = roundMoney(totalAmount - amountExTax);
  } else if (totalAmount > 0 && taxAmount > 0 && amountExTax === 0 && totalAmount >= taxAmount) {
    amountExTax = roundMoney(totalAmount - taxAmount);
  }

  const itemSummary = String(partial.itemSummary || "").trim();
  const sellerName = String(partial.sellerName || "").trim();
  const invoiceType = String(partial.invoiceType || "E-Invoice").trim();

  return {
    fileName: String(partial.fileName || ""),
    fileFormat: String(partial.fileFormat || "").toUpperCase(),
    fileSize: Number(partial.fileSize || 0),
    fileHash: String(partial.fileHash || ""),
    standard: String(partial.standard || partial.parseSource || "Unknown"),
    invoiceType,
    invoiceCode: String(partial.invoiceCode || "").trim(),
    invoiceNumber: String(partial.invoiceNumber || "").trim(),
    issueDate: normalizeDate(partial.issueDate || ""),
    dueDate: normalizeDate(partial.dueDate || ""),
    currency: String(partial.currency || "CNY").toUpperCase(),
    sellerName,
    sellerTaxId: normalizeTaxId(partial.sellerTaxId || ""),
    buyerName: String(partial.buyerName || "").trim(),
    buyerTaxId: normalizeTaxId(partial.buyerTaxId || ""),
    amountExTax,
    taxAmount,
    totalAmount,
    itemSummary,
    category: partial.category || inferCategory(itemSummary, sellerName, invoiceType),
    remark: String(partial.remark || "").trim(),
    parseWarnings: Array.isArray(partial.parseWarnings) ? [...partial.parseWarnings] : [],
    isDuplicate: false,
    duplicateOf: null,
    duplicateReason: "",
    mathValid: true,
    auditIssues: [],
  };
}

export function auditInvoices(records, { deduplicate = true, validateMath = true } = {}) {
  const seenKey = new Map();
  const seenHash = new Map();

  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    rec.isDuplicate = false;
    rec.duplicateOf = null;
    rec.duplicateReason = "";
    rec.mathValid = true;
    const issues = [...(rec.parseWarnings || [])];

    if (deduplicate) {
      if (rec.invoiceNumber) {
        const key = `${rec.currency}::${rec.invoiceCode || "DIGITAL"}::${rec.invoiceNumber}`;
        if (seenKey.has(key)) {
          const firstIdx = seenKey.get(key);
          rec.isDuplicate = true;
          rec.duplicateOf = records[firstIdx].fileName || `#${firstIdx + 1}`;
          rec.duplicateReason = `Duplicate invoice number (matches item #${firstIdx + 1}: ${rec.duplicateOf})`;
          issues.push(rec.duplicateReason);
        } else {
          seenKey.set(key, i);
        }
      }

      if (!rec.isDuplicate && rec.fileHash) {
        if (seenHash.has(rec.fileHash)) {
          const firstIdx = seenHash.get(rec.fileHash);
          rec.isDuplicate = true;
          rec.duplicateOf = records[firstIdx].fileName || `#${firstIdx + 1}`;
          rec.duplicateReason = `Identical file SHA-256 hash (matches item #${firstIdx + 1}: ${rec.duplicateOf})`;
          issues.push(rec.duplicateReason);
        } else {
          seenHash.set(rec.fileHash, i);
        }
      }
    }

    if (validateMath && rec.totalAmount > 0) {
      const sum = roundMoney(rec.amountExTax + rec.taxAmount);
      if (Math.abs(sum - rec.totalAmount) > 0.02) {
        rec.mathValid = false;
        issues.push(`Math mismatch: net(${rec.amountExTax.toFixed(2)}) + tax(${rec.taxAmount.toFixed(2)}) != total(${rec.totalAmount.toFixed(2)})`);
      }
    }

    if (!rec.invoiceNumber) issues.push("Missing invoice number");
    if (!rec.totalAmount || rec.totalAmount <= 0) issues.push("Total amount is 0 or missing");

    rec.auditIssues = issues;
  }

  return records;
}

export function computeSummary(records) {
  const valid = records.filter((r) => !r.isDuplicate);
  const duplicates = records.filter((r) => r.isDuplicate);
  const byCurrency = {};

  for (const r of valid) {
    const cur = r.currency || "CNY";
    if (!byCurrency[cur]) {
      byCurrency[cur] = { count: 0, amountExTax: 0, taxAmount: 0, totalAmount: 0 };
    }
    byCurrency[cur].count += 1;
    byCurrency[cur].amountExTax = roundMoney(byCurrency[cur].amountExTax + r.amountExTax);
    byCurrency[cur].taxAmount = roundMoney(byCurrency[cur].taxAmount + r.taxAmount);
    byCurrency[cur].totalAmount = roundMoney(byCurrency[cur].totalAmount + r.totalAmount);
  }

  return {
    totalFiles: records.length,
    validCount: valid.length,
    duplicateCount: duplicates.length,
    mathMismatchCount: valid.filter((r) => !r.mathValid).length,
    totalsByCurrency: byCurrency,
  };
}
