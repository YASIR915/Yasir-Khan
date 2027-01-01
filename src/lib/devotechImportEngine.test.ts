import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDevotechCmdRecipes,
  classifyUnmappedDevotechTable,
  detectSqlContainer,
  detectTextEncoding,
  DevotechDumpCollector,
  mergeById,
  scanDevotechSqlFiles,
  unescapePgCopyField,
} from './devotechImportEngine.ts';

test('unescapePgCopyField handles SQL nulls, tabs, newlines and backslashes', () => {
  assert.equal(unescapePgCopyField('\\N'), '');
  assert.equal(unescapePgCopyField('Hello\\tWorld\\nLine2'), 'Hello\tWorld\nLine2');
  assert.equal(unescapePgCopyField('E:\\\\Backup\\\\ali.sql'), 'E:\\Backup\\ali.sql');
  assert.equal(unescapePgCopyField('  UBL BANK   '), 'UBL BANK');
});

test('DevotechDumpCollector auto-detects bank from heads/cash_deps, rolls forward opening balances, and maps all 6 areas', () => {
  const dump = `
COPY public.heads (headid, headname, type, opening) FROM stdin;
101\tAL-MADINA PHARMACY\tparties\t1000
201\tGUL TAJ\tsalemen\t500
301\tDR AHMED MR\tmedreps\t-200
342\tUBL BANK\theads\t0
401\tLISKO PHARMA\tcomps\t0
501\tEXPENSE\theads\t0
\\.
COPY public.areas (areaid, areaname, cityid) FROM stdin;
1\tTHALL\t1
\\.
COPY public.cities (cityid, cityname, regid) FROM stdin;
1\tKOHAT\t1
\\.
COPY public.pdtls (headid, address, areaid, phone, mobile, person, ntn, code, active, licenceno, licencedate, licenceno2, licencedate2, crlimit, smid, type) FROM stdin;
101\tMain Bazar\t1\t0922\t03001234567\tHaji Sahab\t123456\t4223\tt\tDL-99\t2027-05-01\t\\N\t\\N\t50000\t201\t1
\\.
COPY public.smdtls (headid, address, phone, mobile, active, cnic, crlimit) FROM stdin;
201\tKohat\t\t03110001111\tt\t14301\t100000
\\.
COPY public.mrdtls (headid, grpid, shortname, address, phone, mobile, active, crlimit) FROM stdin;
301\t1\tMR-A\tKohat\t\t03330002222\tt\t25000
\\.
COPY public.compdtls (headid, address, cityid, phone, person, mobile, active, ntn, email, code) FROM stdin;
401\tLahore\t1\t\t\t\tt\t\t\tLSK
\\.
COPY public.grps (grpid, grpname, compid) FROM stdin;
1\tLISKO-A\t401
\\.
COPY public.items (itemid, itemfname, itemname, grpid, code, pprice, tprice, rprice, nprice, compname, packing, active, fridge, drugtype) FROM stdin;
10\tHILIN 75MG\tHILIN\t1\tH75\t80\t85\t100\t75\tLISKO\tTAB\tt\tf\t
\\.
COPY public.batches (batchid, itemid, batchname, date, edate, nprice, tprice, rprice, rmn, opn_bonus, hold) FROM stdin;
50\t10\tB-001\t2025-11-01\t2027-11-01\t75\t85\t100\t20\t2\tf
\\.
COPY public.sales (saleid, invno, date, partyid, smid, acnton, acntid, note, crdays, acntterm, stockamt, netamt, discamt, discamt2, wht_rate, wht_amt, cash, compid, bookerid) FROM stdin;
1\t1001\t2025-12-10\t101\t201\tParty\t101\t\t15\tCredit\t400\t500\t0\t0\t0.5\t2.5\tf\t0\t0
2\t1002\t2026-02-15\t101\t201\tSaleman\t201\t\t0\tCredit\t800\t900\t0\t0\t0\t0\tf\t0\t0
3\t1003\t2026-03-01\t101\t201\tMed.Rep.\t301\t\t0\tCredit\t600\t700\t0\t0\t0\t0\tf\t0\t0
\\.
COPY public.sitems (saleid, sno, itemid, batchid, qty, bqty, price, tprice, discamt, sdiscamt, amt) FROM stdin;
1\t1\t10\t50\t5\t0\t100\t85\t0\t0\t500
2\t1\t10\t50\t9\t1\t100\t85\t0\t0\t900
3\t1\t10\t50\t7\t0\t100\t85\t0\t0\t700
\\.
COPY public.srtrn (srid, saleid, date, return, reason, stockamt, netamt) FROM stdin;
1\t1\t2026-02-20\tfull\texpiry\t100\t150
\\.
COPY public.sritems (srid, sno, qty, bqty, amt) FROM stdin;
1\t1\t2\t0\t150
\\.
COPY public.cash_deps (typeid, bankid, bankno, bankdate, amt) FROM stdin;
1\t342\tSLIP-1\t2026-01-10\t50000
\\.
COPY public.crcpts_misc (typeid, date, headid, reason, amt, term, termno, bankid, bankno, smid, compid, remarks, source, sourceid) FROM stdin;
1\t2026-02-01\t101\tCash recovery\t300\tCash\t\t0\t\t201\t0\t\tcrvs\t1
\\.
COPY public.cpymnts_misc (typeid, date, headid, reason, amt, bankid, bankno, type, remarks, smid, compid, slipno) FROM stdin;
1\t2026-02-05\t501\tOffice tea\t200\t0\t\t1\t\t0\t0\t
2\t2026-02-06\t401\tOnline payment\t10000\t342\tCHQ-9\t1\t\t0\t0\t
\\.
COPY public.crvs (typeid, no, date, smid, remarks) FROM stdin;
99\t99\t2029-12-31\t201\ttypo date
\\.
COPY public.jvs (typeid, title, vno, date) FROM stdin;
7\tAdjustment Entry\t2\t2026-01-07
\\.
COPY public.jvtrans (typeid, sno, mode, headid, detail, amt) FROM stdin;
7\t1\tDebit \t342\tBank in\t1000
7\t2\tCredit\t101\tParty cr\t1000
\\.
COPY public.headled (headid, type, typeid, date, detail, amt, cash) FROM stdin;
101\tsales\t1\t2025-12-10\tINV 1001\t500\tf
101\tcrcpts_misc\t1\t2026-02-01\tCash rec\t-300\tt
201\tsales\t2\t2026-02-15\tINV 1002\t900\tf
301\tsales\t3\t2026-03-01\tINV 1003\t700\tf
342\tcash_deps\t1\t2026-01-10\tDep\t50000\tf
342\tbank-wid\t2\t2026-02-06\tWithdraw\t-10000\tf
\\.
`.trim().split('\n');

  const collector = new DevotechDumpCollector();
  collector.startFile('test_dump.sql');
  for (const line of dump) collector.processLine(line);

  // Filter from 2026-01-01 onwards: INV 1001 (+500 on 2025-12-10) should roll into Party 101 opening!
  const scan = collector.buildScanResult({ preset: '2026', fromDate: '', toDate: '' }, 'Tester');

  assert.equal(scan.totals.banksCount, 1);
  assert.equal(scan.bankSummaries[0].name, 'UBL BANK');
  assert.equal(scan.bankSummaries[0].source, 'heads_auto');
  assert.equal(scan.bankSummaries[0].totalIn, 50000);
  assert.equal(scan.bankSummaries[0].totalOut, 10000);
  assert.equal(scan.bankSummaries[0].closingBalance, 40000);

  // Customer 101: opening 1000 + pre-2026 sale 500 = 1500 opening; -300 receipt = 1200 closing
  const cust = scan.payload.customers[0];
  assert.equal(cust.balance, 1200);

  // Sales Return item-level join (sritems.sno -> sitems.sno) preserves exact company, item, batch & qty
  assert.equal(scan.payload.pharmaReturns.length, 1);
  assert.equal(scan.payload.pharmaReturns[0].company, 'LISKO PHARMA');
  assert.equal(scan.payload.pharmaReturns[0].prodCode, 'H75');
  assert.equal(scan.payload.pharmaReturns[0].prodName, 'HILIN 75MG');
  assert.equal(scan.payload.pharmaReturns[0].batchCode, 'B-001');
  assert.equal(scan.payload.pharmaReturns[0].qty, 2);
  assert.equal(scan.payload.pharmaReturns[0].totalAmount, 150);
  const custOb = scan.payload.partyLedgerNotes.find((n) => n.id === 'devo_open_p_101');
  assert.equal(custOb?.amount, 1500);

  // Sales in 2026 only (1002 & 1003)
  assert.equal(scan.totals.salesInvoiceCount, 2);
  assert.equal(scan.totals.salesReturnCount, 1);

  // Salesman & MedRep credits separated
  assert.equal(scan.salesmanSummaries[0].closingBalance, 1400); // 500 + 900
  assert.equal(scan.salesmanSummaries[0].salesCount, 1);
  assert.equal(scan.medRepSummaries[0].closingBalance, 500); // -200 + 700
  assert.equal(scan.medRepSummaries[0].salesCount, 1);

  // Balanced JV
  assert.equal(scan.totals.jvCount, 1);
  assert.equal(scan.payload.journalVouchers[0].totalDebit, 1000);
  assert.equal(scan.payload.journalVouchers[0].totalCredit, 1000);

  // Warnings: bankdtls empty + future typo date
  assert.ok(scan.warnings.some((w) => w.code === 'BANKDTLS_EMPTY'));
  assert.ok(scan.warnings.some((w) => w.code === 'FUTURE_TYPO_DATES'));

  // Expense captured from cpymnts_misc head 501
  assert.equal(scan.payload.expenses.length, 1);
  assert.equal(scan.payload.expenses[0].amount, 200);
});

