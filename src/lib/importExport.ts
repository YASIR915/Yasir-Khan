import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AccountOnMode, InvoiceStatus } from '../types/erp';
import { resolveInvoiceParties } from './dualAccount';
import { formatDiscountPctAndValue } from './opsEnhancementsEngine';
import type { CombinedPickingSheet } from './dispatchRoiEngine';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedSaleRow {
  company?: string;
  custCode: string;
  custName: string;
  custAdd1: string;
  custAdd2: string;
  custPhone: string;
  custLicense: string;
  custType: string;
  prodCode: string;
  prodName: string;
  prodDesc: string;
  price: number;
  invoiceNo: string;
  date: string;
  isoDate: string;
  monthKey: string;
  batch: string;
  tradePrice: number;
  unit: number;
  bonus: number;
  discount: number;
  netValue: number;
  flag: string;
  bookerCode: string;
  bookerName: string;
}

export interface ParsedStockRow {
  company?: string;
  prodCode: string;
  prodName: string;
  batchCode: string;
  batchPrice: number;
  closingUnits: number;
  closingBonus: number;
  date: string;
  supplier: string;
}

export type ParsedImportResult =
  | { kind: 'sales'; rows: ParsedSaleRow[]; fileName: string }
  | { kind: 'stock'; rows: ParsedStockRow[]; fileName: string };

function normalizeHeader(key: string): string {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_');
}

function toNum(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const cleaned = String(val ?? '')
    .replace(/,/g, '')
    .replace(/rs\.?/gi, '')
    .replace(/pkr/gi, '')
    .trim();
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Parses DD/MM/YYYY, YYYY-MM-DD, or Excel serial date numbers into { date, isoDate, monthKey }
 */
export function parseErpDate(raw: unknown): { date: string; isoDate: string; monthKey: string } {
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed) {
      const dd = String(parsed.d).padStart(2, '0');
      const mm = String(parsed.m).padStart(2, '0');
      const yyyy = String(parsed.y);
      return {
        date: `${dd}/${mm}/${yyyy}`,
        isoDate: `${yyyy}-${mm}-${dd}`,
        monthKey: `${yyyy}-${mm}`,
      };
    }
  }

  const str = String(raw ?? '').trim();
  if (!str) {
    const today = new Date().toISOString().slice(0, 10);
    return {
      date: `${today.slice(8, 10)}/${today.slice(5, 7)}/${today.slice(0, 4)}`,
      isoDate: today,
      monthKey: today.slice(0, 7),
    };
  }

  // DD/MM/YYYY or D/M/YYYY
  const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    const yyyy = dmy[3];
    return {
      date: `${dd}/${mm}/${yyyy}`,
      isoDate: `${yyyy}-${mm}-${dd}`,
      monthKey: `${yyyy}-${mm}`,
    };
  }

  // YYYY-MM-DD
  const ymd = str.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (ymd) {
    const yyyy = ymd[1];
    const mm = ymd[2].padStart(2, '0');
    const dd = ymd[3].padStart(2, '0');
    return {
      date: `${dd}/${mm}/${yyyy}`,
      isoDate: `${yyyy}-${mm}-${dd}`,
      monthKey: `${yyyy}-${mm}`,
    };
  }

  return {
    date: str.slice(0, 20),
    isoDate: str.slice(0, 20),
    monthKey: str.slice(0, 7),
  };
}

function normalizeRecordList(records: Record<string, unknown>[], fileName: string): ParsedImportResult {
  if (records.length === 0) {
    throw new Error('The uploaded file has no data rows.');
  }

  const normalizedRows = records.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[normalizeHeader(k)] = v;
    }
    return out;
  });

  const sampleKeys = new Set(Object.keys(normalizedRows[0]));
  const isStock =
    sampleKeys.has('batch_code') ||
    sampleKeys.has('closing_units') ||
    sampleKeys.has('closing_bonus');

  if (isStock) {
    const stockRows: ParsedStockRow[] = normalizedRows
      .filter((r) => String(r.sd_prod_code ?? r.prod_code ?? '').trim() !== '')
      .map((r) => {
        const parsedDate = parseErpDate(r.date);
        return {
          company: String(r.company ?? r.principal ?? r.company_name ?? '').trim().toUpperCase(),
          prodCode: String(r.sd_prod_code ?? r.prod_code ?? '').trim(),
          prodName: String(r.prod_name ?? r.item_name ?? '').trim(),
          batchCode: String(r.batch_code ?? r.batch ?? 'DEFAULT').trim() || 'DEFAULT',
          batchPrice: toNum(r.batch_price ?? r.trade_price ?? r.price),
          closingUnits: toNum(r.closing_units ?? r.units ?? r.stock),
          closingBonus: toNum(r.closing_bonus ?? r.bonus),
          date: parsedDate.date,
          supplier: String(r.supplier ?? r.supplier_name ?? '').trim(),
        };
      });

    if (stockRows.length === 0) {
      throw new Error('Could not find valid stock rows (expected sd_prod_code, batch_code, closing_units).');
    }
    return { kind: 'stock', rows: stockRows, fileName };
  }

  const salesRows: ParsedSaleRow[] = normalizedRows
    .filter(
      (r) =>
        String(r.cust_code ?? '').trim() !== '' &&
        String(r.sd_prod_code ?? r.prod_code ?? '').trim() !== ''
    )
    .map((r) => {
      const parsedDate = parseErpDate(r.date);
      const bookerCode = String(r.booker_code ?? '0').trim() || '0';
      const rawBookerName = String(r.booker_name ?? '').trim();
      const bookerName = rawBookerName || (bookerCode === '0' ? 'Direct / Office' : `Booker ${bookerCode}`);

      return {
        company: String(r.company ?? r.principal ?? r.company_name ?? '').trim().toUpperCase(),
        custCode: String(r.cust_code ?? '').trim(),
        custName: String(r.cust_name ?? 'Unknown Customer').trim() || 'Unknown Customer',
        custAdd1: String(r.cust_add1 ?? r.area ?? 'Unspecified').trim() || 'Unspecified',
        custAdd2: String(r.cust_add2 ?? r.region ?? r.cust_add1 ?? 'Unspecified').trim() || 'Unspecified',
        custPhone: String(r.cust_phone ?? r.phone ?? '').trim(),
        custLicense: String(r.cust_license ?? '').trim(),
        custType: String(r.cust_type ?? 'Retailer').trim() || 'Retailer',
        prodCode: String(r.sd_prod_code ?? r.prod_code ?? '').trim(),
        prodName: String(r.prod_name ?? 'Unknown Item').trim() || 'Unknown Item',
        prodDesc: String(r.prod_desc ?? '').trim(),
        price: toNum(r.price),
        invoiceNo: String(r.invoice_no ?? '0').trim() || '0',
        date: parsedDate.date,
        isoDate: parsedDate.isoDate,
        monthKey: parsedDate.monthKey,
        batch: String(r.batch ?? '').trim(),
        tradePrice: toNum(r.trade_price),
        unit: toNum(r.unit),
        bonus: toNum(r.bonus),
        discount: toNum(r.discount),
        netValue: toNum(r.net_value),
        flag: String(r.flag ?? '').trim(),
        bookerCode,
        bookerName,
      };
    });

  if (salesRows.length === 0) {
    throw new Error('Could not find valid sales rows (expected cust_code, sd_prod_code, invoice_no, net_value).');
  }
  return { kind: 'sales', rows: salesRows, fileName };
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedImportResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) {
    throw new Error('Workbook has no sheets.');
  }
  const sheet = workbook.Sheets[firstSheetName];
  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  return normalizeRecordList(records, file.name);
}

