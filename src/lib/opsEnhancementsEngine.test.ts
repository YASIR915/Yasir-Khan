import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShortSupplyClaimText,
  calcDiscountAmountFromPct,
  calcDiscountPct,
  calcDualLineDiscount,
  checkExpenseBudgetImpact,
  computeExpenseBudgetStatuses,
  computePoReceiveVariance,
  findPartyRateContract,
  formatDiscountPctAndValue,
  matchRepeatInvoiceItems,
  upsertPartyRateContract,
} from './opsEnhancementsEngine';

describe('opsEnhancementsEngine', () => {
  it('upserts and finds party-wise custom rate contracts', () => {
    let list = upsertPartyRateContract([], {
      customerId: 'c1',
      customerName: 'City Hospital',
      productId: 'p1',
      productSku: 'SKU1',
      productName: 'Augmentin',
      contractTp: 420,
      contractDiscountPct: 5,
    });
    assert.equal(list.length, 1);
    assert.equal(findPartyRateContract(list, 'c1', 'p1')?.contractTp, 420);
    assert.equal(findPartyRateContract(list, 'c2', 'p1'), null);

    list = upsertPartyRateContract(list, {
      customerId: 'c1',
      customerName: 'City Hospital',
      productId: 'p1',
      productSku: 'SKU1',
      productName: 'Augmentin',
      contractTp: 410,
      contractDiscountPct: 7,
    });
    assert.equal(list.length, 1);
    assert.equal(findPartyRateContract(list, 'c1', 'p1')?.contractTp, 410);
  });

  it('matches repeat invoice items by productId or name', () => {
    const products = [
      { id: 'p1', sku: 'S1', name: 'Panadol Tab', status: 'active' as const },
      { id: 'p2', sku: 'S2', name: 'Disprin', status: 'active' as const },
    ];
    const matched = matchRepeatInvoiceItems(
      [
        { productId: 'p1', productName: 'Panadol Tab', quantity: 10, bonus: 1, cartons: 0, discountAmount: 50, unitPrice: 200 },
        { productId: 'old', productName: 'Disprin', quantity: 5, bonus: 0, cartons: 0, discountAmount: 0, unitPrice: 100 },
        { productId: 'missing', productName: 'Deleted Item', quantity: 2, bonus: 0, cartons: 0, discountAmount: 0, unitPrice: 50 },
      ],
      products
    );
    assert.equal(matched.length, 2);
    assert.equal(matched[0].product.id, 'p1');
    assert.equal(matched[1].product.id, 'p2');
  });

  it('computes monthly expense budget status and projected alerts', () => {
    const expenses = [
      { category: 'Logistics' as const, amount: 45000, expenseDate: '2026-12-05', status: 'approved' as const },
      { category: 'Logistics' as const, amount: 10000, expenseDate: '2026-12-10', status: 'rejected' as const },
      { category: 'Logistics' as const, amount: 20000, expenseDate: '2026-11-28', status: 'approved' as const },
    ];
    const budgets = { Logistics: 50000 };
    const [st] = computeExpenseBudgetStatuses(['Logistics'], expenses, budgets, '2026-12');
    assert.equal(st.spent, 45000);
    assert.equal(st.pctUsed, 90);
    assert.equal(st.status, 'warning');

    const impact = checkExpenseBudgetImpact({
      category: 'Logistics',
      newAmount: 10000,
      expenseDate: '2026-12-23',
      expenses,
      budgets,
    });
    assert.equal(impact.level, 'exceeded');
    assert.equal(impact.projectedSpent, 55000);
  });

  it('computes PO bill vs received variance and formats claim text', () => {
    const variance = computePoReceiveVariance([
      {
        productId: 'p1',
        productName: 'Amoxil 500',
        billedQty: 100,
        billedBonus: 10,
        unitCost: 150,
        receivedQty: 92,
        shortQty: 8,
        extraBonusQty: 2,
      },
      {
        productId: 'p2',
        productName: 'Brufen',
        billedQty: 50,
        billedBonus: 0,
        unitCost: 80,
        receivedQty: 50,
        shortQty: 0,
        extraBonusQty: 0,
      },
    ]);
    assert.equal(variance.hasAnyMismatch, true);
    assert.equal(variance.totalShortQty, 8);
    assert.equal(variance.totalExtraBonusQty, 2);
    assert.equal(variance.totalShortValue, 1200);

    const claim = buildShortSupplyClaimText({
      companyName: 'Al-Harram Pharma',
      vendorName: 'GSK Dist',
      poNumber: 'GRN-001',
      companyInvoiceNo: 'INV-88',
      variance,
    });
    assert.match(claim, /Amoxil 500/);
    assert.match(claim, /Short 8/);
    assert.match(claim, /Extra Bonus \+2/);
  });

  it('calculates and formats invoice discount % and value together', () => {
    assert.equal(calcDiscountPct(150, 1500), 10);
    assert.equal(calcDiscountPct(0, 1500), 0);
    assert.equal(calcDiscountPct(50, 0), 0);
    assert.equal(calcDiscountAmountFromPct(7.5, 2000), 150);
    assert.equal(calcDiscountAmountFromPct(120, 1000), 1000);

    const fmt = formatDiscountPctAndValue(150, 2000);
    assert.equal(fmt.pct, 7.5);
    assert.equal(fmt.pctLabel, '7.5%');
    assert.equal(fmt.valueLabel, '150.00');
    assert.equal(fmt.combined, '7.5% / 150.00');
    assert.equal(formatDiscountPctAndValue(0, 2000).combined, '');
  });

  it('computes dual normal + special discounts separately and combines to one print total', () => {
    const res = calcDualLineDiscount({
      grossAmount: 1000,
      normalDiscountPct: 3,
      specialDiscountPct: 7,
    });
    assert.equal(res.normalDiscountAmount, 30);
    assert.equal(res.specialDiscountAmount, 70);
    assert.equal(res.totalDiscountAmount, 100);
    assert.equal(res.totalDiscountPct, 10);
    assert.equal(formatDiscountPctAndValue(res.totalDiscountAmount, res.grossAmount).pctLabel, '10%');

    const capped = calcDualLineDiscount({
      grossAmount: 500,
      normalDiscountPct: 60,
      specialDiscountPct: 60,
    });
    assert.equal(capped.normalDiscountAmount, 300);
    assert.equal(capped.specialDiscountAmount, 200);
    assert.equal(capped.totalDiscountAmount, 500);
    assert.equal(capped.totalDiscountPct, 100);
  });

  it('never lets discount drop below 0% and enforces non-negative Normal Invoice mode', () => {
    // Valid Special Invoice case: -5% Normal + 20% Special = 15% print, +50 pool
    const combo = calcDualLineDiscount({
      grossAmount: 1000,
      normalDiscountPct: -5,
      specialDiscountPct: 20,
      allowNegativeNormal: true,
    });
    assert.equal(combo.normalDiscountPct, -5);
    assert.equal(combo.normalDiscountAmount, -50);
    assert.equal(combo.negativeNormalPoolAmount, 50);
    assert.equal(combo.specialDiscountAmount, 200);
    assert.equal(combo.positiveDiscountAmount, 200);
    assert.equal(combo.profitDiscountEffect, -150);
    assert.equal(combo.totalDiscountAmount, 150);
    assert.equal(combo.totalDiscountPct, 15);
    assert.equal(combo.wasClampedToZero, false);
    assert.equal(formatDiscountPctAndValue(combo.totalDiscountAmount, combo.grossAmount).pctLabel, '15%');

    // Special 0%: Normal -5% must clamp to 0% (never go negative!)
    const zeroSpec = calcDualLineDiscount({
      grossAmount: 1000,
      normalDiscountPct: -5,
      specialDiscountPct: 0,
      allowNegativeNormal: true,
    });
    assert.equal(zeroSpec.normalDiscountPct, 0);
    assert.equal(zeroSpec.normalDiscountAmount, 0);
    assert.equal(zeroSpec.negativeNormalPoolAmount, 0);
    assert.equal(zeroSpec.positiveDiscountAmount, 0);
    assert.equal(zeroSpec.profitDiscountEffect, 0);
    assert.equal(zeroSpec.totalDiscountAmount, 0);
    assert.equal(zeroSpec.totalDiscountPct, 0);
    assert.equal(zeroSpec.wasClampedToZero, true);

    // Special 3%: Normal -5% must clamp to -3% so combined net never drops below 0%
    const partialSpec = calcDualLineDiscount({
      grossAmount: 1000,
      normalDiscountPct: -5,
      specialDiscountPct: 3,
      allowNegativeNormal: true,
    });
    assert.equal(partialSpec.normalDiscountPct, -3);
    assert.equal(partialSpec.normalDiscountAmount, -30);
    assert.equal(partialSpec.negativeNormalPoolAmount, 30);
    assert.equal(partialSpec.specialDiscountAmount, 30);
    assert.equal(partialSpec.totalDiscountAmount, 0);
    assert.equal(partialSpec.totalDiscountPct, 0);
    assert.equal(partialSpec.wasClampedToZero, true);

    // Normal Invoice mode: negative normal completely disabled even if special is set
    const normalMode = calcDualLineDiscount({
      grossAmount: 1000,
      normalDiscountPct: -5,
      specialDiscountPct: 20,
      allowNegativeNormal: false,
    });
    assert.equal(normalMode.normalDiscountPct, 0);
    assert.equal(normalMode.normalDiscountAmount, 0);
    assert.equal(normalMode.negativeNormalPoolAmount, 0);
    assert.equal(normalMode.wasClampedToZero, true);
  });
});

