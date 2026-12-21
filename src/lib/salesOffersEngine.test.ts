import assert from 'node:assert/strict';
import test from 'node:test';
import type { SalesOffer, StockBatch } from '../types/erp.ts';
import {
  computeOfferBonusQty,
  computeOfferCapSplit,
  computeOfferDiscountAmount,
  findApplicableOffers,
  formatAnnualOfferNumber,
  formatOfferRuleSummary,
  isOfferActiveOnDate,
  isOfferExpiringSoon,
  matchStockBatchesToOffers,
  normalizeExpiryMonth,
  parseExpiryList,
  resolveInvoiceLinesWithOffers,
  summarizeSalesOffers,
} from './salesOffersEngine.ts';

function makeOffer(overrides: Partial<SalesOffer> = {}): SalesOffer {
  return {
    id: 'ofr_1',
    orgId: 'atlas-hq',
    offerNumber: 'OFR-2026-0001',
    title: 'Winter Trade Offer',
    offerType: 'trade_offer',
    status: 'approved',
    company: 'LISKO',
    validFrom: '2026-12-01',
    validTo: '2026-12-31',
    minQty: 10,
    bonusQty: 1,
    discountPct: 0,
    flatDiscountAmount: 0,
    usedCount: 0,
    createdBy: 'uid_1',
    createdByName: 'Admin',
    ...overrides,
  };
}

test('formatAnnualOfferNumber generates zero-padded OFR-YYYY-NNNN format', () => {
  assert.equal(formatAnnualOfferNumber(2026, 1), 'OFR-2026-0001');
  assert.equal(formatAnnualOfferNumber(2027, 42), 'OFR-2027-0042');
});

test('normalizeExpiryMonth and parseExpiryList normalize varied formats to MM-YYYY', () => {
  assert.equal(normalizeExpiryMonth('04-2027'), '04-2027');
  assert.equal(normalizeExpiryMonth('4/27'), '04-2027');
  assert.equal(normalizeExpiryMonth('2027-05-31'), '05-2027');
  assert.equal(normalizeExpiryMonth('2027-04'), '04-2027');
  assert.equal(normalizeExpiryMonth('Apr-2027'), '04-2027');
  assert.equal(normalizeExpiryMonth('may 27'), '05-2027');
  assert.equal(normalizeExpiryMonth('invalid'), '');
  assert.deepEqual(parseExpiryList('04-2027, 2027-05-15, Apr-2027'), ['04-2027', '05-2027']);
});

test('isOfferActiveOnDate and isOfferExpiringSoon respect status, dates, and usage limit', () => {
  const active = makeOffer({ validFrom: '2026-12-01', validTo: '2026-12-25' });
  assert.equal(isOfferActiveOnDate(active, '2026-12-21'), true);
  assert.equal(isOfferExpiringSoon(active, '2026-12-21', 7), true);
  assert.equal(isOfferActiveOnDate(active, '2026-12-26'), false);
  assert.equal(isOfferActiveOnDate(makeOffer({ status: 'pending' }), '2026-12-21'), false);
  assert.equal(makeOffer({ maxUsageCount: 5, usedCount: 5 }) ? isOfferActiveOnDate(makeOffer({ maxUsageCount: 5, usedCount: 5 }), '2026-12-21') : true, false);
});

test('computeOfferBonusQty and computeOfferDiscountAmount calculate slabs, %, flat, and special rate', () => {
  const bonusOffer = makeOffer({ minQty: 10, bonusQty: 2 });
  assert.equal(computeOfferBonusQty(bonusOffer, 9), 0);
  assert.equal(computeOfferBonusQty(bonusOffer, 10), 2);
  assert.equal(computeOfferBonusQty(bonusOffer, 25), 4);

  const pctOffer = makeOffer({ minQty: 5, discountPct: 10, flatDiscountAmount: 50 });
  assert.equal(computeOfferDiscountAmount(pctOffer, 10, 200), 250);
  assert.equal(computeOfferDiscountAmount(pctOffer, 4, 200), 0);

  const rateOffer = makeOffer({ minQty: 1, discountPct: 0, flatDiscountAmount: 0, specialRate: 180 });
  assert.equal(computeOfferDiscountAmount(rateOffer, 10, 200), 200);
  assert.equal(computeOfferDiscountAmount(rateOffer, 10, 170), 0);
});