export async function parseCsvText(csvText: string, fileName: string): Promise<ParsedImportResult> {
  const workbook = XLSX.read(csvText, { type: 'string' });
  const firstSheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[firstSheetName];
  const records = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
  return normalizeRecordList(records, fileName);
}

/**
 * Extracts tabular rows from a PDF document using pdfjs-dist text item coordinates.
 */
export async function parsePdfFile(file: File): Promise<ParsedImportResult> {
  const buffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
  const allLines: string[][] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const rowBuckets = new Map<number, Array<{ x: number; text: string }>>();

    for (const item of textContent.items) {
      if (!('str' in item) || !item.str.trim()) continue;
      const y = Math.round((item.transform[5] || 0) / 4) * 4;
      const x = item.transform[4] || 0;
      const bucket = rowBuckets.get(y) || [];
      bucket.push({ x, text: item.str.trim() });
      rowBuckets.set(y, bucket);
    }

    const sortedYs = Array.from(rowBuckets.keys()).sort((a, b) => b - a);
    for (const y of sortedYs) {
      const cells = rowBuckets.get(y)!.sort((a, b) => a.x - b.x).map((c) => c.text);
      if (cells.length >= 2) {
        allLines.push(cells);
      }
    }
  }

  // Check if lines are CSV-formatted text inside the PDF
  if (allLines.length > 0 && allLines[0].length <= 2 && allLines[0][0].includes(',')) {
    const joined = allLines.map((cells) => cells.join(' ')).join('\n');
    return parseCsvText(joined, file.name);
  }

  // Locate header row containing cust_code or sd_prod_code
  const headerIdx = allLines.findIndex((cells) => {
    const joined = cells.map(normalizeHeader).join('|');
    return joined.includes('sd_prod_code') || joined.includes('cust_code') || joined.includes('batch_code');
  });

  if (headerIdx === -1) {
    throw new Error(
      'PDF table header not recognized. Ensure your PDF table includes standard Sales (cust_code, sd_prod_code, net_value) or Stock (sd_prod_code, batch_code, closing_units) columns.'
    );
  }

  const headers = allLines[headerIdx].map((h) => normalizeHeader(h));
  const records: Record<string, unknown>[] = [];
  for (let i = headerIdx + 1; i < allLines.length; i++) {
    const rowCells = allLines[i];
    if (rowCells.length < 3) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = rowCells[idx] ?? '';
    });
    records.push(obj);
  }

  return normalizeRecordList(records, file.name);
}

export function exportReportToExcel(
  fileNameBase: string,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const worksheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
  XLSX.writeFile(workbook, `${fileNameBase}.xlsx`);
}

