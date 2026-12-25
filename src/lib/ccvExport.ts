import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  CCVDocument,
  CCVInvoiceRef,
  CCVMenuLabel,
  CCVPickChecklistState,
  PRINCIPAL_COMPANIES,
  Product,
  StockBatch,
} from '../types/erp';
import {
  buildConsolidatedStockSummary,
  CCV_CHECKLIST_STAGES,
  CCVGroupedReportRow,
  CCVReportType,
  formatCcvCopyBadge,
  formatCcvTimestamp,
  makeCcvItemCheckKey,
} from './ccvEngine';
import { formatMoney } from './rbac';

function formatNum(val: number): string {
  return Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function formatVal(val: number): string {
  return Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

export function exportCcvPdf(params: {
  ccv: CCVDocument;
  companyName: string;
  ccvLabel?: CCVMenuLabel;
  includeBreakup?: boolean;
  companyOrder?: string[];
  stockBatches?: StockBatch[];
  products?: Product[];
  printedAt?: Date;
  copyNumber?: number;
  checklist?: CCVPickChecklistState;
  mode?: 'download' | 'print';
}): void {
  const {
    ccv,
    companyName,
    ccvLabel = 'CCV',
    includeBreakup = false,
    companyOrder = [...PRINCIPAL_COMPANIES],
    stockBatches = [],
    products = [],
    printedAt = new Date(),
    copyNumber = 1,
    checklist,
    mode = 'download',
  } = params;

  const summary = buildConsolidatedStockSummary(ccv.invoices || [], companyOrder, {
    stockBatches,
    products,
  });
  const checkedSet = new Set(checklist?.checkedKeys || []);
  const copyBadge = formatCcvCopyBadge(copyNumber);
  const isReprint = copyNumber >= 2;
  const createdLabel = formatCcvTimestamp(ccv.createdAt || ccv.ccvDate);
  const printedLabel = formatCcvTimestamp(printedAt);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 8;

  // Compact Header Banner (leaves maximum vertical space for items)
  doc.setFillColor(15, 23, 42);
  doc.rect(marginX, 7, pageWidth - marginX * 2, 12.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(companyName.toUpperCase(), marginX + 3, 12.2);
  doc.setFontSize(7.2);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `CONSOLIDATED CHALLAN VOUCHER (${ccvLabel.toUpperCase()}) — BATCH, EXPIRY & LIVE REMAINING STOCK`,
    marginX + 3,
    16.8
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(ccv.ccvNumber, pageWidth - marginX - 3, 12.2, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.text(
    `Status: ${ccv.status}  |  ${isReprint ? `${copyBadge} (REPRINT)` : 'ORIGINAL'}`,
    pageWidth - marginX - 3,
    16.8,
    { align: 'right' }
  );

  // Compact 2-Row Metadata Strip (includes Create Time + small Print Time)
  doc.setTextColor(15, 23, 42);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.rect(marginX, 20.5, pageWidth - marginX * 2, 13, 'FD');

  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'bold');
  doc.text('Date:', marginX + 2.5, 25);
  doc.text('Area:', marginX + 42, 25);
  doc.text('Salesman:', marginX + 94, 25);
  doc.text('Receiver:', marginX + 142, 25);

  doc.text('Created:', marginX + 2.5, 30.2);
  doc.text('By:', marginX + 52, 30.2);
  doc.text('Remarks:', marginX + 94, 30.2);
  doc.setFontSize(6.0);
  doc.setTextColor(71, 85, 105);
  doc.text('Print:', marginX + 150, 30.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(15, 23, 42);
  doc.text(ccv.ccvDate || '—', marginX + 10.5, 25);
  doc.text((ccv.area || 'All Areas').slice(0, 28), marginX + 50, 25);
  doc.text((ccv.salesmanName || 'Unassigned').slice(0, 24), marginX + 108, 25);
  const receiverLabel = ccv.handover ? ccv.handover.receiverName : 'Pending';
  doc.text(receiverLabel.slice(0, 24), marginX + 155.5, 25);

  doc.text(createdLabel, marginX + 14, 30.2);
  doc.text((ccv.createdByName || 'Staff').slice(0, 24), marginX + 57.5, 30.2);
  doc.text((ccv.remarks || '—').slice(0, 30), marginX + 107, 30.2);
  doc.setFontSize(6.0);
  doc.setTextColor(71, 85, 105);
  doc.text(printedLabel, marginX + 158, 30.2);

  let cursorY = 36;

  // Company-separated dense Stock Sections (fits far more items per page)
  for (const section of summary.companies) {
    if (cursorY > pageHeight - 28) {
      doc.addPage();
      cursorY = 10;
    }

    doc.setFillColor(226, 232, 240);
    doc.setDrawColor(148, 163, 184);
    doc.rect(marginX, cursorY, pageWidth - marginX * 2, 5.6, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`COMPANY: ${section.company}`, marginX + 2.5, cursorY + 3.9);
    doc.setFontSize(6.8);
    doc.text(
      `Items: ${section.items.length}  |  Qty: ${formatNum(section.subtotalQty)}  |  Bonus: ${formatNum(section.subtotalBonus)}  |  Total: ${formatNum(section.subtotalUnits)}  |  Value: ${formatVal(section.subtotalAmount)}`,
      pageWidth - marginX - 2.5,
      cursorY + 3.9,
      { align: 'right' }
    );
    cursorY += 6.1;

    const headRow = [
      [
        'Chk',
        'Item Code',
        'Item Name',
        'Batch',
        'Expiry',
        'Qty',
        'Bonus',
        'Total',
        'Rem. Stock',
        'Value',
      ],
    ];

    const bodyRows = section.items.map((item) => {
      const checkKey = makeCcvItemCheckKey(section.company, item.prodCode, item.prodName, item.batch);
      const isChecked = checkedSet.has(checkKey);
      const nameCell = includeBreakup
        ? `${item.prodName}\n[${item.breakup
            .map((b) => `#${b.invoiceNo}:${formatNum(b.qty)}${b.bonus > 0 ? `+${formatNum(b.bonus)}` : ''}`)
            .join(', ')}]`
        : item.prodName;
      return [
        isChecked ? '[X]' : '[ ]',
        item.prodCode || '—',
        nameCell,
        item.batch || '—',
        item.expiry || '—',
        formatNum(item.totalQty),
        formatNum(item.totalBonus),
        formatNum(item.totalUnits),
        item.remainingStock !== null ? formatNum(item.remainingStock) : '—',
        formatVal(item.totalAmount),
      ];
    });

    bodyRows.push([
      '',
      '',
      `Subtotal (${section.company})`,
      '',
      '',
      formatNum(section.subtotalQty),
      formatNum(section.subtotalBonus),
      formatNum(section.subtotalUnits),
      '',
      formatVal(section.subtotalAmount),
    ]);

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, top: 8, bottom: 10 },
      head: headRow,
      body: bodyRows,
      theme: 'grid',
      rowPageBreak: 'avoid',
      styles: {
        fontSize: 6.7,
        cellPadding: { top: 0.9, right: 1.1, bottom: 0.9, left: 1.1 },
        lineWidth: 0.15,
        lineColor: [203, 213, 225],
        textColor: [15, 23, 42],
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 6.4,
        cellPadding: { top: 1.1, right: 1.1, bottom: 1.1, left: 1.1 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === bodyRows.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
        }
        // Highlight checked item tick box in emerald
        if (
          data.section === 'body' &&
          data.row.index < bodyRows.length - 1 &&
          data.column.index === 0 &&
          data.cell.text[0] === '[X]'
        ) {
          data.cell.styles.textColor = [5, 122, 85];
          data.cell.styles.fontStyle = 'bold';
        }
        // Highlight missing batch/expiry subtly
        if (
          data.section === 'body' &&
          data.row.index < bodyRows.length - 1 &&
          (data.column.index === 3 || data.column.index === 4) &&
          data.cell.text[0] === '—'
        ) {
          data.cell.styles.textColor = [180, 83, 9];
          data.cell.styles.fontStyle = 'bold';
        }
      },
      columnStyles: {
        0: { cellWidth: 8, halign: 'center', fontSize: 6.0 },
        1: { cellWidth: 19 },
        2: { cellWidth: 'auto' },
        3: { cellWidth: 20 },
        4: { cellWidth: 15, halign: 'center' },
        5: { cellWidth: 11.5, halign: 'right' },
        6: { cellWidth: 11.5, halign: 'right' },
        7: { cellWidth: 12.5, halign: 'right', fontStyle: 'bold' },
        8: { cellWidth: 16.5, halign: 'right' },
        9: { cellWidth: 19.5, halign: 'right' },
      },
    });

    const lastAuto = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    cursorY = (lastAuto?.finalY || cursorY) + 3.2;
  }

  // Bottom Section: Compact Included Invoices List & Grand Total
  if (cursorY > pageHeight - 36) {
    doc.addPage();
    cursorY = 10;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`INCLUDED INVOICES (${summary.invoiceList.length})`, marginX, cursorY + 2);
  cursorY += 3.2;

  const invBody = summary.invoiceList.map((inv, idx) => [
    String(idx + 1),
    inv.invoiceNo,
    inv.invoiceDate,
    inv.custName,
    inv.area,
    inv.salesmanName,
    formatMoney(inv.amount, 'PKR'),
  ]);
  invBody.push([
    '',
    'GRAND TOTAL',
    `${summary.invoiceList.length} Inv`,
    `Qty: ${formatNum(summary.grandTotalQty)} + Bon: ${formatNum(summary.grandTotalBonus)} = ${formatNum(summary.grandTotalUnits)}`,
    '',
    '',
    formatMoney(summary.grandTotalAmount, 'PKR'),
  ]);

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, top: 8, bottom: 10 },
    head: [['#', 'Invoice No', 'Date', 'Customer', 'Area', 'Salesman', 'Amount']],
    body: invBody,
    theme: 'grid',
    styles: {
      fontSize: 6.7,
      cellPadding: { top: 0.9, right: 1.2, bottom: 0.9, left: 1.2 },
      textColor: [15, 23, 42],
      lineWidth: 0.15,
      lineColor: [203, 213, 225],
    },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', fontSize: 6.5 },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === invBody.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
    columnStyles: {
      0: { cellWidth: 7, halign: 'center' },
      1: { cellWidth: 22 },
      2: { cellWidth: 18 },
      3: { cellWidth: 'auto' },
      4: { cellWidth: 24 },
      5: { cellWidth: 24 },
      6: { cellWidth: 26, halign: 'right' },
    },
  });

  const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
  let verifyY = (lastTable?.finalY || cursorY) + 4;
  if (verifyY > pageHeight - 28) {
    doc.addPage();
    verifyY = 12;
  }

  // Ultra-slim Pick / Pack / Load Verification Strip
  const boxW = (pageWidth - marginX * 2) / CCV_CHECKLIST_STAGES.length;
  doc.setDrawColor(148, 163, 184);
  doc.setFillColor(248, 250, 252);
  doc.rect(marginX, verifyY, pageWidth - marginX * 2, 8.5, 'FD');
  CCV_CHECKLIST_STAGES.forEach((stage, i) => {
    const x = marginX + i * boxW;
    if (i > 0) doc.line(x, verifyY, x, verifyY + 8.5);
    const rec = checklist?.stages?.[stage.key];
    doc.setFontSize(6.4);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(rec?.done ? 5 : 15, rec?.done ? 122 : 23, rec?.done ? 85 : 42);
    doc.text(`${rec?.done ? '[X]' : '[ ]'} ${stage.label.toUpperCase()}`, x + 2, verifyY + 3.6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.7);
    doc.setTextColor(71, 85, 105);
    const metaText = rec?.done
      ? `${(rec.byName || 'Staff').slice(0, 18)} · ${rec.at ? formatCcvTimestamp(rec.at) : ''}`
      : 'Name / Sign: ________________';
    doc.text(metaText, x + 2, verifyY + 7.1);
  });

  const sigY = verifyY + 16.5;
  doc.setFontSize(7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  doc.line(marginX, sigY, marginX + 48, sigY);
  doc.text(`Prepared By: ${ccv.createdByName || 'Staff'}`, marginX, sigY + 3.5);

  doc.line(marginX + 70, sigY, marginX + 118, sigY);
  doc.text('Warehouse Checked By', marginX + 70, sigY + 3.5);

  doc.line(marginX + 140, sigY, pageWidth - marginX, sigY);
  doc.text(
    ccv.handover ? `Received By: ${ccv.handover.receiverName}` : 'Receiver Signature & Date',
    marginX + 140,
    sigY + 3.5
  );

  // Small print timestamp, page numbers & subtle translucent COPY #N watermark on every page
  const totalPages = doc.getNumberOfPages();
  const docWithGState = doc as unknown as {
    GState?: new (opts: { opacity: number }) => unknown;
    setGState?: (g: unknown) => void;
    saveGraphicsState?: () => void;
    restoreGraphicsState?: () => void;
  };
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);

    if (isReprint) {
      const canOpacity =
        typeof docWithGState.GState === 'function' &&
        typeof docWithGState.setGState === 'function' &&
        typeof docWithGState.saveGraphicsState === 'function' &&
        typeof docWithGState.restoreGraphicsState === 'function';
      if (canOpacity) {
        docWithGState.saveGraphicsState!();
        docWithGState.setGState!(new docWithGState.GState!({ opacity: 0.12 }));
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(46);
      doc.setTextColor(canOpacity ? 190 : 235, canOpacity ? 18 : 220, canOpacity ? 60 : 224);
      doc.text(`${copyBadge} · REPRINT`, pageWidth / 2, pageHeight / 2 + 18, {
        align: 'center',
        angle: 35,
      });
      if (canOpacity) {
        docWithGState.restoreGraphicsState!();
      }
    }

    doc.setFontSize(5.8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Created: ${createdLabel}  |  Printed: ${printedLabel}  |  ${isReprint ? `${copyBadge} (REPRINT)` : 'ORIGINAL'}  (Live remaining stock as of print time)`,
      marginX,
      pageHeight - 4
    );
    doc.text(`Page ${p} / ${totalPages}`, pageWidth - marginX, pageHeight - 4, { align: 'right' });
  }

  if (mode === 'print') {
    doc.autoPrint();
  }
  doc.save(`${ccv.ccvNumber}.pdf`);
}

export function exportCcvReportPdf(params: {
  title: string;
  companyName: string;
  reportType: CCVReportType;
  ccvs: CCVDocument[];
  groupedRows: CCVGroupedReportRow[];
  unassignedInvoices: CCVInvoiceRef[];
}): void {
  const { title, companyName, reportType, ccvs, groupedRows, unassignedInvoices } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(`${companyName} — ${title}`, 14, 15);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Generated: ${new Date().toLocaleString()}`, 14, 21);

  if (reportType === 'unassigned_invoices') {
    autoTable(doc, {
      startY: 26,
      head: [['Invoice No', 'Date', 'Customer', 'Area', 'Salesman', 'Source', 'Amount']],
      body: unassignedInvoices.map((inv) => [
        inv.invoiceNo,
        inv.invoiceDate,
        inv.custName,
        inv.area,
        inv.salesmanName,
        inv.source === 'manual_invoice' ? 'Invoice' : 'Distribution',
        formatMoney(inv.amount, 'PKR'),
      ]),
      styles: { fontSize: 8 },
    });
  } else if (reportType === 'ccv_wise' || reportType === 'pending_handover') {
    autoTable(doc, {
      startY: 26,
      head: [['CCV No', 'Date', 'Area', 'Salesman', 'Invoices', 'Units', 'Amount', 'Status', 'Receiver']],
      body: ccvs.map((c) => [
        c.ccvNumber,
        c.ccvDate,
        c.area,
        c.salesmanName,
        String(c.invoiceCount),
        formatNum((c.totalUnits || 0) + (c.totalBonus || 0)),
        formatMoney(c.totalAmount, 'PKR'),
        c.status,
        c.handover?.receiverName || '—',
      ]),
      styles: { fontSize: 8 },
    });
  } else {
    autoTable(doc, {
      startY: 26,
      head: [['Group', 'CCV Count', 'Invoices', 'Total Units', 'Pending', 'Handed Over', 'Total Amount']],
      body: groupedRows.map((r) => [
        r.groupKey,
        String(r.ccvCount),
        String(r.invoiceCount),
        formatNum(r.totalUnits),
        String(r.pendingCount),
        String(r.handedOverCount),
        formatMoney(r.totalAmount, 'PKR'),
      ]),
      styles: { fontSize: 8 },
    });
  }

  doc.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`);
}

export function exportCcvReportExcel(params: {
  title: string;
  reportType: CCVReportType;
  ccvs: CCVDocument[];
  groupedRows: CCVGroupedReportRow[];
  unassignedInvoices: CCVInvoiceRef[];
}): void {
  const { title, reportType, ccvs, groupedRows, unassignedInvoices } = params;
  let rows: Record<string, unknown>[] = [];

  if (reportType === 'unassigned_invoices') {
    rows = unassignedInvoices.map((inv) => ({
      'Invoice No': inv.invoiceNo,
      Date: inv.invoiceDate,
      Customer: inv.custName,
      'Cust Code': inv.custCode,
      Area: inv.area,
      Salesman: inv.salesmanName,
      Source: inv.source,
      Amount: inv.amount,
    }));
  } else if (reportType === 'ccv_wise' || reportType === 'pending_handover') {
    rows = ccvs.map((c) => ({
      'CCV Number': c.ccvNumber,
      Date: c.ccvDate,
      Area: c.area,
      Salesman: c.salesmanName,
      Invoices: c.invoiceCount,
      Units: (c.totalUnits || 0) + (c.totalBonus || 0),
      Amount: c.totalAmount,
      Status: c.status,
      Receiver: c.handover?.receiverName || '',
      'Receiver Mobile': c.handover?.receiverMobile || '',
      'Handover At': c.handover?.handoverAt || '',
    }));
  } else {
    rows = groupedRows.map((r) => ({
      Group: r.groupKey,
      'CCV Count': r.ccvCount,
      Invoices: r.invoiceCount,
      'Total Units': r.totalUnits,
      Pending: r.pendingCount,
      'Handed Over': r.handedOverCount,
      'Total Amount': r.totalAmount,
    }));
  }

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'CCV Report');
  XLSX.writeFile(wb, `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.xlsx`);
}
