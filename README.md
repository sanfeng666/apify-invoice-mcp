# Universal E-Invoice & China Fapiao Parser API + MCP

Deterministic, zero-OCR structured extractor and financial auditor for **Global & Chinese electronic invoices**:

- **EU / Global E-Invoice XML**: Peppol BIS / **UBL 2.1** (`<Invoice>`, `<CreditNote>`) and **UN/CEFACT CII / ZUGFeRD / Factur-X** (`<CrossIndustryInvoice>`)
- **China Tax E-Invoices (数电票 / Fapiao)**: Official State Taxation Administration **XML** (`<EInvoice>`, legacy TaxML) and **GB/T 33190 OFD** (`*.ofd` — embedded XML attachment, `OFD.xml` `CustomDatas`, and multi-column `Content.xml` fallback)
- **PDF Invoices**: Column-aware offline text extraction (`pdfjs-dist` with full CJK/Chinese cmaps) supporting Chinese VAT/数电票 PDFs, railway e-tickets, and international USD/EUR/GBP PDF invoices — plus explicit detection of image-only scans.

## Why Use This Actor Instead of LLM/OCR APIs?
- **Deterministic & zero hallucinations**: XML and OFD tax schemas are parsed directly from source nodes — exact invoice numbers, VAT/tax IDs, dates, and cent-level amounts every time.
- **Built-in financial controls**: Automatic duplicate detection (by invoice number + SHA-256 hash) and arithmetic auditing (`net + tax == total`).
- **10x cheaper than commercial OCR APIs**: Lightweight pure-Node engine (zero headless browser, zero proxy burn) priced at **$0.005 per parsed invoice** (`$5 / 1,000 invoices`).
- **MCP & Automation Ready**: Works natively with Apify MCP (`https://mcp.apify.com`), n8n, Make, Zapier, Dify, and Coze.

## Quick Test (Zero Configuration)
Click **Start** with the default `demoMode: true` and empty `files` array to parse 4 built-in realistic invoices (China STA 数电票 XML, China GB/T 33190 OFD, EU Peppol UBL 2.1 EUR XML, and a duplicate China invoice) and inspect the structured JSON dataset and `SUMMARY` output.

## Input Example
```json
{
  "files": [
    {
      "fileName": "didi_fapiao.ofd",
      "url": "https://example.com/signed/didi_fapiao.ofd"
    },
    {
      "fileName": "eu_peppol_invoice.xml",
      "base64": "PD94bWwgdmVyc2lvbj0iMS4wIj8+..."
    }
  ],
  "deduplicate": true,
  "validateMath": true,
  "exportXlsx": false
}
```

## Output Schema (per Invoice)
```json
{
  "fileName": "eu_peppol_2026.xml",
  "fileFormat": "XML",
  "standard": "UBL-2.1",
  "invoiceType": "Commercial Invoice",
  "invoiceCode": "",
  "invoiceNumber": "INV-2026-00881",
  "issueDate": "2026-12-15",
  "dueDate": "2027-01-14",
  "currency": "EUR",
  "sellerName": "Nordic Cloud GmbH",
  "sellerTaxId": "DE298765432",
  "buyerName": "Acme Logistics B.V.",
  "buyerTaxId": "NL851234567B01",
  "amountExTax": 1000,
  "taxAmount": 190,
  "totalAmount": 1190,
  "itemSummary": "Managed Kubernetes Cluster - Dec 2026",
  "category": "Cloud & Software",
  "isDuplicate": false,
  "duplicateReason": "",
  "mathValid": true,
  "auditIssues": [],
  "fileHash": "..."
}
```