function buildReportPdfDoc(
  fileNameBase: string,
  companyName: string,
  reportTitle: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>
): { docPdf: jsPDF; fileName: string } {
  const docPdf = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(14);
  docPdf.text(companyName || 'AL-HARRAM ENTERPRISES, KOHAT.', 40, 40);

  docPdf.setFontSize(11);
  docPdf.text(reportTitle, 40, 60);

  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(9);
  docPdf.setTextColor(90);
  docPdf.text(`${subtitle} · Generated ${new Date().toISOString().slice(0, 10)}`, 40, 76);

  autoTable(docPdf, {
    startY: 92,
    head: [headers],
    body: rows.map((r) => r.map((c) => String(c))),
    styles: { fontSize: 8, cellPadding: 4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const safeBase = fileNameBase.replace(/\.pdf$/i, '');
  return { docPdf, fileName: `${safeBase}.pdf` };
}

export function createReportPdfFile(
  fileNameBase: string,
  companyName: string,
  reportTitle: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>
): File {
  const { docPdf, fileName } = buildReportPdfDoc(
    fileNameBase,
    companyName,
    reportTitle,
    subtitle,
    headers,
    rows
  );
  const blob = docPdf.output('blob');
  return new File([blob], fileName, { type: 'application/pdf' });
}

export function exportReportToPdf(
  fileNameBase: string,
  companyName: string,
  reportTitle: string,
  subtitle: string,
  headers: string[],
  rows: Array<Array<string | number>>
): void {
  const { docPdf, fileName } = buildReportPdfDoc(
    fileNameBase,
    companyName,
    reportTitle,
    subtitle,
    headers,
    rows
  );
  docPdf.save(fileName);
}

export interface DistributionInvoicePdfData {
  companyName?: string;
  ccv?: string;
  invoiceNumber: string;
  issueDate: string;
  dueDate?: string;
  status?: InvoiceStatus;
  notes?: string;
  bookerName?: string;
  salesmanName?: string;
  licenseNo?: string;
  licenseExpiry?: string;
  partyCode?: string;
  customerName: string;
  partyAddress?: string;
  partyNtn?: string;
  partyType?: string;
  form9No?: string;
  form9Expiry?: string;
  accountOn?: AccountOnMode;
  settlementPartyId?: string;
  settlementPartyCode?: string;
  settlementPartyName?: string;
  settlementPartyAddress?: string;
  settlementPartyNtn?: string;
  settlementPartyType?: string;
  settlementLicenseNo?: string;
  settlementLicenseExpiry?: string;
  settlementForm9No?: string;
  settlementForm9Expiry?: string;
  subtotal: number;
  taxAmount?: number;
  whtRate?: number;
  whtAmount?: number;
  discountTotal?: number;
  totalUnits?: number;
  totalBonus?: number;
  totalCartons?: number;
  totalPackets?: number;
  totalAmount: number;
  amountInWords?: string;
}

export interface DistributionInvoicePdfItem {
  productName: string;
  batchExp?: string;
  unitPrice: number;
  quantity: number;
  bonus?: number;
  cartons?: number;
  packets?: number;
  grossAmount?: number;
  discountAmount?: number;
  whtAmount?: number;
  lineTotal: number;
}

function buildDistributionInvoicePdfDoc(
  inv: DistributionInvoicePdfData,
  items: DistributionInvoicePdfItem[],
  printFormat: 'a4' | 'a5' | 'thermal' = 'a4'
): { docPdf: jsPDF; fileName: string } {
  const resolvedParties = resolveInvoiceParties(inv);

  const brandName = (inv.companyName || 'AL-HARRAM ENTERPRISES').trim().toUpperCase();

  // 80mm Thermal Receipt layout (~226pt wide)
  if (printFormat === 'thermal') {
    const receiptW = 226;
    const estH = Math.max(390, 260 + items.length * 36);
    const docPdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [receiptW, estH] });
    const left = 11;
    const right = receiptW - 11;
    let y = 18;

    // Top accent bar
    docPdf.setFillColor(15, 23, 42);
    docPdf.rect(left, 10, right - left, 3, 'F');
    docPdf.setFillColor(15, 118, 110);
    docPdf.rect(left, 10, 44, 3, 'F');

    y = 26;
    docPdf.setTextColor(15, 23, 42);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(10.5);
    docPdf.text(brandName, receiptW / 2, y, { align: 'center', maxWidth: right - left });
    y += 11;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(6.5);
    docPdf.setTextColor(71, 85, 105);
    docPdf.text('PHARMACEUTICAL DISTRIBUTION · SALES INVOICE', receiptW / 2, y, { align: 'center' });
    y += 8;
    docPdf.setDrawColor(15, 23, 42);
    docPdf.setLineWidth(0.8);
    docPdf.line(left, y, right, y);
    y += 11;

    docPdf.setTextColor(15, 23, 42);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(8.2);
    docPdf.text(`INV# ${inv.invoiceNumber}`, left, y);
    docPdf.text(inv.issueDate, right, y, { align: 'right' });
    y += 10;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(7.2);
    docPdf.text(`CCV: ${inv.ccv?.trim() || 'Unposted'}`, left, y);
    if (inv.dueDate) {
      docPdf.text(`Due: ${inv.dueDate}`, right, y, { align: 'right' });
    }
    y += 10;
    docPdf.setFont('helvetica', 'bold');
    const partyLabel = `${resolvedParties.printedCode ? `${resolvedParties.printedCode} · ` : ''}${resolvedParties.printedName}`;
    const partyLines = docPdf.splitTextToSize(partyLabel, right - left);
    docPdf.text(partyLines.slice(0, 2), left, y);
    y += partyLines.slice(0, 2).length * 9 + 1;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(6.8);
    docPdf.setTextColor(71, 85, 105);
    docPdf.text(`Salesman: ${inv.salesmanName || '—'}`, left, y);
    if (inv.bookerName) docPdf.text(`Booker: ${inv.bookerName}`, right, y, { align: 'right' });
    y += 7;
    docPdf.setDrawColor(148, 163, 184);
    docPdf.setLineDashPattern([2, 2], 0);
    docPdf.line(left, y, right, y);
    docPdf.setLineDashPattern([], 0);
    y += 10;

    docPdf.setTextColor(15, 23, 42);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(6.8);
    docPdf.text('ITEM', left, y);
    docPdf.text('QTY', right - 60, y, { align: 'right' });
    docPdf.text('RATE', right - 32, y, { align: 'right' });
    docPdf.text('NET', right, y, { align: 'right' });
    y += 5;
    docPdf.setDrawColor(15, 23, 42);
    docPdf.setLineWidth(0.7);
    docPdf.line(left, y, right, y);
    y += 9;

    docPdf.setFont('helvetica', 'normal');
    items.forEach((it) => {
      docPdf.setTextColor(15, 23, 42);
      docPdf.setFont('helvetica', 'bold');
      docPdf.setFontSize(7.2);
      const nameLines = docPdf.splitTextToSize(it.productName, right - left);
      docPdf.text(nameLines[0] || '', left, y);
      y += 9;
      docPdf.setFont('helvetica', 'normal');
      docPdf.setFontSize(6.8);
      docPdf.setTextColor(51, 65, 85);
      const qtyTxt = `${it.quantity}${it.bonus ? `+${it.bonus}B` : ''}`;
      const gross = it.grossAmount ?? it.quantity * it.unitPrice;
      const disc = it.discountAmount || 0;
      const discFmt = formatDiscountPctAndValue(disc, gross);
      docPdf.text(it.batchExp ? `B: ${it.batchExp}` : '—', left, y);
      docPdf.text(qtyTxt, right - 60, y, { align: 'right' });
      docPdf.text(it.unitPrice.toFixed(2), right - 32, y, { align: 'right' });
      docPdf.setTextColor(15, 23, 42);
      docPdf.text(Math.round(it.lineTotal).toLocaleString('en-US'), right, y, { align: 'right' });
      if (disc > 0) {
        y += 8;
        docPdf.setFontSize(6.2);
        docPdf.setTextColor(15, 118, 110);
        docPdf.text(`Disc: ${discFmt.pctLabel} (${discFmt.valueLabel})`, right, y, { align: 'right' });
      }
      y += 10;
    });

    docPdf.setDrawColor(148, 163, 184);
    docPdf.setLineDashPattern([2, 2], 0);
    docPdf.line(left, y, right, y);
    docPdf.setLineDashPattern([], 0);
    y += 10;

    const thermalGrossSum = items.reduce((s, i) => s + (i.grossAmount ?? i.quantity * i.unitPrice), 0);
    const thermalDiscSum = inv.discountTotal ?? items.reduce((s, i) => s + (i.discountAmount || 0), 0);
    const thermalDiscFmt = formatDiscountPctAndValue(thermalDiscSum, thermalGrossSum);
    const whtRateVal = inv.whtRate ?? 0.5;
    const whtAmtVal = inv.whtAmount ?? Number(((inv.subtotal * whtRateVal) / 100).toFixed(2));
    const taxAmtVal = inv.taxAmount ?? 0;

    docPdf.setFontSize(7.2);
    docPdf.setTextColor(51, 65, 85);
    docPdf.text('Gross Amount:', left, y);
    docPdf.text(thermalGrossSum.toFixed(2), right, y, { align: 'right' });
    y += 10;
    if (thermalDiscSum > 0) {
      docPdf.setTextColor(15, 118, 110);
      docPdf.text(`Discount (${thermalDiscFmt.pctLabel}):`, left, y);
      docPdf.text(`-${thermalDiscFmt.valueLabel}`, right, y, { align: 'right' });
      y += 10;
    }
    docPdf.setTextColor(51, 65, 85);
    docPdf.text('Net Subtotal:', left, y);
    docPdf.text(inv.subtotal.toFixed(2), right, y, { align: 'right' });
    y += 10;
    if (taxAmtVal > 0) {
      docPdf.text('Sales Tax:', left, y);
      docPdf.text(taxAmtVal.toFixed(2), right, y, { align: 'right' });
      y += 10;
    }
    docPdf.text(`WHT 236H (${whtRateVal.toFixed(2)}%):`, left, y);
    docPdf.text(whtAmtVal.toFixed(2), right, y, { align: 'right' });
    y += 9;

    // Dark inverted net total band
    docPdf.setFillColor(15, 23, 42);
    docPdf.roundedRect(left, y, right - left, 22, 3, 3, 'F');
    docPdf.setTextColor(255, 255, 255);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(9);
    docPdf.text('NET TOTAL', left + 8, y + 14.5);
    docPdf.text(`PKR ${Math.round(inv.totalAmount).toLocaleString('en-US')}`, right - 8, y + 14.5, { align: 'right' });
    y += 33;

    docPdf.setTextColor(71, 85, 105);
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(6.2);
    docPdf.text('Warranty: FORM 2A (See Rules 19 & 30)', receiptW / 2, y, { align: 'center' });
    y += 9;
    docPdf.setTextColor(100, 116, 139);
    docPdf.text('Thank you for your business', receiptW / 2, y, { align: 'center' });

    return { docPdf, fileName: `invoice_${inv.invoiceNumber}_thermal.pdf` };
  }

  const isA5 = printFormat === 'a5';
  const docPdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: isA5 ? 'a5' : 'a4',
  });
  renderA4A5InvoicePage(docPdf, inv, items, isA5);
  return { docPdf, fileName: `invoice_${inv.invoiceNumber}${isA5 ? '_a5' : ''}.pdf` };
}