test('mergeById and CMD recipes work cleanly', () => {
  const merged = mergeById(
    [{ id: 'a', v: 1 }, { id: 'b', v: 2 }],
    [{ id: 'b', v: 99 }, { id: 'c', v: 3 }],
    'merge'
  );
  assert.deepEqual(merged, [{ id: 'a', v: 1 }, { id: 'b', v: 99 }, { id: 'c', v: 3 }]);
  const replaced = mergeById([{ id: 'a', v: 1 }], [{ id: 'c', v: 3 }], 'replace');
  assert.deepEqual(replaced, [{ id: 'c', v: 3 }]);

  const recipes = buildDevotechCmdRecipes('E:\\Devomanager\\backup\\real.backup');
  assert.ok(recipes.gzipFullCmd.includes('pg_restore.exe'));
  assert.ok(recipes.gzipFullCmd.includes('[IO.File]::OpenRead'));
  assert.ok(!recipes.gzipFullCmd.includes('OpenStandardInput'));
  assert.ok(recipes.splitMastersCmd.includes('-t heads'));
  assert.ok(recipes.splitCashBankLedgerCmd.includes('-t headled'));
});

async function gzipBytes(input: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const blob = new Blob([input]);
  const compressed = blob.stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
}

test('detectSqlContainer and detectTextEncoding identify magic bytes accurately', () => {
  assert.equal(detectSqlContainer(new Uint8Array([])), 'empty');
  assert.equal(detectSqlContainer(new Uint8Array([0x1f, 0x8b, 0x08, 0x00])), 'gzip');
  assert.equal(detectSqlContainer(new TextEncoder().encode('PGDMP\x01\x0e')), 'pgdmp');
  assert.equal(detectSqlContainer(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])), 'zip');
  assert.equal(detectSqlContainer(new TextEncoder().encode('-- PostgreSQL dump')), 'plain');

  assert.equal(detectTextEncoding(new Uint8Array([0xff, 0xfe, 0x43, 0x00])), 'utf-16le');
  assert.equal(detectTextEncoding(new Uint8Array([0xfe, 0xff, 0x00, 0x43])), 'utf-16be');
  assert.equal(detectTextEncoding(new Uint8Array([0xef, 0xbb, 0xbf, 0x43])), 'utf-8');
});

