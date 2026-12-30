import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMailtoFallbackUrl,
  buildTableEmailContent,
  csvCell,
  escapeHtml,
  isValidEmail,
  stripHeaderCrlf,
} from './autoMailEngine';

test('isValidEmail validates normal and rejects malformed emails', () => {
  assert.equal(isValidEmail('buyer@pharmacy.com'), true);
  assert.equal(isValidEmail('  team.ops+ssr@company.pk '), true);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail('a@b'), false);
  assert.equal(isValidEmail('bad email@x.com'), false);
});

test('escapeHtml neutralizes script tags and attributes', () => {
  assert.equal(
    escapeHtml('<script>alert("x")</script> & \'y\''),
    '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39;'
  );
});

test('stripHeaderCrlf prevents email header injection', () => {
  assert.equal(stripHeaderCrlf('SSR\r\nBcc: evil@attacker.com'), 'SSR Bcc: evil@attacker.com');
});

test('csvCell safely quotes commas, quotes, and newlines', () => {
  assert.equal(csvCell('Plain'), 'Plain');
  assert.equal(csvCell(1250), '1250');
  assert.equal(csvCell('City, "Main"'), '"City, ""Main"""');
  assert.equal(csvCell('Line1\nLine2'), '"Line1\nLine2"');
});

test('buildTableEmailContent escapes HTML, sanitizes filename, generates CSV and summary', () => {
  const result = buildTableEmailContent({
    companyName: 'Al Harram <ERP>',
    reportTitle: 'Daily SSR\r\nInject',
    subtitle: 'Statement for 2026-12-30',
    recipientName: '<b>Buyer</b>',
    dateKey: '2026-12-30',
    headers: ['Item', 'Amount'],
    rows: [
      ['Tab, "A"', 1500],
      ['<img src=x onerror=alert(1)>', 2500],
    ],
    summaryLine: 'Total Sale: PKR 4,000',
    attachmentBaseName: 'SSR/../report 2026.csv',
  });

  assert.equal(result.subject.includes('\r'), false);
  assert.equal(result.subject.includes('\n'), false);
  assert.equal(result.htmlBody.includes('<script>'), false);
  assert.equal(result.htmlBody.includes('&lt;img src=x onerror=alert(1)&gt;'), true);
  assert.equal(result.htmlBody.includes('&lt;b&gt;Buyer&lt;/b&gt;'), true);
  assert.equal(result.htmlBody.includes('Total Sale: PKR 4,000'), true);
  assert.equal(result.attachmentFileName.includes('..'), true); // dot-dot harmless after slash stripped
  assert.equal(result.attachmentFileName.includes('/'), false);
  assert.equal(result.attachmentFileName.endsWith('.csv'), true);
  assert.equal(result.attachmentCsv.split('\n').length, 3);
  assert.equal(result.attachmentCsv.includes('"Tab, ""A""",1500'), true);
});

test('buildMailtoFallbackUrl produces encoded mailto URL and rejects bad email', () => {
  const ok = buildMailtoFallbackUrl('ops@example.com', 'Daily SSR\r\nLine', 'Hello world');
  assert.equal(ok.startsWith('mailto:ops%40example.com?subject='), true);
  assert.equal(ok.includes('%0A'), false);

  const bad = buildMailtoFallbackUrl('not-valid', 'Test', 'Body');
  assert.equal(bad.startsWith('mailto:?subject='), true);
});

test('isAllowedAutoMailReportType accepts all 21 grouped ERP reports and rejects unknown types', async () => {
  const { ALL_AUTOMAIL_REPORT_TYPES, isAllowedAutoMailReportType } = await import('./autoMailEngine.ts');
  assert.equal(ALL_AUTOMAIL_REPORT_TYPES.length, 21);
  for (const rt of ALL_AUTOMAIL_REPORT_TYPES) {
    assert.equal(isAllowedAutoMailReportType(rt), true, `Expected ${rt} to be allowed`);
  }
  assert.equal(isAllowedAutoMailReportType('unknown_report'), false);
  assert.equal(isAllowedAutoMailReportType('__proto__'), false);
});