function getBrandInitials(name: string): string {
  const cleaned = name
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (cleaned.length === 0) return 'AH';
  if (cleaned.length === 1) return cleaned[0].slice(0, 2).toUpperCase();
  return `${cleaned[0][0]}${cleaned[1][0]}`.toUpperCase();
}

function renderA4A5InvoicePage(
  docPdf: jsPDF,
  inv: DistributionInvoicePdfData,
  items: DistributionInvoicePdfItem[],
  isA5: boolean
): void {
  const resolvedParties = resolveInvoiceParties(inv);
  const pageWidth = docPdf.internal.pageSize.getWidth();
  const pageHeight = docPdf.internal.pageSize.getHeight();
  const marginX = isA5 ? 18 : 28;
  const left = marginX;
  const right = pageWidth - marginX;
  const contentW = right - left;
  const brandName = (inv.companyName || 'AL-HARRAM ENTERPRISES').trim().toUpperCase();
  const initials = getBrandInitials(brandName);

  // Subtle top executive rule (Slate + Teal corner accent)
  docPdf.setFillColor(15, 23, 42);
  docPdf.rect(0, 0, pageWidth, 5, 'F');
  docPdf.setFillColor(15, 118, 110);
  docPdf.rect(0, 0, isA5 ? 92 : 140, 5, 'F');

  // Masthead: Monogram + Brand Name (Left) | INVOICE Title + INV# (Right)
  const topY = isA5 ? 20 : 28;
  const badgeSize = isA5 ? 28 : 34;
  docPdf.setFillColor(15, 23, 42);
  docPdf.roundedRect(left, topY, badgeSize, badgeSize, 4, 4, 'F');
  docPdf.setFillColor(15, 118, 110);
  docPdf.rect(left + 5, topY + badgeSize - 5, badgeSize - 10, 2, 'F');
  docPdf.setTextColor(255, 255, 255);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 10.5 : 12.5);
  docPdf.text(initials, left + badgeSize / 2, topY + (isA5 ? 17 : 20.5), { align: 'center' });

  const brandX = left + badgeSize + (isA5 ? 8 : 11);
  docPdf.setTextColor(15, 23, 42);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 11.5 : 15);
  docPdf.text(brandName, brandX, topY + (isA5 ? 12 : 15), { maxWidth: contentW * 0.56 });

  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(isA5 ? 6.4 : 7.8);
  docPdf.setTextColor(100, 116, 139);
  docPdf.text('Pharmaceutical Distribution  ·  Tax / Sales Invoice', brandX, topY + (isA5 ? 22 : 27));

  // Right masthead block
  docPdf.setTextColor(15, 118, 110);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 7 : 8);
  docPdf.text('TAX / SALES INVOICE', right, topY + (isA5 ? 8 : 9), { align: 'right' });

  docPdf.setTextColor(15, 23, 42);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 13 : 17);
  docPdf.text(`#${inv.invoiceNumber}`, right, topY + (isA5 ? 22 : 26), { align: 'right' });

  const ccvLabel = inv.ccv?.trim() || 'Unposted';
  const ccvAssigned = Boolean(inv.ccv?.trim() && inv.ccv.trim().toLowerCase() !== 'unposted');
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 6.5 : 7.5);
  if (ccvAssigned) {
    docPdf.setTextColor(51, 65, 85);
  } else {
    docPdf.setTextColor(180, 83, 9);
  }
  docPdf.text(`CCV: ${ccvLabel}`, right, topY + (isA5 ? 31 : 36), { align: 'right' });

  // Hairline divider beneath masthead
  const headerBottomY = topY + badgeSize + (isA5 ? 10 : 14);
  docPdf.setDrawColor(226, 232, 240);
  docPdf.setLineWidth(0.9);
  docPdf.line(left, headerBottomY, right, headerBottomY);

  // Two-column Party / Dispatch Info Panel
  const infoY = headerBottomY + (isA5 ? 8 : 11);
  const infoH = isA5 ? 68 : 78;
  const splitGap = isA5 ? 8 : 12;
  const leftCardW = Math.round(contentW * 0.63);
  const rightCardX = left + leftCardW + splitGap;
  const rightCardW = right - rightCardX;

  // Left card: Bill To & Compliance
  docPdf.setFillColor(248, 250, 252);
  docPdf.setDrawColor(226, 232, 240);
  docPdf.setLineWidth(0.7);
  docPdf.roundedRect(left, infoY, leftCardW, infoH, 4, 4, 'FD');

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 5.8 : 6.7);
  docPdf.setTextColor(15, 118, 110);
  docPdf.text('BILL TO & LICENSE COMPLIANCE', left + 8, infoY + (isA5 ? 10 : 12));

  docPdf.setTextColor(15, 23, 42);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 8.2 : 10);
  const partyTitle = `${resolvedParties.printedCode ? `${resolvedParties.printedCode} - ` : ''}${resolvedParties.printedName}`;
  docPdf.text(partyTitle, left + 8, infoY + (isA5 ? 21 : 25), { maxWidth: leftCardW - 16 });

  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(isA5 ? 6.2 : 7.5);
  docPdf.setTextColor(71, 85, 105);
  const addrText = resolvedParties.printedAddress || '—';
  const addrLines = docPdf.splitTextToSize(addrText, leftCardW - 16);
  docPdf.text(addrLines[0] || '—', left + 8, infoY + (isA5 ? 31 : 37));

  // Compliance metadata grid (clean inline pairs)
  const metaY1 = infoY + (isA5 ? 43 : 51);
  const metaY2 = infoY + (isA5 ? 54 : 63);
  const col2X = left + Math.round(leftCardW * 0.50);

  docPdf.setFontSize(isA5 ? 5.9 : 7.1);
  docPdf.setTextColor(100, 116, 139);
  docPdf.text(`Type: `, left + 8, metaY1);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text(resolvedParties.printedType || 'Pharmacy', left + (isA5 ? 25 : 29), metaY1);

  docPdf.setTextColor(100, 116, 139);
  docPdf.text(`NTN: `, col2X, metaY1);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text(resolvedParties.printedNtn || '—', col2X + (isA5 ? 16 : 20), metaY1);

  docPdf.setTextColor(100, 116, 139);
  docPdf.text(`Lic#: `, left + 8, metaY2);
  docPdf.setTextColor(15, 23, 42);
  const licVal = `${resolvedParties.printedLicenseNo || '—'}${resolvedParties.printedLicenseExpiry ? ` (Exp ${resolvedParties.printedLicenseExpiry})` : ''}`;
  docPdf.text(licVal, left + (isA5 ? 23 : 27), metaY2, { maxWidth: leftCardW * 0.45 });

  docPdf.setTextColor(100, 116, 139);
  docPdf.text(`F9: `, col2X, metaY2);
  docPdf.setTextColor(15, 23, 42);
  const f9Val = `${resolvedParties.printedForm9No || '—'}${resolvedParties.printedForm9Expiry ? ` (${resolvedParties.printedForm9Expiry})` : ''}`;
  docPdf.text(f9Val, col2X + (isA5 ? 11 : 14), metaY2, { maxWidth: leftCardW * 0.45 });

  // Right card: Invoice Details
  docPdf.setFillColor(255, 255, 255);
  docPdf.setDrawColor(226, 232, 240);
  docPdf.roundedRect(rightCardX, infoY, rightCardW, infoH, 4, 4, 'FD');

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 5.8 : 6.7);
  docPdf.setTextColor(15, 118, 110);
  docPdf.text('DISPATCH DETAILS', rightCardX + 8, infoY + (isA5 ? 10 : 12));

  const detailRows: Array<[string, string]> = [
    ['Issue Date', inv.issueDate || '—'],
    ['Due Date', inv.dueDate || '—'],
    ['Salesman', inv.salesmanName || '—'],
    ['Booker', inv.bookerName || '—'],
  ];
  detailRows.forEach(([k, v], i) => {
    const ry = infoY + (isA5 ? 22 : 26) + i * (isA5 ? 11 : 13);
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(isA5 ? 6 : 7.2);
    docPdf.setTextColor(100, 116, 139);
    docPdf.text(k, rightCardX + 8, ry);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setTextColor(15, 23, 42);
    docPdf.text(v, rightCardX + rightCardW - 8, ry, { align: 'right', maxWidth: rightCardW * 0.62 });
  });

  // Compute totals cleanly for table summary & totals box
  const whtRateVal = inv.whtRate ?? 0.5;
  const whtAmtVal = inv.whtAmount ?? Number(((inv.subtotal * whtRateVal) / 100).toFixed(2));
  const taxAmtVal = inv.taxAmount ?? 0;
  const sumQty = inv.totalUnits ?? items.reduce((s, i) => s + i.quantity, 0);
  const sumBon = inv.totalBonus ?? items.reduce((s, i) => s + (i.bonus || 0), 0);
  const sumTtl = sumQty + sumBon;
  const sumGross = items.reduce((s, i) => s + (i.grossAmount ?? i.quantity * i.unitPrice), 0);
  const sumDisc = inv.discountTotal ?? items.reduce((s, i) => s + (i.discountAmount || 0), 0);
  const sumDiscFmt = formatDiscountPctAndValue(sumDisc, sumGross);

  const bodyRows = items.map((it, idx) => {
    const qty = it.quantity || 0;
    const bon = it.bonus || 0;
    const ttl = qty + bon;
    const gross = it.grossAmount ?? qty * it.unitPrice;
    const disc = it.discountAmount || 0;
    const discFmt = formatDiscountPctAndValue(disc, gross);
    const wht = it.whtAmount ?? Number(((it.lineTotal * whtRateVal) / 100).toFixed(2));
    return [
      String(idx + 1),
      it.productName,
      it.batchExp || '—',
      it.unitPrice.toFixed(2),
      String(qty),
      String(bon),
      String(ttl),
      gross.toFixed(2),
      disc > 0 ? `${discFmt.pctLabel}\n${discFmt.valueLabel}` : '—',
      wht.toFixed(2),
      it.lineTotal.toFixed(2),
    ];
  });

  bodyRows.push([
    '',
    `Total Items: ${items.length}`,
    `INV# ${inv.invoiceNumber}`,
    '',
    String(sumQty),
    String(sumBon),
    String(sumTtl),
    sumGross.toFixed(2),
    sumDisc > 0 ? `${sumDiscFmt.pctLabel}\n${sumDiscFmt.valueLabel}` : '0',
    whtAmtVal.toFixed(2),
    Math.round(inv.subtotal).toLocaleString('en-US'),
  ]);

  autoTable(docPdf, {
    startY: infoY + infoH + (isA5 ? 10 : 14),
    margin: { left, right: marginX },
    head: [
      [
        '#',
        'ITEM DESCRIPTION',
        'BATCH & EXP',
        'TP / RATE',
        'QTY',
        'BON',
        'TTL',
        'GROSS',
        'DISC %/VAL',
        'WHT',
        'NET AMT',
      ],
    ],
    body: bodyRows,
    theme: 'grid',
    styles: {
      fontSize: isA5 ? 5.6 : 7.3,
      cellPadding: isA5 ? { top: 3, bottom: 3, left: 2.5, right: 2.5 } : { top: 4.5, bottom: 4.5, left: 4, right: 4 },
      lineColor: [226, 232, 240],
      lineWidth: 0.45,
      textColor: [30, 41, 59],
      valign: 'middle',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: isA5 ? 5.2 : 6.7,
      lineColor: [15, 23, 42],
      halign: 'right',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: isA5 ? 14 : 20 },
      1: { halign: 'left' },
      2: { halign: 'left', cellWidth: isA5 ? 48 : 68 },
      3: { halign: 'right' },
      4: { halign: 'right', cellWidth: isA5 ? 20 : 28 },
      5: { halign: 'right', cellWidth: isA5 ? 20 : 28 },
      6: { halign: 'right', cellWidth: isA5 ? 20 : 28 },
      7: { halign: 'right' },
      8: { halign: 'right' },
      9: { halign: 'right' },
      10: { halign: 'right', fontStyle: 'bold', textColor: [15, 23, 42] },
    },
    didParseCell: (data) => {
      if (data.section === 'head' && (data.column.index === 0 || data.column.index === 1 || data.column.index === 2)) {
        data.cell.styles.halign = data.column.index === 0 ? 'center' : 'left';
      }
      if (data.section === 'body' && data.row.index === bodyRows.length - 1) {
        data.cell.styles.fillColor = [241, 245, 249];
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.textColor = [15, 23, 42];
        data.cell.styles.lineColor = [203, 213, 225];
        data.cell.styles.lineWidth = 0.6;
      }
    },
  });

  const tableEndY = (docPdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 240;
  let lowerY = tableEndY + (isA5 ? 10 : 14);
  const totalsW = isA5 ? 168 : 220;
  const totalsX = right - totalsW;
  const notesW = totalsX - left - (isA5 ? 10 : 18);

  // Page overflow protection for summary + footer
  const neededH = isA5 ? 115 : 138;
  if (lowerY + neededH > pageHeight - 16) {
    docPdf.addPage(isA5 ? 'a5' : 'a4', 'portrait');
    lowerY = 30;
  }

  // Left: Amount in words + Notes + Form 2A Warranty
  docPdf.setFillColor(248, 250, 252);
  docPdf.setDrawColor(226, 232, 240);
  docPdf.setLineWidth(0.6);
  const wordsText = inv.amountInWords || '';
  const wordsLines = docPdf.splitTextToSize(wordsText, notesW - 14);
  const wordsBoxH = Math.max(isA5 ? 30 : 36, (isA5 ? 18 : 22) + wordsLines.length * (isA5 ? 8 : 10));
  docPdf.roundedRect(left, lowerY, notesW, wordsBoxH, 4, 4, 'FD');

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 5.6 : 6.5);
  docPdf.setTextColor(15, 118, 110);
  docPdf.text('AMOUNT IN WORDS', left + 8, lowerY + (isA5 ? 10 : 12));
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 6.8 : 8.2);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text(wordsLines, left + 8, lowerY + (isA5 ? 20 : 24));

  let leftCursorY = lowerY + wordsBoxH + (isA5 ? 8 : 10);
  if (inv.notes?.trim()) {
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(isA5 ? 5.8 : 6.8);
    docPdf.setTextColor(100, 116, 139);
    docPdf.text('REMARKS:', left, leftCursorY);
    docPdf.setFont('helvetica', 'normal');
    docPdf.setTextColor(51, 65, 85);
    const noteLines = docPdf.splitTextToSize(inv.notes.trim(), notesW);
    docPdf.text(noteLines.slice(0, 2), left, leftCursorY + (isA5 ? 8 : 10));
    leftCursorY += (isA5 ? 10 : 12) + noteLines.slice(0, 2).length * (isA5 ? 7.5 : 9);
  }

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 6 : 7.2);
  docPdf.setTextColor(15, 23, 42);
  docPdf.text('Warranty: FORM 2A (See Rules 19 & 30)', left, leftCursorY + 2);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(isA5 ? 5.4 : 6.4);
  docPdf.setTextColor(100, 116, 139);
  docPdf.text(
    'Goods sold under standard warranty; verify batch & expiry upon delivery.',
    left,
    leftCursorY + (isA5 ? 10 : 12),
    { maxWidth: notesW }
  );

  // Right: Financial Summary Box
  const summaryRows: Array<{ label: string; value: string; accent?: boolean }> = [
    { label: 'Gross Amount', value: sumGross.toFixed(2) },
  ];
  if (sumDisc > 0) {
    summaryRows.push({
      label: `Discount (${sumDiscFmt.pctLabel})`,
      value: `-${sumDiscFmt.valueLabel}`,
      accent: true,
    });
  }
  summaryRows.push({ label: 'Net Subtotal (TP)', value: inv.subtotal.toFixed(2) });
  if (taxAmtVal > 0) {
    summaryRows.push({ label: 'Sales Tax', value: taxAmtVal.toFixed(2) });
  }
  summaryRows.push({
    label: `Advance Tax 236H (${whtRateVal.toFixed(2)}%)`,
    value: whtAmtVal.toFixed(2),
  });

  const rowH = isA5 ? 12 : 14.5;
  const totalBarH = isA5 ? 24 : 28;
  const totalsCardH = 8 + summaryRows.length * rowH + totalBarH;
  docPdf.setFillColor(255, 255, 255);
  docPdf.setDrawColor(226, 232, 240);
  docPdf.setLineWidth(0.7);
  docPdf.roundedRect(totalsX, lowerY, totalsW, totalsCardH, 4, 4, 'FD');

  summaryRows.forEach((r, idx) => {
    const ry = lowerY + 13 + idx * rowH;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(isA5 ? 6.2 : 7.6);
    docPdf.setTextColor(r.accent ? 15 : 71, r.accent ? 118 : 85, r.accent ? 110 : 105);
    docPdf.text(r.label, totalsX + 8, ry);
    docPdf.setFont('helvetica', 'bold');
    docPdf.setTextColor(r.accent ? 15 : 15, r.accent ? 118 : 23, r.accent ? 110 : 42);
    docPdf.text(r.value, right - 8, ry, { align: 'right' });
  });

  // Solid Slate NET PAYABLE Bar
  const barY = lowerY + totalsCardH - totalBarH;
  docPdf.setFillColor(15, 23, 42);
  docPdf.roundedRect(totalsX, barY, totalsW, totalBarH, 4, 4, 'F');
  docPdf.rect(totalsX, barY, totalsW, 6, 'F'); // square top corners to join cleanly
  docPdf.setTextColor(203, 213, 225);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(isA5 ? 6.5 : 7.8);
  docPdf.text('NET PAYABLE', totalsX + 9, barY + (isA5 ? 15 : 17.5));
  docPdf.setTextColor(255, 255, 255);
  docPdf.setFontSize(isA5 ? 9.5 : 11.5);
  docPdf.text(`PKR ${Math.round(inv.totalAmount).toLocaleString('en-US')}`, right - 9, barY + (isA5 ? 15.5 : 18), {
    align: 'right',
  });

  // Bottom Signature Strip + Quiet Footer
  const sigY = Math.max(lowerY + totalsCardH, leftCursorY + (isA5 ? 20 : 24)) + (isA5 ? 22 : 30);
  const sigLineW = Math.round((contentW - 40) / 3);
  const sigLabels = ['Prepared By', 'Salesman / Delivery', 'Receiver Stamp & Sign'];
  docPdf.setDrawColor(148, 163, 184);
  docPdf.setLineWidth(0.6);
  sigLabels.forEach((lbl, i) => {
    const sx = left + i * (sigLineW + 20);
    docPdf.line(sx, sigY, sx + sigLineW, sigY);
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(isA5 ? 5.8 : 6.9);
    docPdf.setTextColor(100, 116, 139);
    docPdf.text(lbl, sx + sigLineW / 2, sigY + (isA5 ? 9 : 11), { align: 'center' });
  });

  const footY = sigY + (isA5 ? 20 : 25);
  docPdf.setDrawColor(226, 232, 240);
  docPdf.setLineWidth(0.5);
  docPdf.line(left, footY - 8, right, footY - 8);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(isA5 ? 5.5 : 6.6);
  docPdf.setTextColor(148, 163, 184);
  docPdf.text(`${brandName}  ·  Computer Generated Invoice`, left, footY);
  docPdf.text(`INV# ${inv.invoiceNumber}`, right, footY, { align: 'right' });
}

