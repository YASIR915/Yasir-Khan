import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHaramkhtOrdersTxt,
  buildHaramkhtOrderFilesByBooker,
  formatLegacyFilenameTimestamp,
  formatLegacyOrderRowTimestamp,
  slugifyBookerName,
} from './bookerTxtExport.ts';
import type { BookerOrder } from '../types/erp.ts';

test('slugifyBookerName and formatLegacyFilenameTimestamp match haramkht_gul_taj_orders_202509111147.txt', () => {
  assert.equal(slugifyBookerName('GUL TAJ'), 'gul_taj');
  assert.equal(slugifyBookerName('  Jahangir  Khan! '), 'jahangir_khan');
  assert.equal(formatLegacyFilenameTimestamp(new Date(2025, 8, 11, 11, 47, 0)), '202509111147');
});

test('formatLegacyOrderRowTimestamp produces D/M/YYYY h:mm:ss AM/PM', () => {
  assert.equal(
    formatLegacyOrderRowTimestamp(new Date(2025, 8, 2, 23, 20, 6)),
    '2/9/2025 11:20:06 PM',
  );
  assert.equal(
    formatLegacyOrderRowTimestamp(new Date(2025, 8, 9, 10, 55, 0)),
    '9/9/2025 10:55:00 AM',
  );
});

test('buildHaramkhtOrdersTxt matches sample header CR + rows LF + trailing LF and skips cancelled orders', () => {
  const sampleOrders = [
    {
      id: 'ord1',
      orgId: 'atlas-hq',
      orderNumber: 'ORD-1',
      orderDate: '2025-09-02',
      bookerName: 'Gul Taj',
      custCode: '249',
      custName: 'Test Pharmacy',
      status: 'submitted',
      totalPacks: 3,
      totalTpValue: 1000,
      createdAt: new Date(2025, 8, 2, 23, 20, 6),
      items: [
        { prodCode: '26', prodName: 'Item A', company: 'LISKO', mrp: 100, tpRate: 85, qty: 2, bonus: 0, lineTotal: 170 },
        { prodCode: '58', prodName: 'Item B', company: 'LISKO', mrp: 100, tpRate: 85, qty: 1, bonus: 0, lineTotal: 85 },
      ],
    },
    {
      id: 'ord2',
      orgId: 'atlas-hq',
      orderNumber: 'ORD-2',
      orderDate: '2025-09-02',
      bookerName: 'Gul Taj',
      custCode: '999',
      custName: 'Cancelled Shop',
      status: 'cancelled',
      totalPacks: 5,
      totalTpValue: 500,
      createdAt: new Date(2025, 8, 2, 23, 25, 0),
      items: [
        { prodCode: '10', prodName: 'Ignored', company: 'LISKO', mrp: 100, tpRate: 85, qty: 5, bonus: 0, lineTotal: 425 },
      ],
    },
  ] as unknown as BookerOrder[];

  const built = buildHaramkhtOrdersTxt(sampleOrders, {
    filePrefix: 'haramkht',
    uploadedAt: new Date(2025, 8, 11, 11, 47, 0),
  });

  assert.equal(built.fileName, 'haramkht_gul_taj_orders_202509111147.txt');
  assert.equal(built.orderCount, 1);
  assert.equal(built.rowCount, 2);
  assert.equal(
    built.content,
    'GUL TAJ\r249,26,2,2/9/2025 11:20:06 PM,0\n249,58,1,2/9/2025 11:20:06 PM,0\n',
  );
});

test('buildHaramkhtOrderFilesByBooker splits multiple bookers into separate named files', () => {
  const orders = [
    {
      id: 'o1',
      status: 'submitted',
      bookerName: 'Gul Taj',
      custCode: '249',
      createdAt: new Date(2025, 8, 2, 23, 20, 6),
      items: [{ prodCode: '26', qty: 2, bonus: 0 }],
    },
    {
      id: 'o2',
      status: 'submitted',
      bookerName: 'Ateeq Khan',
      custCode: '101',
      createdAt: new Date(2025, 8, 3, 9, 15, 0),
      items: [{ prodCode: '44', qty: 4, bonus: 0 }],
    },
  ] as unknown as BookerOrder[];

  const files = buildHaramkhtOrderFilesByBooker(orders, {
    uploadedAt: new Date(2025, 8, 11, 11, 47, 0),
  });
  assert.equal(files.length, 2);
  assert.equal(files[0].fileName, 'haramkht_gul_taj_orders_202509111147.txt');
  assert.equal(files[1].fileName, 'haramkht_ateeq_khan_orders_202509111147.txt');
});
