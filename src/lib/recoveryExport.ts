import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { MRSalarySlip, RecoveryVoucher } from '../types/erp';
import { numberToWordsPKR } from './rbac';

function fmtMoney(n: number): string {
  return (Number(n) || 0).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function buildRecoveryVoucherDoc(voucher: RecoveryVoucher, companyName: string): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const isCombined = voucher.voucherType === 'combined_multi' || voucher.partyBreakdowns.length > 1;
  const titleText = isCombined
    ? 'CONSOLIDATED CASH SUMMARY RECEIPT VOUCHER'
    : 'CASH / BANK RECEIPT VOUCHER';

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text(companyName || 'AL-HARRAM ENTERPRISES, KOHAT.', 14, 15);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(titleText, 14, 22);

  if (voucher.status === 'cancelled') {
    doc.setTextColor(185, 28, 28);
    doc.setFontSize(11);
    doc.text('*** CANCELLED / REVERSED VOUCHER ***', 120, 22);
    doc.setTextColor(15, 23, 42);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const metaRows: string[][] = [
    ['Voucher No', voucher.voucherNo, 'Voucher Date', voucher.voucherDate],
    ['Salesman / MR', `${voucher.salesmanName}${voucher.salesmanCode ? ` (${voucher.salesmanCode})` : ''}`, 'Account', `${voucher.accountType.toUpperCase()} — ${voucher.accountName}`],
    ['Payment Method', voucher.paymentMethod, 'Reference No', voucher.referenceNo || '—'],
    ['Total Parties', String(voucher.partyCount), 'Total Invoices', String(voucher.invoiceCount)],
  ];

  autoTable(doc, {
    startY: 26,
    body: metaRows,
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.2 },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 32, fillColor: [248, 250, 252] },
      1: { cellWidth: 60 },
      2: { fontStyle: 'bold', cellWidth: 32, fillColor: [248, 250, 252] },
      3: { cellWidth: 58 },
    },
    margin: { left: 14, right: 14 },
  });

  let nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 58;
  nextY += 5;

  // Party-Wise Breakdown Table (Settlement Party displayed as printed customer name)
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('1. Party-Wise Breakdown', 14, nextY);

  autoTable(doc, {
    startY: nextY + 2,
    head: [['Code', 'Printed Party (Settlement)', 'Area', 'City', 'Invoices', 'Collected (PKR)']],
    body: voucher.partyBreakdowns.map((p) => {
      const printed = p.settlementPartyName || p.custName;
      return [
        p.custCode,
        printed,
        p.area || '—',
        p.city || '—',
        String(p.invoiceCount),
        fmtMoney(p.amount),
      ];
    }),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2 },
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY + 25;
  nextY += 6;

  // Invoice-Wise Allocations
  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text('2. Invoice-Wise Payment Allocation', 14, nextY);

  autoTable(doc, {
    startY: nextY + 2,
    head: [['Invoice No', 'Date', 'Party (Printed)', 'Orig Amt', 'Prev Recd', 'This Receipt', 'Advance', 'Balance']],
    body: voucher.allocations.map((a) => {
      const printed =
        a.accountOn === 'fake' && a.settlementPartyName ? a.settlementPartyName : a.custName;
      return [
        a.invoiceNo,
        a.invoiceDate,
        printed,
        fmtMoney(a.originalAmount),
        fmtMoney(a.previousReceived),
        fmtMoney(a.allocatedAmount),
        fmtMoney(a.advanceAmount || 0),
        fmtMoney(a.remainingAfter),
      ];
    }),
    theme: 'grid',
    headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    columnStyles: {
      3: { halign: 'right' },
      4: { halign: 'right' },
      5: { halign: 'right', fontStyle: 'bold' },
      6: { halign: 'right' },
      7: { halign: 'right' },
    },
    margin: { left: 14, right: 14 },
  });

  nextY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? nextY + 35;
  nextY += 6;

  if (nextY > 255) {
    doc.addPage();
    nextY = 20;
  }

  doc.setFillColor(241, 245, 249);
  doc.rect(14, nextY, 182, 16, 'F');
  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.text(`TOTAL CONSOLIDATED RECEIPT: PKR ${fmtMoney(voucher.totalAmount)}`, 18, nextY + 6.5);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(`Amount in Words: ${numberToWordsPKR(voucher.totalAmount)}`, 18, nextY + 12.5);

  nextY += 21;
  if (voucher.remarks) {
    doc.setFontSize(8);
    doc.text(`Remarks: ${voucher.remarks}`, 14, nextY);
    nextY += 6;
  }
  if (voucher.status === 'cancelled') {
    doc.setTextColor(185, 28, 28);
    doc.text(
      `Cancelled by ${voucher.cancelledByName || 'Admin'} on ${voucher.cancelledAt || ''} · Reason: ${voucher.cancellationReason || ''}`,
      14,
      nextY
    );
    doc.setTextColor(15, 23, 42);
    nextY += 6;
  }

  nextY += 12;
  doc.setFontSize(8);
  doc.text(`Prepared By: ${voucher.createdByName}`, 14, nextY);
  doc.text('Cashier / Accounts', 90, nextY);
  doc.text('Approved Signature', 155, nextY);

  return doc;
}

