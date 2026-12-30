import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type {
  Customer,
  DamagedStockEntry,
  DistributionSale,
  ItemNetRate,
  PharmaReturn,
  Product,
  StockBatch,
} from '../types/erp.ts';
import {
  SAS_CUST_HEADER,
  SAS_INV_HEADER,
  SAS_LINE_LENGTHS,
  SAS_STOCK_HEADER,
  buildSasCompanyZip,
  buildSasInvLine,
  crc32,
  mapSasCustomerType,
} from './sasExportEngine.ts';

function readSampleHeader(relPath: string): string {
  const raw = fs.readFileSync(path.resolve(relPath), 'latin1');
  return raw.split('\r\n')[0];
}

test('SAS headers match attached sample files byte-for-byte', () => {
  assert.equal(SAS_STOCK_HEADER, readSampleHeader('public/assets/aistudio/116STOCK_6ec3ad7e.txt'));
  assert.equal(SAS_INV_HEADER, readSampleHeader('public/assets/aistudio/116inv_785ee1fe.txt'));
  assert.equal(SAS_CUST_HEADER, readSampleHeader('public/assets/aistudio/116cust_6afea92b.txt'));
  assert.equal(SAS_STOCK_HEADER.length, SAS_LINE_LENGTHS.stock);
  assert.equal(SAS_INV_HEADER.length, SAS_LINE_LENGTHS.inv);
  assert.equal(SAS_CUST_HEADER.length, SAS_LINE_LENGTHS.cust);
});

test('buildSasInvLine aligns batch and price identically to sample rows', () => {
  const line = buildSasInvLine({
    dstbid: '116',
    docno: '38476',
    date: '01/12/2026',
    custId: '3480',
    ct: '02',
    areaId: '393',
    itemId: '6541',
    itemName: 'ETORAC 30MG/10S INJ',
    batch: '26J010',
    price: 312,
    qty: -7,
    bqty: 1,
    discamt: 0,
    net: 2184,
    flag: 'R',
  });
  const sampleRaw = fs.readFileSync(path.resolve('public/assets/aistudio/116inv_785ee1fe.txt'), 'latin1');
  const sampleLine1 = sampleRaw.split('\r\n')[1];
  assert.equal(line.length, 200);
  assert.equal(line, sampleLine1);
});

