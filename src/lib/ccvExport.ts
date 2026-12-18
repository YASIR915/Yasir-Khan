import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { CCVDocument, CCVInvoiceRef, CCVMenuLabel, PRINCIPAL_COMPANIES } from '../types/erp';
import {
  buildConsolidatedStockSummary,
  CCVGroupedReportRow,
  CCVReportType,
} from './ccvEngine';
import { formatMoney } from './rbac';

function formatNum(val: number): string {
  return Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: val % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function exportCcvPdf(params: {
  ccv: CCVDocument;
  companyName: string;
  ccvLabel?: CCVMenuLabel;
  includeBreakup?: boolean;
  companyOrder?: string[];
  mode?: 'download' | 'print';
}): void {
  const {
    ccv,
    companyName,
    ccvLabel = 'CCV',
    includeBreakup = false,
    companyOrder = [...PRINCIPAL_COMPANIES],
    mode = 'download',
  } = params;

  const summary = buildConsolidatedStockSummary(ccv.invoices || [], companyOrder);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 12;

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(marginX, 10, pageWidth - marginX * 2, 16, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(companyName.toUpperCase(), marginX + 4, 16.5);
  doc.setFontSize(9.5);
  doc.text(`CONSOLIDATED CHALLAN VOUCHER (${ccvLabel.toUpperCase()}) — STOCK & INVOICE SUMMARY`, marginX + 4, 22.5);

  doc.setFontSize(11);
  doc.text(ccv.ccvNumber, pageWidth - marginX - 4, 17, { align: 'right' });
  doc.setFontSize(8.5);
  doc.text(`Status: ${ccv.status}`, pageWidth - marginX - 4, 22.5, { align: 'right' });

  // CCV Metadata Grid
  doc.setTextColor(15, 23, 42);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.rect(marginX, 28, pageWidth - marginX * 2, 22, 'FD');

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'bold');
  doc.text('Date:', marginX + 3, 33.5);
  doc.text('Area:', marginX + 3, 39.5);
  doc.text('Remarks:', marginX + 3, 45.5);

  doc.text('Salesman / Booker:', marginX + 75, 33.5);
  doc.text('Created By:', marginX + 75, 39.5);
  doc.text('Receiver / Handover:', marginX + 75, 45.5);

  doc.setFont('helvetica', 'normal');
  doc.text(ccv.ccvDate || '—', marginX + 18, 33.5);
  doc.text(ccv.area || 'All Areas', marginX + 18, 39.5);
  doc.text((ccv.remarks || '—').slice(0, 42), marginX + 18, 45.5);

  doc.text(ccv.salesmanName || 'Unassigned', marginX + 107, 33.5);
  doc.text(ccv.createdByName || 'Staff', marginX + 107, 39.5);
  const receiverLabel = ccv.handover
    ? `${ccv.handover.receiverName}${ccv.handover.receiverMobile ? ` (${ccv.handover.receiverMobile})` : ''}`
    : 'Pending Handover';
  doc.text(receiverLabel.slice(0, 40), marginX + 107, 45.5);

  let cursorY = 55;

  // Company-separated Stock Sections (e.g. LISKO heading -> its items A-Z, then STERIES heading -> its items A-Z)
  for (const section of summary.companies) {
    if (cursorY > 255) {
      doc.addPage();
      cursorY = 14;
    }

    doc.setFillColor(226, 232, 240);
    doc.setDrawColor(148, 163, 184);
    doc.rect(marginX, cursorY, pageWidth - marginX * 2, 7.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`COMPANY: ${section.company}`, marginX + 3, cursorY + 5.2);
    doc.setFontSize(8.5);
    doc.text(
      `Items: ${section.items.length}  |  Qty: ${formatNum(section.subtotalQty)}  |  Bonus: ${formatNum(section.subtotalBonus)}  |  Total Units: ${formatNum(section.subtotalUnits)}`,
      pageWidth - marginX - 3,
      cursorY + 5.2,
      { align: 'right' }
    );
    cursorY += 8.5;

    const headRow = includeBreakup
      ? [['#', 'Company', 'Item Name (A-Z)', 'Total Qty', 'Bonus', 'Units', 'Invoice-wise Breakup']]
      : [['#', 'Company', 'Item Name (A-Z)', 'Code', 'Total Qty', 'Bonus', 'Total Units']];

    const bodyRows = section.items.map((item, idx) => {
      if (includeBreakup) {
        const breakupStr = item.breakup
          .map((b) => `#${b.invoiceNo}: ${formatNum(b.qty)}${b.bonus > 0 ? `+${formatNum(b.bonus)}` : ''}`)
          .join(', ');
        return [
          String(idx + 1),
          section.company,
          item.prodName,
          formatNum(item.totalQty),
          formatNum(item.totalBonus),
          formatNum(item.totalUnits),
          breakupStr,
        ];
      }
      return [
        String(idx + 1),
        section.company,
        item.prodName,
        item.prodCode || '—',
        formatNum(item.totalQty),
        formatNum(item.totalBonus),
        formatNum(item.totalUnits),
      ];
    });

    bodyRows.push(
      includeBreakup
        ? [
            '',
            section.company,
            `Subtotal (${section.company})`,
            formatNum(section.subtotalQty),
            formatNum(section.subtotalBonus),
            formatNum(section.subtotalUnits),
            '',
          ]
        : [
            '',
            section.company,
            `Subtotal (${section.company})`,
            '',
            formatNum(section.subtotalQty),
            formatNum(section.subtotalBonus),
            formatNum(section.subtotalUnits),
          ]
    );

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX },
      head: headRow,
      body: bodyRows,
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 1.8, textColor: [15, 23, 42] },
      headStyles: { fillColor: [51, 65, 85], textColor: 255, fontStyle: 'bold' },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === bodyRows.length - 1) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
        }
      },
      columnStyles: includeBreakup
        ? {
            0: { cellWidth: 8, halign: 'center' },
            1: { cellWidth: 22 },
            2: { cellWidth: 50 },
            3: { cellWidth: 16, halign: 'right' },
            4: { cellWidth: 14, halign: 'right' },
            5: { cellWidth: 16, halign: 'right' },
            6: { cellWidth: 'auto' },
          }
        : {
            0: { cellWidth: 9, halign: 'center' },
            1: { cellWidth: 24 },
            2: { cellWidth: 'auto' },
            3: { cellWidth: 24 },
            4: { cellWidth: 20, halign: 'right' },
            5: { cellWidth: 18, halign: 'right' },
            6: { cellWidth: 22, halign: 'right' },
          },
    });

    const lastAuto = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    cursorY = (lastAuto?.finalY || cursorY) + 5;
  }

  // Bottom Section: Included Invoices List & Grand Total
  if (cursorY > 240) {
    doc.addPage();
    cursorY = 14;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`INCLUDED INVOICES LIST (${summary.invoiceList.length} Invoices)`, marginX, cursorY + 2);
  cursorY += 4.5;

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
    `Total Units: ${formatNum(summary.grandTotalUnits)}`,
    '',
    '',
    formatMoney(summary.grandTotalAmount, 'PKR'),
  ]);

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX },
    head: [['#', 'Invoice No', 'Date', 'Customer', 'Area', 'Salesman', 'Amount']],
    body: invBody,
    theme: 'grid',
    styles: { fontSize: 8, cellPadding: 1.8, textColor: [15, 23, 42] },
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold' },
    didParseCell: (data) => {
      if (data.section === 'body' && data.row.index === invBody.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [226, 232, 240];
      }
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 22 },
      2: { cellWidth: 22 },
      3: { cellWidth: 'auto' },
      4: { cellWidth: 26 },
      5: { cellWidth: 26 },
      6: { cellWidth: 28, halign: 'right' },
    },
  });

  const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
  let sigY = (lastTable?.finalY || cursorY) + 12;
  if (sigY > 265) {
    doc.addPage();
    sigY = 20;
  }

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.line(marginX, sigY, marginX + 48, sigY);
  doc.text(`Prepared By: ${ccv.createdByName || 'Staff'}`, marginX, sigY + 4.5);

  doc.line(marginX + 68, sigY, marginX + 116, sigY);
  doc.text('Warehouse Checked By', marginX + 68, sigY + 4.5);

  doc.line(marginX + 136, sigY, pageWidth - marginX, sigY);
  doc.text(
    ccv.handover ? `Received By: ${ccv.handover.receiverName}` : 'Receiver Signature & Date',
    marginX + 136,
    sigY + 4.5
  );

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