export function exportBulkDistributionInvoicesPdf(
  bundles: Array<{ inv: DistributionInvoicePdfData; items: DistributionInvoicePdfItem[] }>,
  format: 'a4' | 'a5' = 'a4'
): void {
  if (bundles.length === 0) return;
  const isA5 = format === 'a5';
  const docPdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: isA5 ? 'a5' : 'a4',
  });
  bundles.forEach((b, idx) => {
    if (idx > 0) docPdf.addPage(isA5 ? 'a5' : 'a4', 'portrait');
    renderA4A5InvoicePage(docPdf, b.inv, b.items, isA5);
  });
  docPdf.save(`bulk_invoices_${bundles.length}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportCombinedPickingSheetPdf(
  companyName: string,
  sheet: CombinedPickingSheet
): void {
  const docPdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'a4' });
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(14);
  docPdf.text(companyName || 'AL-HARRAM ENTERPRISES', 28, 36);
  docPdf.setFontSize(11);
  docPdf.text('COMBINED DISPATCH / PICKING SHEET (LOAD SUMMARY)', 28, 54);
  docPdf.setFont('helvetica', 'normal');
  docPdf.setFontSize(8.5);
  docPdf.setTextColor(70);
  docPdf.text(
    `Invoices (${sheet.invoiceCount}): ${sheet.invoiceNumbers.join(', ')}`,
    28,
    70,
    { maxWidth: 540 }
  );
  docPdf.text(
    `Generated: ${new Date().toISOString().slice(0, 10)} · Unique Items: ${sheet.totalItems} · Total Paid Qty: ${sheet.totalPaidQty} · Total Bonus: ${sheet.totalBonusQty} · Grand Units: ${sheet.totalUnits}`,
    28,
    88
  );

  autoTable(docPdf, {
    startY: 102,
    margin: { left: 28, right: 28 },
    head: [['S#', 'PRODUCT NAME', 'BATCH & EXP', 'QTY', 'BONUS', 'TOTAL', 'INV #s']],
    body: sheet.rows.map((r, idx) => [
      String(idx + 1),
      r.productName,
      r.batchExp,
      String(r.totalQty),
      String(r.totalBonus),
      String(r.totalUnits),
      r.invoiceNumbers.join(', '),
    ]),
    styles: { fontSize: 7.5, cellPadding: 3, lineColor: [200, 200, 200], lineWidth: 0.4 },
    headStyles: { fillColor: [15, 23, 42], textColor: 255 },
  });

  const finalY = (docPdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 240;
  docPdf.setTextColor(20);
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(8.5);
  docPdf.text('Storekeeper Sign: ____________________', 28, finalY + 34);
  docPdf.text('Rider / Van Sign: ____________________', 330, finalY + 34);
  docPdf.save(`picking_sheet_${sheet.invoiceCount}inv_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function createDistributionInvoicePdfFile(
  inv: DistributionInvoicePdfData,
  items: DistributionInvoicePdfItem[],
  printFormat: 'a4' | 'a5' | 'thermal' = 'a4'
): File {
  const { docPdf, fileName } = buildDistributionInvoicePdfDoc(inv, items, printFormat);
  const blob = docPdf.output('blob');
  return new File([blob], fileName, { type: 'application/pdf' });
}

export function exportDistributionInvoicePdf(
  inv: DistributionInvoicePdfData,
  items: DistributionInvoicePdfItem[],
  printFormat: 'a4' | 'a5' | 'thermal' = 'a4'
): void {
  const { docPdf, fileName } = buildDistributionInvoicePdfDoc(inv, items, printFormat);
  docPdf.save(fileName);
}

export interface PerformanceGradeInfo {
  label: 'Very Good' | 'Good' | 'Average' | 'Bad' | 'Very Bad';
  fillArgb: string;
  fontArgb: string;
  badgeClass: string;
}

export function getPerformanceGrade(pct: number): PerformanceGradeInfo {
  const safe = Number.isFinite(pct) ? pct : 0;
  if (safe >= 200) {
    return {
      label: 'Very Good',
      fillArgb: 'FFBBF7D0',
      fontArgb: 'FF14532D',
      badgeClass: 'bg-emerald-100 text-emerald-900 border-emerald-300',
    };
  }
  if (safe >= 100) {
    return {
      label: 'Good',
      fillArgb: 'FFDCFCE7',
      fontArgb: 'FF166534',
      badgeClass: 'bg-green-100 text-green-800 border-green-300',
    };
  }
  if (safe >= 75) {
    return {
      label: 'Average',
      fillArgb: 'FFFEF3C7',
      fontArgb: 'FF92400E',
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
    };
  }
  if (safe >= 50) {
    return {
      label: 'Bad',
      fillArgb: 'FFFEE2E2',
      fontArgb: 'FF991B1B',
      badgeClass: 'bg-red-100 text-red-800 border-red-300',
    };
  }
  return {
    label: 'Very Bad',
    fillArgb: 'FFFECACA',
    fontArgb: 'FF7F1D1D',
    badgeClass: 'bg-red-200 text-red-950 border-red-400',
  };
}

export interface AutoMailExcelSummaryRow {
  repCode: string;
  repName: string;
  email: string;
  companies: string;
  areas: string;
  plannedAreaToday: string;
  valueTargetPkr: number;
  achievedValuePkr: number;
  valuePct: number;
  unitTargetPacks: number;
  achievedPacks: number;
  unitPct: number;
  todaySalesPkr: number;
}

export interface AutoMailExcelItemRow {
  repName: string;
  prodCode: string;
  prodName: string;
  company: string;
  itemGroup?: string;
  targetPacks: number;
  achievedPacks: number;
  unitPct: number;
  targetValuePkr: number;
  achievedValuePkr: number;
  valuePct: number;
}

export async function exportAutoMailStyledExcel(input: {
  filename: string;
  title: string;
  periodLabel: string;
  summaryRows: AutoMailExcelSummaryRow[];
  itemRows?: AutoMailExcelItemRow[];
}): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Atlas Distribution ERP';
  wb.created = new Date();

  const summarySheet = wb.addWorksheet('AutoMail_Target_Report');
  summarySheet.mergeCells('A1:N1');
  const titleCell = summarySheet.getCell('A1');
  titleCell.value = `${input.title} — ${input.periodLabel}`;
  titleCell.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  summarySheet.getRow(1).height = 26;

  const headers = [
    'MR Code',
    'MR Name',
    'Auto-Mail Email',
    'Companies',
    'Areas',
    'Today Plan',
    'Value Target (PKR)',
    'Achieved Value (PKR)',
    'Value %',
    'Unit Target',
    'Achieved Units',
    'Units %',
    'Today Sales (PKR)',
    'Performance Remark',
  ];
  const headerRow = summarySheet.addRow(headers);
  headerRow.height = 22;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF334155' } },
      bottom: { style: 'thin', color: { argb: 'FF334155' } },
    };
  });

  for (const r of input.summaryRows) {
    const primaryPct = r.valueTargetPkr > 0 ? r.valuePct : r.unitPct;
    const grade = getPerformanceGrade(primaryPct);
    const row = summarySheet.addRow([
      r.repCode,
      r.repName,
      r.email,
      r.companies,
      r.areas,
      r.plannedAreaToday || '—',
      Math.round(r.valueTargetPkr),
      Math.round(r.achievedValuePkr),
      Number(r.valuePct.toFixed(1)),
      Math.round(r.unitTargetPacks),
      Math.round(r.achievedPacks),
      Number(r.unitPct.toFixed(1)),
      Math.round(r.todaySalesPkr),
      grade.label,
    ]);
    row.height = 20;
    [7, 8, 10, 11, 13].forEach((colIdx) => {
      row.getCell(colIdx).numFmt = '#,##0';
      row.getCell(colIdx).alignment = { horizontal: 'right', vertical: 'middle' };
    });
    [9, 12].forEach((colIdx) => {
      row.getCell(colIdx).numFmt = '0.0"%"';
      row.getCell(colIdx).alignment = { horizontal: 'right', vertical: 'middle' };
    });

    // Apply green / amber / red conditional colors on Value %, Units %, and Remark cells
    const valGrade = getPerformanceGrade(r.valuePct);
    const valCell = row.getCell(9);
    valCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: valGrade.fillArgb } };
    valCell.font = { bold: true, color: { argb: valGrade.fontArgb } };

    const unitGrade = getPerformanceGrade(r.unitPct);
    const unitCell = row.getCell(12);
    unitCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: unitGrade.fillArgb } };
    unitCell.font = { bold: true, color: { argb: unitGrade.fontArgb } };

    const remarkCell = row.getCell(14);
    remarkCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grade.fillArgb } };
    remarkCell.font = { bold: true, color: { argb: grade.fontArgb } };
    remarkCell.alignment = { horizontal: 'center', vertical: 'middle' };
  }

  summarySheet.columns = [
    { width: 12 },
    { width: 22 },
    { width: 26 },
    { width: 20 },
    { width: 24 },
    { width: 16 },
    { width: 18 },
    { width: 18 },
    { width: 12 },
    { width: 13 },
    { width: 14 },
    { width: 12 },
    { width: 17 },
    { width: 16 },
  ];

  if (input.itemRows && input.itemRows.length > 0) {
    const itemSheet = wb.addWorksheet('Item_Wise_Targets');
    itemSheet.mergeCells('A1:L1');
    const itemTitle = itemSheet.getCell('A1');
    itemTitle.value = `Item-Wise Target & Achievement Breakdown — ${input.periodLabel}`;
    itemTitle.font = { bold: true, size: 12, color: { argb: 'FF0F172A' } };
    itemSheet.getRow(1).height = 24;

    const iHeader = itemSheet.addRow([
      'MR Name',
      'Item Code',
      'Product Name',
      'Company',
      'Item Group',
      'Target Packs',
      'Achieved Packs',
      'Units %',
      'Value Target',
      'Achieved Value',
      'Value %',
      'Remark',
    ]);
    iHeader.height = 22;
    iHeader.eachCell((cell) => {
      cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    for (const it of input.itemRows) {
      const pct = it.targetPacks > 0 ? it.unitPct : it.valuePct;
      const grade = getPerformanceGrade(pct);
      const row = itemSheet.addRow([
        it.repName,
        it.prodCode,
        it.prodName,
        it.company,
        it.itemGroup || 'Unassigned',
        Math.round(it.targetPacks),
        Math.round(it.achievedPacks),
        Number(it.unitPct.toFixed(1)),
        Math.round(it.targetValuePkr),
        Math.round(it.achievedValuePkr),
        Number(it.valuePct.toFixed(1)),
        grade.label,
      ]);
      row.height = 19;
      [6, 7, 9, 10].forEach((c) => {
        row.getCell(c).numFmt = '#,##0';
        row.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' };
      });
      [8, 11].forEach((c) => {
        row.getCell(c).numFmt = '0.0"%"';
        row.getCell(c).alignment = { horizontal: 'right', vertical: 'middle' };
      });
      const remarkCell = row.getCell(12);
      remarkCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: grade.fillArgb } };
      remarkCell.font = { bold: true, color: { argb: grade.fontArgb } };
      remarkCell.alignment = { horizontal: 'center', vertical: 'middle' };

      const uCell = row.getCell(8);
      const ug = getPerformanceGrade(it.unitPct);
      uCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ug.fillArgb } };
      uCell.font = { bold: true, color: { argb: ug.fontArgb } };
    }

    itemSheet.columns = [
      { width: 20 },
      { width: 12 },
      { width: 28 },
      { width: 14 },
      { width: 18 },
      { width: 14 },
      { width: 15 },
      { width: 11 },
      { width: 15 },
      { width: 15 },
      { width: 11 },
      { width: 15 },
    ];
  }

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = input.filename.endsWith('.xlsx') ? input.filename : `${input.filename}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