test('buildSasCompanyZip produces exact widths, CRLF, S/R handling, referential integrity, and valid ZIP', () => {
  const customers: Customer[] = [
    {
      id: 'c1',
      orgId: 'atlas-hq',
      custCode: '3480',
      name: 'AL MADINA PHARMACY',
      company: 'AL MADINA PHARMACY',
      email: 'a@test.pk',
      address: 'KOHAT-1',
      custType: 'Retail',
      creditLimit: 50000,
      balance: 0,
      status: 'active',
      createdBy: 'u1',
    },
    {
      id: 'c2',
      orgId: 'atlas-hq',
      custCode: '4001',
      name: 'DHQ HOSPITAL',
      company: 'DHQ HOSPITAL',
      email: 'h@test.pk',
      address: 'HANGU',
      custType: 'Hospital',
      creditLimit: 200000,
      balance: 0,
      status: 'active',
      createdBy: 'u1',
    },
  ];

  const products: Product[] = [
    {
      id: 'p1',
      orgId: 'atlas-hq',
      sku: '6535',
      name: 'ACETAMOL 1000MG INF',
      category: 'LISKO',
      unit: 'BOX',
      costPrice: 100,
      unitPrice: 150,
      stockQty: 320,
      reorderLevel: 20,
      status: 'active',
      createdBy: 'u1',
    },
  ];

  const stockBatches: StockBatch[] = [
    {
      id: 'b1',
      orgId: 'atlas-hq',
      company: 'LISKO',
      prodCode: '6535',
      prodName: 'ACETAMOL 1000MG INF',
      batchCode: '26L100',
      expiryDate: '2027-08-31',
      batchPrice: 150,
      closingUnits: 300,
      closingBonus: 20,
      date: '2026-12-01',
      createdBy: 'u1',
    },
    {
      id: 'b2',
      orgId: 'atlas-hq',
      company: 'LISKO',
      prodCode: '6541',
      prodName: 'ETORAC 30MG INJ',
      batchCode: '25A001',
      expiryDate: '2026-10-31', // expired relative to 2026-12-30
      batchPrice: 312,
      closingUnits: 12,
      closingBonus: 0,
      date: '2026-01-01',
      createdBy: 'u1',
    },
    {
      id: 'b3',
      orgId: 'atlas-hq',
      company: 'STERIES',
      prodCode: '9999',
      prodName: 'OTHER COMPANY ITEM',
      batchCode: 'ST01',
      expiryDate: '2027-12-31',
      batchPrice: 50,
      closingUnits: 99,
      closingBonus: 0,
      date: '2026-12-01',
      createdBy: 'u1',
    },
  ];

  const distributionSales: DistributionSale[] = [
    {
      id: 's1',
      orgId: 'atlas-hq',
      company: 'LISKO',
      custCode: '3480',
      custName: 'AL MADINA PHARMACY',
      custAdd1: 'MAIN BAZAR',
      custAdd2: 'KOHAT-1',
      custType: 'Retail',
      prodCode: '6535',
      prodName: 'ACETAMOL 1000MG INF',
      price: 150,
      invoiceNo: '39217',
      date: '05/12/2026',
      isoDate: '2026-12-05',
      monthKey: '2026-12',
      batch: '26L100',
      tradePrice: 150,
      unit: 10,
      bonus: 1,
      discount: 50,
      netValue: 1450,
      flag: 'S',
      bookerCode: 'B1',
      bookerName: 'ALI',
      createdBy: 'u1',
    },
    {
      id: 's2',
      orgId: 'atlas-hq',
      company: 'LISKO',
      custCode: '9005', // NOT in master customers -> must auto-appear in cust.txt!
      custName: 'SHAH TRADER WHOLESALE',
      custAdd1: 'THALL ROAD',
      custAdd2: 'THALL',
      custType: 'Wholesaler',
      prodCode: '6535',
      prodName: 'ACETAMOL 1000MG INF',
      price: 150,
      invoiceNo: '39220',
      date: '06/12/2026',
      isoDate: '2026-12-06',
      monthKey: '2026-12',
      batch: '26L100',
      tradePrice: 150,
      unit: 20,
      bonus: 2,
      discount: 0,
      netValue: 3000,
      flag: 'S',
      bookerCode: 'B1',
      bookerName: 'ALI',
      createdBy: 'u1',
    },
    {
      id: 's3',
      orgId: 'atlas-hq',
      company: 'STERIES',
      custCode: '3480',
      custName: 'AL MADINA PHARMACY',
      custAdd1: 'KOHAT-1',
      custAdd2: 'KOHAT-1',
      custType: 'Retail',
      prodCode: '9999',
      prodName: 'OTHER COMPANY ITEM',
      price: 50,
      invoiceNo: '40001',
      date: '07/12/2026',
      isoDate: '2026-12-07',
      monthKey: '2026-12',
      batch: 'ST01',
      tradePrice: 50,
      unit: 5,
      bonus: 0,
      discount: 0,
      netValue: 250,
      flag: 'S',
      bookerCode: 'B1',
      bookerName: 'ALI',
      createdBy: 'u1',
    },
  ];

  const pharmaReturns: PharmaReturn[] = [
    {
      id: 'r1',
      orgId: 'atlas-hq',
      returnNumber: 'SRN-101',
      returnType: 'sales_return',
      returnDate: '2026-12-10',
      company: 'LISKO',
      partyCode: '3480',
      partyName: 'AL MADINA PHARMACY',
      prodCode: '6535',
      prodName: 'ACETAMOL 1000MG INF',
      batchCode: '26L100',
      qty: 2,
      verifiedQty: 2,
      rate: 150,
      totalAmount: 300,
      condition: 'resaleable',
      status: 'approved',
      createdBy: 'u1',
      createdByName: 'Admin',
    },
  ];

  const damagedStock: DamagedStockEntry[] = [
    {
      id: 'd1',
      orgId: 'atlas-hq',
      damageNumber: 'DMG-1',
      damageDate: '2026-12-12',
      company: 'LISKO',
      prodCode: '6535',
      prodName: 'ACETAMOL 1000MG INF',
      batchCode: '26L100',
      qty: 5,
      transferredQty: 0,
      remainingQty: 5,
      rate: 150,
      totalValue: 750,
      reason: 'breakage',
      status: 'in_damage',
      createdBy: 'u1',
      createdByName: 'Admin',
    },
  ];

  const itemRates: ItemNetRate[] = [];

  const bundle = buildSasCompanyZip(
    { customers, products, stockBatches, distributionSales, pharmaReturns, damagedStock, itemRates },
    {
      company: 'LISKO',
      dstbid: '116',
      fromDate: '2026-12-01',
      toDate: '2026-12-31',
      stockAsOfDate: '2026-12-30',
      includeBonusInClosing: true,
      includeApprovedReturns: true,
      includeDamagedAsShortage: true,
    }
  );

  // Filenames & stats
  assert.equal(bundle.zipFileName, '116_LISKO_SAS_20261230.zip');
  assert.deepEqual(bundle.fileNames, {
    stock: '116STOCK.txt',
    inv: '116inv.txt',
    cust: '116cust.txt',
  });
  assert.equal(bundle.stats.stockRows, 2); // excludes STERIES item 9999
  assert.equal(bundle.stats.closingUnits, 320); // 300 + 20 bonus
  assert.equal(bundle.stats.expiredUnits, 12);
  assert.equal(bundle.stats.shortageUnits, 5);
  assert.equal(bundle.stats.saleRows, 2);
  assert.equal(bundle.stats.returnRows, 1);
  assert.equal(bundle.stats.netSaleValue, 4150); // 1450 + 3000 - 300

  // CRLF and exact line widths
  assert.ok(bundle.files.stock.endsWith('\r\n'));
  assert.ok(bundle.files.inv.endsWith('\r\n'));
  assert.ok(bundle.files.cust.endsWith('\r\n'));

  const stockLines = bundle.files.stock.split('\r\n').filter(Boolean);
  const invLines = bundle.files.inv.split('\r\n').filter(Boolean);
  const custLines = bundle.files.cust.split('\r\n').filter(Boolean);

  assert.ok(stockLines.every((l) => l.length === 149));
  assert.ok(invLines.every((l) => l.length === 200));
  assert.ok(custLines.every((l) => l.length === 190));

  // Verify R row has negative qty and positive net
  const rLine = invLines.slice(1).find((l) => l.endsWith(' R'));
  assert.ok(rLine, 'Expected a return (R) line');
  assert.equal(rLine!.slice(146, 159).trim(), '-2');
  assert.equal(rLine!.slice(185, 198).trim(), '300.00');

  // Verify customer referential integrity (inv custid subset of cust custid)
  const custIds = new Set(custLines.slice(1).map((l) => l.slice(7, 17).trim()));
  assert.ok(custIds.has('9005'), 'Auto-discovered customer 9005 must exist in cust.txt');
  for (const l of invLines.slice(1)) {
    const id = l.slice(31, 41).trim();
    assert.ok(custIds.has(id), `inv custid ${id} missing from cust.txt`);
  }

  // Verify customer type mapping
  assert.equal(mapSasCustomerType('Wholesaler'), '01');
  assert.equal(mapSasCustomerType('Hospital'), '04');
  assert.equal(mapSasCustomerType('Pharmacy'), '02');

  // Verify PKZIP header & CRC32 magic
  const dv = new DataView(bundle.zipBytes.buffer, bundle.zipBytes.byteOffset, bundle.zipBytes.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50); // Local File Header signature
  assert.equal(dv.getUint32(bundle.zipBytes.length - 22, true), 0x06054b50); // EOCD signature
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926); // Standard CRC32 test vector
});