test('buildAutoMailReportPayload generates valid HTML + CSV for every single ERP report type', async () => {
  const { ALL_AUTOMAIL_REPORT_TYPES } = await import('./autoMailEngine.ts');
  const { buildAutoMailReportPayload } = await import('./autoMailReports.ts');

  const sampleData = {
    companyName: 'Al Harram Pharma',
    currency: 'PKR' as const,
    customers: [
      {
        id: 'c1',
        orgId: 'atlas-hq' as const,
        custCode: 'P-101',
        name: 'City Pharmacy',
        company: 'City Pharmacy',
        email: 'city@pharmacy.pk',
        creditLimit: 50000,
        balance: 12000,
        status: 'active' as const,
        createdBy: 'admin',
      },
    ],
    products: [],
    distributionSales: [
      {
        id: 'ds1',
        orgId: 'atlas-hq' as const,
        company: 'GSK',
        custCode: 'P-101',
        custName: 'City Pharmacy',
        custAdd1: '',
        custAdd2: '',
        custType: 'Retail',
        prodCode: 'IT-01',
        prodName: 'Panadol Tab',
        price: 100,
        invoiceNo: 'B-101',
        date: '2026-12-30',
        isoDate: '2026-12-30',
        monthKey: '2026-12',
        batch: 'BT-1',
        tradePrice: 100,
        unit: 10,
        bonus: 1,
        discount: 0,
        netValue: 1000,
        bookerCode: 'BK-01',
        bookerName: 'Ali',
        createdBy: 'admin',
      },
    ],
    invoices: [
      {
        id: 'inv1',
        orgId: 'atlas-hq' as const,
        invoiceNumber: 'INV-001',
        customerId: 'c1',
        customerName: 'City Pharmacy',
        salesmanName: 'Yasir',
        status: 'issued' as const,
        issueDate: '2026-12-30',
        dueDate: '2026-12-20',
        subtotal: 5000,
        taxRate: 0,
        taxAmount: 0,
        whtRate: 0.5,
        whtAmount: 25,
        totalAmount: 5025,
        itemCount: 1,
        accountOn: 'fake' as const,
        settlementPartyType: 'Med.Rep',
        settlementPartyName: 'Ahmed Khan',
        createdBy: 'admin',
      },
    ],
    stockBatches: [
      {
        id: 'sb1',
        orgId: 'atlas-hq' as const,
        company: 'GSK',
        prodCode: 'IT-01',
        prodName: 'Panadol Tab',
        batchCode: 'BT-1',
        expiryDate: '2027-02-01',
        tp: 100,
        batchPrice: 80,
        closingUnits: 50,
        closingBonus: 5,
        date: '2026-12-30',
        createdBy: 'admin',
      },
    ],
    itemRates: [
      {
        id: 'ir1',
        orgId: 'atlas-hq' as const,
        company: 'GSK',
        prodCode: 'IT-01',
        prodName: 'Panadol Tab',
        tpRate: 100,
        netCostRate: 80,
        updatedBy: 'admin',
      },
    ],
    pharmaReturns: [],
    cashBookEntries: [],
    expenses: [],
    purchaseOrders: [],
    pdcCheques: [],
    damagedStock: [],
    attendanceLogs: [],
    investments: [],
    discountPoolEntries: [],
  };

  for (const rt of ALL_AUTOMAIL_REPORT_TYPES) {
    const payload = buildAutoMailReportPayload(
      {
        id: `r_${rt}`,
        name: 'Test Owner',
        email: 'owner@alharram.pk',
        recipientType: 'management',
        companyFilter: 'ALL',
        reportType: rt,
        dateScope: 'all',
        frequency: 'daily',
        active: true,
        createdAt: '2026-12-30T00:00:00Z',
        updatedAt: '2026-12-30T00:00:00Z',
      },
      sampleData,
      '2026-12-30'
    );
    assert.ok(payload.subject.length > 5, `Empty subject for ${rt}`);
    assert.ok(payload.htmlBody.includes('<table'), `Missing table in HTML for ${rt}`);
    assert.ok(payload.attachmentFileName.endsWith('.csv'), `Bad filename for ${rt}`);
    assert.ok(payload.attachmentCsv.split('\n').length >= 1, `Empty CSV for ${rt}`);
  }
});

test('Outlook Web, Outlook 365, Gmail Web compose URLs strip CRLF and encode params', async () => {
  const {
    buildOutlookWebComposeUrl,
    buildOutlookOffice365ComposeUrl,
    buildGmailWebComposeUrl,
  } = await import('./autoMailEngine.ts');

  const outlookLive = buildOutlookWebComposeUrl('buyer@outlook.com', 'SSR\r\nBcc:evil@x.com', 'Summary line');
  assert.equal(outlookLive.startsWith('https://outlook.live.com/mail/0/deeplink/compose?to='), true);
  assert.equal(outlookLive.includes('%0A'), false);

  const outlook365 = buildOutlookOffice365ComposeUrl('buyer@corp.com', 'Daily Sale', 'Body');
  assert.equal(outlook365.startsWith('https://outlook.office.com/mail/0/deeplink/compose?to='), true);

  const gmail = buildGmailWebComposeUrl('buyer@gmail.com', 'Daily Sale', 'Body');
  assert.equal(gmail.startsWith('https://mail.google.com/mail/?view=cm&fs=1&to='), true);
});

test('buildEmlDraftContent generates Outlook-ready X-Unsent RFC-5322 draft with base64 CSV attachment', async () => {
  const { buildEmlDraftContent } = await import('./autoMailEngine.ts');
  const eml = buildEmlDraftContent({
    to: 'buyer@outlook.com',
    subject: 'Daily SSR Report\r\nInjected: bad',
    textBody: 'Assalam-o-Alaikum',
    htmlBody: '<p>SSR Table</p>',
    attachmentFileName: 'SSR_2026.csv',
    attachmentCsv: 'Item,Qty\nPanadol,10',
  });

  assert.equal(eml.includes('X-Unsent: 1\r\n'), true);
  assert.equal(eml.includes('To: buyer@outlook.com\r\n'), true);
  assert.equal(eml.includes('Injected: bad'), true); // CRLF neutralized onto same Subject line
  assert.equal(eml.includes('\r\nInjected: bad'), false);
  assert.equal(eml.includes('Content-Disposition: attachment; filename="SSR_2026.csv"\r\n'), true);
  assert.equal(eml.includes('multipart/mixed'), true);
  assert.equal(eml.includes('multipart/alternative'), true);
  const expectedCsvB64 = Buffer.from('Item,Qty\nPanadol,10', 'utf8').toString('base64');
  assert.equal(eml.includes(expectedCsvB64), true);
});