test('computeOfferCapSplit splits order into discounted qty and full TP qty under month/day/total caps', () => {
  // Monthly cap = 100 packs, 0 used yet, order = 130 packs @ Rs. 100 with 10% discount
  const monthlyOffer = makeOffer({
    minQty: 1,
    bonusQty: 0,
    discountPct: 10,
    maxQtyPerMonth: 100,
    usedQtyMonthKey: '2026-12',
    usedQtyThisMonth: 0,
  });
  const split1 = computeOfferCapSplit(monthlyOffer, 130, 100, '2026-12-21');
  assert.equal(split1.eligibleQty, 100);
  assert.equal(split1.fullRateQty, 30);
  assert.equal(split1.discountAmount, 1000);
  assert.equal(split1.discountedGross, 9000);
  assert.equal(split1.fullTpAmount, 3000);
  assert.equal(split1.netOrderTotal, 12000);
  assert.equal(split1.limitingCap, 'month');

  // If 60 already used this month and daily cap is 25 remaining, daily cap wins
  const multiCapOffer = makeOffer({
    minQty: 1,
    bonusQty: 0,
    discountPct: 10,
    maxQtyPerDay: 30,
    usedQtyDayKey: '2026-12-21',
    usedQtyToday: 5,
    maxQtyPerMonth: 100,
    usedQtyMonthKey: '2026-12',
    usedQtyThisMonth: 60,
    maxQtyTotal: 500,
    usedQtyTotal: 100,
  });
  const split2 = computeOfferCapSplit(multiCapOffer, 50, 100, '2026-12-21');
  assert.equal(split2.eligibleQty, 25);
  assert.equal(split2.fullRateQty, 25);
  assert.equal(split2.limitingCap, 'day');

  // Rollover: old month usage resets when checking a new month
  const nextMonthSplit = computeOfferCapSplit(monthlyOffer, 120, 100, '2027-01-05');
  assert.equal(nextMonthSplit.usedThisMonth, 0);
  assert.equal(nextMonthSplit.eligibleQty, 100);
  assert.equal(nextMonthSplit.fullRateQty, 20);
});

test('findApplicableOffers supports multi-customer, multi-product, and expiry/batch targeting', () => {
  const offers: SalesOffer[] = [
    makeOffer({ id: 'all', company: 'ALL', minQty: 5, discountPct: 2, bonusQty: 0 }),
    makeOffer({
      id: 'multi',
      company: 'LISKO',
      customerIds: ['c1', 'c2'],
      customerNames: ['City Pharmacy', 'Al-Shifa Store'],
      productCodes: ['SKU-1', 'SKU-2'],
      productNames: ['Item 1', 'Item 2'],
      minQty: 10,
      discountPct: 8,
      bonusQty: 1,
    }),
    makeOffer({
      id: 'expiry_only',
      offerScope: 'expiry_batch',
      company: 'LISKO',
      targetExpiries: ['04-2027', '05-2027'],
      productCodes: ['SKU-1'],
      minQty: 5,
      bonusQty: 2,
      discountPct: 5,
    }),
    makeOffer({ id: 'pending_one', status: 'pending', company: 'LISKO', customerIds: ['c1'], discountPct: 20 }),
  ];

  // Without expiry date, expiry-scoped offer must NOT match
  const noExpiryMatch = findApplicableOffers(offers, {
    asOfDate: '2026-12-21',
    company: 'LISKO',
    customerId: 'c2',
    customerName: 'Al-Shifa Store',
    productCode: 'SKU-2',
    qty: 10,
    unitPrice: 100,
  });
  assert.equal(noExpiryMatch.length, 2);
  assert.equal(noExpiryMatch[0].offer.id, 'multi');

  // With expiry 2027-04-30, expiry_only matches and ranks highest!
  const withExpiryMatch = findApplicableOffers(offers, {
    asOfDate: '2026-12-21',
    company: 'LISKO',
    customerId: 'c1',
    customerName: 'City Pharmacy',
    productCode: 'SKU-1',
    expiryDate: '2027-04-30',
    qty: 10,
    unitPrice: 100,
  });
  assert.equal(withExpiryMatch[0].offer.id, 'expiry_only');
  assert.equal(withExpiryMatch[0].computedBonusQty, 4);
});