export function exportRecoveryVoucherPdf(voucher: RecoveryVoucher, companyName: string): void {
  const doc = buildRecoveryVoucherDoc(voucher, companyName);
  doc.save(`${voucher.voucherNo}.pdf`);
}

export function createRecoveryVoucherPdfFile(voucher: RecoveryVoucher, companyName: string): File {
  const doc = buildRecoveryVoucherDoc(voucher, companyName);
  const blob = doc.output('blob');
  return new File([blob], `${voucher.voucherNo}.pdf`, { type: 'application/pdf' });
}

function buildSalarySlipDoc(slip: MRSalarySlip, companyName: string): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFontSize(15);
  doc.setFont('helvetica', 'bold');
  doc.text(companyName || 'AL-HARRAM ENTERPRISES, KOHAT.', 14, 16);

  doc.setFontSize(11);
  doc.text(`MEDICAL REPRESENTATIVE SALARY SLIP — ${slip.monthKey}`, 14, 23);

  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.text(`Slip No: ${slip.slipNumber}  |  Pay Date: ${slip.payDate}  |  Status: ${slip.status.toUpperCase()}`, 14, 29);

  autoTable(doc, {
    startY: 33,
    body: [
      ['MR / Employee Name', slip.repName, 'MR Code', slip.repCode || '—'],
      ['Designation', slip.designation, 'Department', slip.department],
      ['Assigned Areas', slip.areas.join(', ') || 'All', 'Companies', slip.companies.join(', ') || 'All'],
      ['Payment Method', slip.paymentMethod, 'Reference / Bank', [slip.bankName, slip.paymentRef].filter(Boolean).join(' · ') || '—'],
    ],
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.3 },
    columnStyles: {
      0: { fontStyle: 'bold', cellWidth: 34, fillColor: [248, 250, 252] },
      1: { cellWidth: 58 },
      2: { fontStyle: 'bold', cellWidth: 32, fillColor: [248, 250, 252] },
      3: { cellWidth: 58 },
    },
    margin: { left: 14, right: 14 },
  });

  let y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 72;
  y += 6;

  const earnings: Array<[string, number]> = [
    ['Basic Salary', slip.basicSalary],
    ['House Rent Allowance (HRA)', slip.houseRentAllowance],
    ['Medical Allowance', slip.medicalAllowance],
    ['Fuel / Conveyance Allowance', slip.fuelAllowance],
    ['Mobile / Communication Allowance', slip.mobileAllowance],
    ['Other Fixed Allowances', slip.otherAllowance],
    ['Sales Target Incentive', slip.salesIncentive],
    ['Recovery Collection Incentive', slip.recoveryIncentive],
    ['Performance Bonus', slip.bonusAmount],
  ];
  const deductions: Array<[string, number]> = [
    ['Advance Salary Recovery', slip.advanceDeduction],
    ['Income Tax Deduction', slip.taxDeduction],
    ['Absent / Leave Deduction', slip.absentDeduction],
    ['Other Deductions / Penalties', slip.otherDeduction],
  ];

  const rowCount = Math.max(earnings.length, deductions.length);
  const compBody: string[][] = [];
  for (let i = 0; i < rowCount; i++) {
    const e = earnings[i];
    const d = deductions[i];
    compBody.push([
      e ? e[0] : '',
      e ? fmtMoney(e[1]) : '',
      d ? d[0] : '',
      d ? fmtMoney(d[1]) : '',
    ]);
  }
  compBody.push([
    'GROSS EARNINGS',
    fmtMoney(slip.grossEarnings),
    'TOTAL DEDUCTIONS',
    fmtMoney(slip.totalDeductions),
  ]);

  autoTable(doc, {
    startY: y,
    head: [['Earnings Component', 'Amount (PKR)', 'Deductions Component', 'Amount (PKR)']],
    body: compBody,
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.4 },
    columnStyles: {
      0: { cellWidth: 62 },
      1: { halign: 'right', cellWidth: 29 },
      2: { cellWidth: 62 },
      3: { halign: 'right', cellWidth: 29 },
    },
    didParseCell: (data) => {
      if (data.row.index === compBody.length - 1) {
        data.cell.styles.fontStyle = 'bold';
        data.cell.styles.fillColor = [241, 245, 249];
      }
    },
    margin: { left: 14, right: 14 },
  });

  y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 70;
  y += 8;

  doc.setFillColor(15, 23, 42);
  doc.rect(14, y, 182, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(12);
  doc.setFont('helvetica', 'bold');
  doc.text(`NET PAYABLE SALARY: PKR ${fmtMoney(slip.netPayable)}`, 18, y + 7.5);
  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(`In Words: ${numberToWordsPKR(Math.max(0, slip.netPayable))}`, 18, y + 13.5);
  doc.setTextColor(15, 23, 42);

  y += 24;
  if (slip.notes) {
    doc.setFontSize(8.5);
    doc.text(`Notes: ${slip.notes}`, 14, y);
    y += 8;
  }

  y += 14;
  doc.setFontSize(8.5);
  doc.text('Accounts / HR Signature', 14, y);
  doc.text('Authorized Director', 85, y);
  doc.text(`Employee Signature (${slip.repName})`, 140, y);

  return doc;
}