test('scanDevotechSqlFiles parses real .sql.gz with BOM and quoted uppercase COPY headers', async () => {
  const sql =
    '\uFEFF' +
    [
      'COPY "public"."HEADS" ("headid", "headname", "type", "opening") FROM stdin;',
      '342\tMEEZAN BANK\theads\t5000',
      '101\tAL-NOOR PHARMACY\tparties\t2000',
      '\\.',
      'COPY "public"."cash_deps" (typeid, bankid, bankno, bankdate, amt) FROM stdin;',
      '1\t342\tDEP-1\t2026-03-01\t15000',
      '\\.',
      '',
    ].join('\r\n');

  const gz = await gzipBytes(new TextEncoder().encode(sql));
  const file = new File([gz], 'real_full.sql.gz', { type: 'application/gzip' });
  const events: number[] = [];

  const { scan } = await scanDevotechSqlFiles(
    [file],
    { preset: 'all', fromDate: '', toDate: '' },
    (p) => events.push(p.pct),
    'UnitTest'
  );

  assert.ok(events.length >= 2);
  assert.equal(events[events.length - 1], 100);
  assert.equal(scan.totalRows, 3);
  assert.equal(scan.totals.banksCount, 1);
  assert.equal(scan.bankSummaries[0].name, 'MEEZAN BANK');
  assert.equal(scan.bankSummaries[0].openingBalance, 5000);
});

