import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCombinedPickingSheet,
  computeSalesmanRoiReport,
  computeShiftedDueDateFromIssue,
  shiftDueDateToWorkingDay,
} from './dispatchRoiEngine';

describe('dispatchRoiEngine', () => {
  it('aggregates multiple invoices into a combined picking sheet sorted by product name', () => {
    const sheet = buildCombinedPickingSheet([
      {
        invoice: { invoiceNumber: 'INV-001' },
        items: [
          { productId: 'p2', productName: 'Panadol Tab', batchExp: 'B1 05/27', quantity: 10, bonus: 1 },
          { productId: 'p1', productName: 'Amoxil 500', batchExp: 'A9 08/27', quantity: 5, bonus: 0 },
        ],
      },
      {
        invoice: { invoiceNumber: 'INV-002' },
        items: [
          { productId: 'p2', productName: 'Panadol Tab', batchExp: 'B1 05/27', quantity: 15, bonus: 2 },
        ],
      },
    ]);

    assert.equal(sheet.invoiceCount, 2);
    assert.equal(sheet.totalItems, 2);
    assert.equal(sheet.totalPaidQty, 30);
    assert.equal(sheet.totalBonusQty, 3);
    assert.equal(sheet.totalUnits, 33);
    assert.equal(sheet.rows[0].productName, 'Amoxil 500');
    assert.equal(sheet.rows[1].productName, 'Panadol Tab');
    assert.equal(sheet.rows[1].totalQty, 25);
    assert.equal(sheet.rows[1].totalBonus, 3);
    assert.deepEqual(sheet.rows[1].invoiceNumbers, ['INV-001', 'INV-002']);
  });

  it('shifts due date past Sunday and consecutive custom holidays', () => {
    // 2026-12-27 is a Sunday
    const cfg = {
      skipSundays: true,
      holidays: [{ date: '2026-12-28', label: 'Company Holiday' }],
    };
    const res = shiftDueDateToWorkingDay('2026-12-27', cfg);
    assert.equal(res.wasShifted, true);
    assert.equal(res.shiftedDate, '2026-12-29');
    assert.match(res.reason, /Sunday/);
    assert.match(res.reason, /Company Holiday/);

    const fromIssue = computeShiftedDueDateFromIssue('2026-12-13', 14, cfg);
    assert.equal(fromIssue.shiftedDate, '2026-12-29');

    const noShift = shiftDueDateToWorkingDay('2026-12-27', { skipSundays: false, holidays: [] });
    assert.equal(noShift.wasShifted, false);
    assert.equal(noShift.shiftedDate, '2026-12-27');
  });

  it('computes salesman expense vs recovery ROI score and ranks accurately', () => {
    const salesmen = [
      {
        id: 'sm1',
        orgId: 'atlas-hq' as const,
        salesmanCode: 'SM-0001',
        sequence: 1,
        name: 'Ali Khan',
        mobile: '0300-1',
        areaRoute: 'Kohat City',
        joiningDate: '2025-01-01',
        type: 'Salesman' as const,
        status: 'active' as const,
        createdAt: '',
        createdBy: 'u1',
        createdByName: 'Admin',
        updatedAt: '',
      },
      {
        id: 'sm2',
        orgId: 'atlas-hq' as const,
        salesmanCode: 'SM-0002',
        sequence: 2,
        name: 'Bilal Shah',
        mobile: '0300-2',
        areaRoute: 'Hangu',
        joiningDate: '2025-01-01',
        type: 'Salesman' as const,
        status: 'active' as const,
        createdAt: '',
        createdBy: 'u1',
        createdByName: 'Admin',
        updatedAt: '',
      },
    ];

    const report = computeSalesmanRoiReport({
      salesmen,
      invoices: [
        { salesmanId: 'sm1', salesmanName: 'Ali Khan', status: 'issued', totalAmount: 500000 },
        { salesmanId: 'sm2', salesmanName: 'Bilal Shah', status: 'issued', totalAmount: 300000 },
      ],
      recoveryVouchers: [
        { salesmanId: 'sm1', salesmanName: 'Ali Khan', totalAmount: 480000, status: 'posted' },
        { salesmanId: 'sm2', salesmanName: 'Bilal Shah', totalAmount: 120000, status: 'posted' },
      ],
      salarySlips: [
        { repName: 'Ali Khan', repCode: 'SM-0001', netPayable: 35000, basicSalary: 35000, status: 'paid' },
        { repName: 'Bilal Shah', repCode: 'SM-0002', netPayable: 40000, basicSalary: 40000, status: 'paid' },
      ],
      expenses: [
        { title: 'Fuel Ali Khan', vendorName: 'PSO', notes: '', amount: 10000, status: 'approved' },
      ],
      expenseOverrides: { sm2: 10000 },
    });

    assert.equal(report[0].name, 'Ali Khan');
    assert.equal(report[0].totalCost, 45000);
    assert.equal(report[0].collectionPct, 96);
    assert.ok(report[0].roiRatio > 10);
    assert.equal(report[0].grade, 'A+');

    assert.equal(report[1].name, 'Bilal Shah');
    assert.equal(report[1].totalCost, 50000);
    assert.equal(report[1].collectionPct, 40);
    assert.ok(report[1].roiScore < report[0].roiScore);
  });
});