export function exportSalarySlipPdf(slip: MRSalarySlip, companyName: string): void {
  const doc = buildSalarySlipDoc(slip, companyName);
  doc.save(`${slip.slipNumber}-${slip.repCode || slip.repName}.pdf`);
}

export function createSalarySlipPdfFile(slip: MRSalarySlip, companyName: string): File {
  const doc = buildSalarySlipDoc(slip, companyName);
  const blob = doc.output('blob');
  return new File([blob], `${slip.slipNumber}-${slip.repCode || 'MR'}.pdf`, {
    type: 'application/pdf',
  });
}

export function exportRecoveryTableExcel(
  fileName: string,
  sheetName: string,
  rows: Record<string, string | number>[]
): void {
  const wb = XLSX.utils.book_new();
  const safeRows = rows.length > 0 ? rows : [{ Status: 'No records matching filters' }];
  const ws = XLSX.utils.json_to_sheet(safeRows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, `${fileName}.xlsx`);
}

function buildGenericReportDoc(params: {
  companyName: string;
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
  landscape?: boolean;
}): jsPDF {
  const doc = new jsPDF({
    orientation: params.landscape ? 'landscape' : 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  doc.setFontSize(13);
  doc.setFont('helvetica', 'bold');
  doc.text(params.companyName || 'AL-HARRAM ENTERPRISES, KOHAT.', 14, 14);

  doc.setFontSize(10);
  doc.text(params.title, 14, 20);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.text(params.subtitle, 14, 25);

  autoTable(doc, {
    startY: 29,
    head: [params.headers],
    body: params.rows.map((r) => r.map((c) => String(c ?? ''))),
    theme: 'grid',
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontSize: 7.5 },
    styles: { fontSize: 7.5, cellPadding: 1.8 },
    margin: { left: 12, right: 12 },
  });

  return doc;
}

export function exportRecoveryReportPdf(params: {
  fileName: string;
  companyName: string;
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
  landscape?: boolean;
}): void {
  const doc = buildGenericReportDoc(params);
  doc.save(`${params.fileName}.pdf`);
}

export function createRecoveryReportPdfFile(params: {
  fileName: string;
  companyName: string;
  title: string;
  subtitle: string;
  headers: string[];
  rows: (string | number)[][];
  landscape?: boolean;
}): File {
  const doc = buildGenericReportDoc(params);
  const blob = doc.output('blob');
  return new File([blob], `${params.fileName}.pdf`, { type: 'application/pdf' });
}