test('scanDevotechSqlFiles handles misnamed plain .sql.gz and UTF-16LE dumps', async () => {
  const sql = [
    'COPY public.heads (headid, headname, type, opening) FROM stdin;',
    '343\tHBL BANK\theads\t1000',
    '\\.',
    '',
  ].join('\n');

  // Plain SQL misnamed as .sql.gz
  const misnamed = new File([new TextEncoder().encode(sql)], 'backup.sql.gz');
  const res1 = await scanDevotechSqlFiles([misnamed], { preset: 'all', fromDate: '', toDate: '' });
  assert.equal(res1.scan.totals.banksCount, 1);

  // UTF-16LE encoded .sql with BOM
  const utf16 = new Uint8Array(2 + sql.length * 2);
  utf16[0] = 0xff;
  utf16[1] = 0xfe;
  for (let i = 0; i < sql.length; i++) {
    const code = sql.charCodeAt(i);
    utf16[2 + i * 2] = code & 0xff;
    utf16[2 + i * 2 + 1] = code >> 8;
  }
  const utf16File = new File([utf16], 'utf16_dump.sql');
  const res2 = await scanDevotechSqlFiles([utf16File], { preset: 'all', fromDate: '', toDate: '' });
  assert.equal(res2.scan.totals.banksCount, 1);
  assert.equal(res2.scan.bankSummaries[0].name, 'HBL BANK');
});

test('scanDevotechSqlFiles rejects 0-byte, PGDMP, ZIP, corrupt gzip, and INSERT-only files clearly', async () => {
  const filter = { preset: 'all' as const, fromDate: '', toDate: '' };

  await assert.rejects(
    () => scanDevotechSqlFiles([new File([], 'empty.sql.gz')], filter),
    /khali \(0 bytes\)/i
  );

  await assert.rejects(
    () => scanDevotechSqlFiles([new File([new TextEncoder().encode('PGDMP\x01\x0e\x00')], 'raw.backup')], filter),
    /PGDMP/i
  );

  await assert.rejects(
    () => scanDevotechSqlFiles([new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0])], 'archive.sql.gz')], filter),
    /\.zip archive/i
  );

  await assert.rejects(
    () => scanDevotechSqlFiles([new File([new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef])], 'broken.sql.gz')], filter),
    /decompress nahi ho saki/i
  );

  await assert.rejects(
    () => scanDevotechSqlFiles([new File([new TextEncoder().encode('INSERT INTO heads VALUES (1, \'A\');\n')], 'inserts.sql')], filter),
    /INSERT INTO/i
  );
});

test('classifyUnmappedDevotechTable and scan.unmappedTables detect and rank missing ERP features', () => {
  assert.equal(classifyUnmappedDevotechTable('prtrn'), 'Purchase Returns (Company)');
  assert.equal(classifyUnmappedDevotechTable('stock_damage'), 'Stock Adjustments / Expiry & Claims');
  assert.equal(classifyUnmappedDevotechTable('godown_transfer'), 'Warehouse / Stock Transfer');
  assert.equal(classifyUnmappedDevotechTable('pdc_cheques'), 'PDC Cheques / Bank Reconciliation');
  assert.equal(classifyUnmappedDevotechTable('mystery_xyz'), 'Other Devotech Table (Review)');

  const lines = [
    'COPY public.heads (headid, headname, type, opening) FROM stdin;',
    '342\tUBL BANK\theads\t0',
    '\\.',
    'COPY public.prtrn (prid, date) FROM stdin;',
    '1\t2026-01-01',
    '\\.',
    'COPY public.stock_damage (id, qty) FROM stdin;',
    '1\t5',
    '2\t3',
    '3\t1',
    '\\.',
    'COPY public.godown_transfer (id, qty) FROM stdin;',
    '1\t2',
    '2\t4',
    '\\.',
  ];
  const collector = new DevotechDumpCollector();
  collector.startFile('gap_test.sql');
  for (const line of lines) collector.processLine(line);
  const scan = collector.buildScanResult({ preset: 'all', fromDate: '', toDate: '' }, 'Tester');

  // Mapped table `heads` must not appear in unmappedTables
  assert.ok(!scan.unmappedTables.some((t) => t.table === 'heads'));
  assert.deepEqual(
    scan.unmappedTables.map((t) => [t.table, t.rowCount, t.suggestedFeature]),
    [
      ['stock_damage', 3, 'Stock Adjustments / Expiry & Claims'],
      ['godown_transfer', 2, 'Warehouse / Stock Transfer'],
      ['prtrn', 1, 'Purchase Returns (Company)'],
    ]
  );
});