test('matchStockBatchesToOffers highlights only matching expiry/batch stock', () => {
  const offers: SalesOffer[] = [
    makeOffer({
      id: 'exp_1',
      offerScope: 'expiry_batch',
      company: 'LISKO',
      targetExpiries: ['04-2027', '05-2027'],
      productCodes: ['LK-10'],
      bonusQty: 1,
      minQty: 10,
    }),
  ];
  const batches: StockBatch[] = [
    {
      id: 'b1',
      orgId: 'atlas-hq',
      company: 'LISKO',
      prodCode: 'LK-10',
      batchCode: 'B-01',
      expiryDate: '2027-04-30',
      batchPrice: 100,
      closingUnits: 50,
      closingBonus: 0,
      date: '2026-12-21',
      createdBy: 'u1',
    },
    {
      id: 'b2',
      orgId: 'atlas-hq',
      company: 'LISKO',
      prodCode: 'LK-10',
      batchCode: 'B-02',
      expiryDate: '12-2027',
      batchPrice: 100,
      closingUnits: 80,
      closingBonus: 0,
      date: '2026-12-21',
      createdBy: 'u1',
    },
  ];
  const results = matchStockBatchesToOffers(batches, offers, '2026-12-21');
  assert.equal(results.length, 2);
  assert.equal(results[0].isEligible, true);
  assert.equal(results[0].normalizedExpiry, '04-2027');
  assert.equal(results[1].isEligible, false);
});

test('summarizeSalesOffers and formatOfferRuleSummary work accurately', () => {
  const offers: SalesOffer[] = [
    makeOffer({ id: '1', status: 'pending', offerType: 'discount_approval', discountPct: 12, bonusQty: 0 }),
    makeOffer({ id: '2', status: 'pending', offerType: 'bonus_approval', discountPct: 0, bonusQty: 3 }),
    makeOffer({ id: '3', status: 'approved', validFrom: '2026-12-01', validTo: '2026-12-24' }),
    makeOffer({ id: '4', status: 'approved', validFrom: '2026-11-01', validTo: '2026-11-30' }),
    makeOffer({ id: '5', status: 'rejected' }),
  ];
  const s = summarizeSalesOffers(offers, '2026-12-21');
  assert.equal(s.total, 5);
  assert.equal(s.pendingCount, 2);
  assert.equal(s.discountApprovalsPending, 1);
  assert.equal(s.bonusApprovalsPending, 1);
  assert.equal(s.approvedActiveCount, 1);
  assert.equal(s.expiringSoonCount, 1);
  assert.equal(s.expiredCount, 1);
  assert.equal(s.rejectedCount, 1);

  assert.equal(
    formatOfferRuleSummary(
      makeOffer({ minQty: 10, bonusQty: 2, discountPct: 5, maxQtyPerMonth: 100, targetExpiries: ['04-2027'] })
    ),
    '5% Disc · Buy 10 + 2 Bonus · Cap: 100/Mo · Exp: 04-2027'
  );
});

