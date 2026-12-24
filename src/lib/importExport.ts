import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { AccountOnMode } from '../types/erp';
import { resolveInvoiceParties } from './dualAccount';
import { formatDiscountPctAndValue } from './opsEnhancementsEngine';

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
  ccv?: string;
  invoiceNumber: string;
  issueDate: string;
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

  // 80mm Thermal Receipt layout (~226pt wide)
  if (printFormat === 'thermal') {
    const receiptW = 226;
    const estH = Math.max(360, 220 + items.length * 36);
    const docPdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [receiptW, estH] });
    const left = 10;
    const right = receiptW - 10;
    let y = 18;

    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(11);
    docPdf.text('TAX / CASH INVOICE', receiptW / 2, y, { align: 'center' });
    y += 14;
    docPdf.setFontSize(8.5);
    docPdf.text(`INV# ${inv.invoiceNumber}`, left, y);
    docPdf.text(`${inv.issueDate}`, right, y, { align: 'right' });
    y += 11;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(7.5);
    docPdf.text(
      `Party: ${resolvedParties.printedCode ? `${resolvedParties.printedCode}-` : ''}${resolvedParties.printedName}`,
      left,
      y,
      { maxWidth: receiptW - 20 }
    );
    y += 18;
    docPdf.text(`Salesman: ${inv.salesmanName || '—'}`, left, y);
    docPdf.text(`CCV: ${inv.ccv?.trim() || 'Unposted'}`, right, y, { align: 'right' });
    y += 8;
    docPdf.setLineDashPattern([2, 2], 0);
    docPdf.line(left, y, right, y);
    docPdf.setLineDashPattern([], 0);
    y += 10;

    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(7);
    docPdf.text('ITEM', left, y);
    docPdf.text('QTY', right - 58, y, { align: 'right' });
    docPdf.text('RATE', right - 30, y, { align: 'right' });
    docPdf.text('NET', right, y, { align: 'right' });
    y += 6;
    docPdf.line(left, y, right, y);
    y += 10;

    docPdf.setFont('helvetica', 'normal');
    items.forEach((it) => {
      const nameLines = docPdf.splitTextToSize(it.productName, receiptW - 20);
      docPdf.text(nameLines[0] || '', left, y);
      y += 9;
      const qtyTxt = `${it.quantity}${it.bonus ? `+${it.bonus}b` : ''}`;
      const gross = it.grossAmount ?? it.quantity * it.unitPrice;
      const disc = it.discountAmount || 0;
      const discFmt = formatDiscountPctAndValue(disc, gross);
      docPdf.text(it.batchExp ? `B:${it.batchExp}` : '', left, y);
      docPdf.text(qtyTxt, right - 58, y, { align: 'right' });
      docPdf.text(it.unitPrice.toFixed(0), right - 30, y, { align: 'right' });
      docPdf.text(Math.round(it.lineTotal).toLocaleString('en-US'), right, y, { align: 'right' });
      if (disc > 0) {
        y += 8;
        docPdf.setFontSize(6.5);
        docPdf.text(`Disc: ${discFmt.pctLabel} (${discFmt.valueLabel})`, right, y, { align: 'right' });
        docPdf.setFontSize(7.5);
      }
      y += 12;
    });

    docPdf.line(left, y, right, y);
    y += 11;
    const thermalGrossSum = items.reduce((s, i) => s + (i.grossAmount ?? i.quantity * i.unitPrice), 0);
    const thermalDiscSum = inv.discountTotal ?? items.reduce((s, i) => s + (i.discountAmount || 0), 0);
    const thermalDiscFmt = formatDiscountPctAndValue(thermalDiscSum, thermalGrossSum);
    const whtRateVal = inv.whtRate ?? 0.5;
    const whtAmtVal = inv.whtAmount ?? Number(((inv.subtotal * whtRateVal) / 100).toFixed(2));
    docPdf.setFontSize(7.5);
    if (thermalDiscSum > 0) {
      docPdf.text(`Discount (${thermalDiscFmt.pctLabel}):`, left, y);
      docPdf.text(`-${thermalDiscFmt.valueLabel}`, right, y, { align: 'right' });
      y += 10;
    }
    docPdf.text('Subtotal:', left, y);
    docPdf.text(Math.round(inv.subtotal).toLocaleString('en-US'), right, y, { align: 'right' });
    y += 10;
    docPdf.text(`WHT (${whtRateVal.toFixed(2)}%):`, left, y);
    docPdf.text(whtAmtVal.toFixed(2), right, y, { align: 'right' });
    y += 12;
    docPdf.setFont('helvetica', 'bold');
    docPdf.setFontSize(10);
    docPdf.text('TOTAL:', left, y);
    docPdf.text(`PKR ${Math.round(inv.totalAmount).toLocaleString('en-US')}`, right, y, { align: 'right' });
    y += 14;
    docPdf.setFont('helvetica', 'normal');
    docPdf.setFontSize(6.5);
    docPdf.text('Warranty: FORM 2A (Rules 19 & 30)', receiptW / 2, y, { align: 'center' });
    y += 10;
    docPdf.text('Thank you for your business!', receiptW / 2, y, { align: 'center' });

    return { docPdf, fileName: `invoice_${inv.invoiceNumber}_thermal.pdf` };
  }

  const isA5 = printFormat === 'a5';
  const docPdf = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: isA5 ? 'a5' : 'a4',
  });
  const pageWidth = docPdf.internal.pageSize.getWidth();
  const left = isA5 ? 18 : 28;
  const right = pageWidth - (isA5 ? 18 : 28);
  const boxW = right - left;

  // Top Header: CCV + INVOICE
  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(10);
  docPdf.text(`CCV: ${inv.ccv?.trim() || 'Unposted'}`, left, 32);

  docPdf.setFontSize(16);
  docPdf.text('INVOICE', pageWidth / 2, 32, { align: 'center' });

  // Outer Metadata Box
  docPdf.setDrawColor(60);
  docPdf.setLineWidth(0.7);
  docPdf.rect(left, 40, boxW, 88);

  const midX = isA5 ? left + Math.round(boxW * 0.48) : left + 300;
  docPdf.setFontSize(isA5 ? 9.5 : 11);
  docPdf.setFont('helvetica', 'bold');
  docPdf.text(`INV# ${inv.invoiceNumber}`, left + 6, 55);

  docPdf.setFontSize(isA5 ? 7.5 : 9);
  docPdf.text(`Date: ${inv.issueDate}`, isA5 ? left + 100 : left + 165, 55);
  docPdf.setFont('helvetica', 'normal');
  docPdf.text(`Booker: ${inv.bookerName || ''}`, midX, 55);
  docPdf.text(`Lic# ${resolvedParties.printedLicenseNo || '—'}`, right - 6, 55, { align: 'right' });

  docPdf.setFont('helvetica', 'bold');
  const partyLine = `Party: ${resolvedParties.printedCode ? `${resolvedParties.printedCode}-` : ''}${resolvedParties.printedName}`;
  docPdf.text(partyLine, left + 6, 70, { maxWidth: isA5 ? boxW * 0.55 : 280 });
  docPdf.setFont('helvetica', 'normal');
  docPdf.text(`Saleman: ${inv.salesmanName || '—'}`, midX, 70);
  docPdf.text(`Exp: ${resolvedParties.printedLicenseExpiry || '—'}`, right - 6, 70, { align: 'right' });

  docPdf.text(`Address: ${resolvedParties.printedAddress || '—'}`, left + 6, 84, { maxWidth: boxW - 12 });
  docPdf.text(`NTN: ${resolvedParties.printedNtn || '—'}`, left + 6, 97);
  docPdf.text(`Type: ${resolvedParties.printedType || 'Pharmacy'}`, left + 6, 110);
  docPdf.text(
    `Form 9: ${resolvedParties.printedForm9No || '—'}${resolvedParties.printedForm9Expiry ? ` (Exp: ${resolvedParties.printedForm9Expiry})` : ''}`,
    left + 6,
    122
  );

  // Line items table matching exact columns
  const bodyRows = items.map((it, idx) => {
    const qty = it.quantity || 0;
    const bon = it.bonus || 0;
    const ttl = qty + bon;
    const gross = it.grossAmount ?? qty * it.unitPrice;
    const disc = it.discountAmount || 0;
    const discFmt = formatDiscountPctAndValue(disc, gross);
    const wht = it.whtAmount ?? Number(((it.lineTotal * (inv.whtRate ?? 0.5)) / 100).toFixed(2));
    return [
      String(idx + 1),
      it.productName,
      it.batchExp || '—',
      it.unitPrice.toFixed(2),
      String(qty),
      String(bon),
      String(ttl),
      gross.toFixed(2),
      disc > 0 ? `${discFmt.pctLabel}\n${discFmt.valueLabel}` : '',
      `WHT: ${wht.toFixed(2)}`,
      it.lineTotal.toFixed(2),
    ];
  });

  const sumQty = inv.totalUnits ?? items.reduce((s, i) => s + i.quantity, 0);
  const sumBon = inv.totalBonus ?? items.reduce((s, i) => s + (i.bonus || 0), 0);
  const sumTtl = sumQty + sumBon;
  const sumGross = items.reduce((s, i) => s + (i.grossAmount ?? i.quantity * i.unitPrice), 0);
  const sumDisc = inv.discountTotal ?? items.reduce((s, i) => s + (i.discountAmount || 0), 0);
  const sumDiscFmt = formatDiscountPctAndValue(sumDisc, sumGross);

  bodyRows.push([
    `Items: ${items.length}`,
    `<<INV# ${inv.invoiceNumber}>>`,
    '',
    '',
    String(sumQty),
    String(sumBon),
    String(sumTtl),
    inv.subtotal.toFixed(2),
    sumDisc > 0 ? `${sumDiscFmt.pctLabel}\n${sumDiscFmt.valueLabel}` : '0',
    '0',
    Math.round(inv.subtotal).toLocaleString('en-US'),
  ]);

  autoTable(docPdf, {
    startY: 134,
    margin: { left, right: isA5 ? 18 : 28 },
    head: [
      [
        'S#',
        'ITEM',
        'BATCH & EXP',
        'TP / RATE',
        'QTY',
        'BON',
        'TTL',
        'GROSS AMT',
        'DISC (%/VAL)',
        'TAX',
        'NET',
      ],
    ],
    body: bodyRows,
    styles: {
      fontSize: isA5 ? 5.6 : 7.2,
      cellPadding: isA5 ? 2 : 3,
      lineColor: [180, 180, 180],
      lineWidth: 0.4,
      textColor: 20,
    },
    headStyles: { fillColor: [241, 245, 249], textColor: 15, fontStyle: 'bold' },
    didParseCell: (data) => {
      if (data.row.index === bodyRows.length - 1) {
        data.cell.styles.fillColor = [226, 232, 240];
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });

  const finalY = (docPdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 240;
  const whtRateVal = inv.whtRate ?? 0.5;
  const whtAmtVal = inv.whtAmount ?? Number(((inv.subtotal * whtRateVal) / 100).toFixed(2));

  docPdf.setFontSize(8.5);
  docPdf.setFont('helvetica', 'normal');
  docPdf.text(
    `Withholding / Advance Tax u/s 236H On Net Total @ ${whtRateVal.toFixed(2)}% on ${inv.subtotal.toFixed(0)}`,
    right - 80,
    finalY + 16,
    { align: 'right' }
  );
  docPdf.text(whtAmtVal.toFixed(2), right - 6, finalY + 16, { align: 'right' });

  docPdf.setFontSize(9);
  docPdf.text(`Inv Total In Words: ${inv.amountInWords || ''}`, left, finalY + 36, { maxWidth: 340 });

  docPdf.setFont('helvetica', 'bold');
  docPdf.setFontSize(12);
  docPdf.text(`INV Total: ${Math.round(inv.totalAmount).toLocaleString('en-US')}`, right, finalY + 36, {
    align: 'right',
  });

  docPdf.setFontSize(8.5);
  docPdf.text('Warranty: FORM 2A (See Rules 19 and 30)', left, finalY + 62);
  docPdf.text(`INV# ${inv.invoiceNumber}`, right, finalY + 62, { align: 'right' });

  return { docPdf, fileName: `invoice_${inv.invoiceNumber}${isA5 ? '_a5' : ''}.pdf` };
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