test('sritems return-local sno=1 matches invoice item by qty/amt instead of misassigning to sitems.sno=1', () => {
  const lines = [
    'COPY public.heads (headid, headname, type, opening) FROM stdin;',
    '101\tTEST PHARMACY\theads\t0',
    '\\.',
    'COPY public.pdtls (partyid, code, addr1, type, isblocked) FROM stdin;',
    '101\t101\tMAIN BAZAR\t1\t0',
    '\\.',
    'COPY public.compdtls (compid, compname) FROM stdin;',
    '1\tMCOLSON',
    '\\.',
    'COPY public.grps (grpid, grpname, compid) FROM stdin;',
    '1\tMCOLSON\t1',
    '\\.',
    'COPY public.items (itemid, code, itemfname, grpid, tp, mrp, netcost) FROM stdin;',
    '10\t1001\tBIFASIC 30MG CAP\t1\t722.5\t850\t600',
    '20\t720\tBYLIUM 60ML SUSP\t1\t66.03\t80\t55',
    '\\.',
    'COPY public.batches (batchid, itemid, batchname, qty, bqty, edate) FROM stdin;',
    '100\t10\tB1\t5\t0\t2028-06-30',
    '200\t20\tB2\t10\t0\t2028-06-30',
    '\\.',
    'COPY public.sales (saleid, invno, partyid, date, acnton, netamt, disamt, whtamt) FROM stdin;',
    '500\t41597\t101\t2026-12-18\tParty\t2827.8\t0\t0',
    '\\.',
    'COPY public.sitems (saleid, sno, itemid, batchid, qty, bqty, amt, tp, disamt) FROM stdin;',
    '500\t1\t10\t100\t3\t0\t2167.5\t722.5\t0',
    '500\t2\t20\t200\t10\t0\t660.3\t66.03\t0',
    '\\.',
    'COPY public.srtrn (srid, saleid, date, type, netamt, reason) FROM stdin;',
    '38980\t500\t2026-12-19\tpartial\t660.3\t',
    '\\.',
    'COPY public.sritems (srid, sno, qty, bqty, amt) FROM stdin;',
    '38980\t1\t10\t0\t660.3',
    '\\.',
  ];
  const collector = new DevotechDumpCollector();
  collector.startFile('sr_match.sql');
  for (const line of lines) collector.processLine(line);
  const scan = collector.buildScanResult({ preset: 'all', fromDate: '', toDate: '' }, 'Tester');
  assert.equal(scan.payload.pharmaReturns.length, 1);
  assert.equal(scan.payload.pharmaReturns[0].prodCode, '720');
  assert.equal(scan.payload.pharmaReturns[0].prodName, 'BYLIUM 60ML SUSP');
  assert.equal(scan.payload.pharmaReturns[0].qty, 10);
  assert.equal(scan.payload.pharmaReturns[0].totalAmount, 660.3);
});

test('crnitems rows emit item-level pharmaReturns with devo_cn_item_ id prefix', () => {
  const lines = [
    'COPY public.heads (headid, headname, type, opening) FROM stdin;',
    '101\tTEST PHARMACY\theads\t0',
    '\\.',
    'COPY public.pdtls (partyid, code, addr1, type, isblocked) FROM stdin;',
    '101\t101\tMAIN BAZAR\t1\t0',
    '\\.',
    'COPY public.compdtls (compid, compname) FROM stdin;',
    '1\tMCOLSON',
    '\\.',
    'COPY public.grps (grpid, grpname, compid) FROM stdin;',
    '1\tMCOLSON\t1',
    '\\.',
    'COPY public.items (itemid, code, itemfname, grpid, tp, mrp, netcost) FROM stdin;',
    '10\t1001\tBIFASIC 30MG CAP\t1\t722.5\t850\t600',
    '\\.',
    'COPY public.crnotes (typeid, memono, partyid, date, reason, smid, amt, acntid, saleid) FROM stdin;',
    '900\t12001\t101\t2026-12-20\tExpiry return\t0\t5057.5\t101\t0',
    '\\.',
    'COPY public.crnitems (typeid, sno, itemid, qty, bqty, amt) FROM stdin;',
    '900\t1\t10\t7\t0\t5057.5',
    '\\.',
  ];
  const collector = new DevotechDumpCollector();
  collector.startFile('crn_test.sql');
  for (const line of lines) collector.processLine(line);
  const scan = collector.buildScanResult({ preset: 'all', fromDate: '', toDate: '' }, 'Tester');
  assert.equal(scan.payload.partyLedgerNotes.filter((n) => n.id === 'devo_cn_900').length, 1);
  const cnRet = scan.payload.pharmaReturns.find((r) => r.id === 'devo_cn_item_900_1');
  assert.ok(cnRet);
  assert.equal(cnRet.prodCode, '1001');
  assert.equal(cnRet.company, 'MCOLSON');
  assert.equal(cnRet.qty, 7);
  assert.equal(cnRet.totalAmount, 5057.5);
});