test('resolveInvoiceLinesWithOffers auto-applies 1+1 bonus, discount %, and shares cap across invoice lines', () => {
  const offers: SalesOffer[] = [
    makeOffer({
      id: 'one_plus_one',
      offerNumber: 'OFR-2026-0010',
      company: 'GETZ',
      productIds: ['p1'],
      productCodes: ['GZ-1'],
      minQty: 1,
      bonusQty: 1,
      discountPct: 0,
      maxQtyPerDay: 5,
      usedQtyDayKey: '2026-12-21',
      usedQtyToday: 0,
    }),
    makeOffer({
      id: 'disc_cap',
      offerNumber: 'OFR-2026-0011',
      company: 'GETZ',
      productIds: ['p2'],
      productCodes: ['GZ-2'],
      minQty: 1,
      bonusQty: 0,
      discountPct: 10,
      maxQtyPerMonth: 100,
      usedQtyMonthKey: '2026-12',
      usedQtyThisMonth: 96,
    }),
    makeOffer({
      id: 'slab_offer',
      offerNumber: 'OFR-2026-0012',
      company: 'GETZ',
      productIds: ['p3'],
      productCodes: ['GZ-3'],
      minQty: 5,
      bonusQty: 1,
      discountPct: 0,
    }),
  ];

  // Press "1" on 1+1 offer -> immediately gets 1 bonus, 4 remaining today
  const single = resolveInvoiceLinesWithOffers(
    offers,
    [{ productId: 'p1', productCode: 'GZ-1', company: 'GETZ', quantity: 1, unitPrice: 100 }],
    { asOfDate: '2026-12-21' }
  );
  assert.equal(single[0].appliedOffer?.id, 'one_plus_one');
  assert.equal(single[0].bonusQty, 1);
  assert.equal(single[0].eligibleQty, 1);
  assert.equal(single[0].fullRateQty, 0);
  assert.equal(single[0].remainingCapAfterLine, 4);

  // Two lines sharing 1+1 daily cap of 5: line 1 qty 3 -> 3 bonus (2 left), line 2 qty 4 -> 2 bonus + 2 regular TP (0 left)
  const shared = resolveInvoiceLinesWithOffers(
    offers,
    [
      { productId: 'p1', productCode: 'GZ-1', company: 'GETZ', quantity: 3, unitPrice: 100 },
      { productId: 'p1', productCode: 'GZ-1', company: 'GETZ', quantity: 4, unitPrice: 100 },
      { productId: 'p1', productCode: 'GZ-1', company: 'GETZ', quantity: 2, unitPrice: 100 },
      { productId: 'p2', productCode: 'GZ-2', company: 'GETZ', quantity: 10, unitPrice: 200 },
      { productId: 'p3', productCode: 'GZ-3', company: 'GETZ', quantity: 1, unitPrice: 50 },
    ],
    { asOfDate: '2026-12-21' }
  );

  assert.equal(shared[0].bonusQty, 3);
  assert.equal(shared[0].remainingCapAfterLine, 2);

  assert.equal(shared[1].bonusQty, 2);
  assert.equal(shared[1].eligibleQty, 2);
  assert.equal(shared[1].fullRateQty, 2);
  assert.equal(shared[1].remainingCapAfterLine, 0);

  assert.equal(shared[2].capExhausted, true);
  assert.equal(shared[2].bonusQty, 0);
  assert.equal(shared[2].fullRateQty, 2);

  // Monthly cap 100 with 96 used -> only 4 get 10% off (4 * 200 * 0.1 = 80), 6 at regular TP
  assert.equal(shared[3].appliedOffer?.id, 'disc_cap');
  assert.equal(shared[3].eligibleQty, 4);
  assert.equal(shared[3].fullRateQty, 6);
  assert.equal(shared[3].discountAmount, 80);
  assert.equal(shared[3].limitingCap, 'month');

  // Slab offer minQty=5 when qty=1 -> 0 bonus, helpful minQty hint
  assert.equal(shared[4].appliedOffer, null);
  assert.equal(shared[4].bonusQty, 0);
  assert.equal(shared[4].pendingMinQtyOffer?.minQty, 5);
});
