import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDefaultWhatsAppMessage,
  buildWhatsAppAppUrl,
  buildWhatsAppDirectWebUrl,
  buildWhatsAppWebUrl,
  formatWhatsAppPhoneDisplay,
  normalizeWhatsAppPhone,
} from './whatsappShare';

test('normalizeWhatsAppPhone handles Pakistani and international formats', () => {
  assert.equal(normalizeWhatsAppPhone('0300-1234567'), '923001234567');
  assert.equal(normalizeWhatsAppPhone('+92 333 9876543'), '923339876543');
  assert.equal(normalizeWhatsAppPhone('0092 311 5556667'), '923115556667');
  assert.equal(normalizeWhatsAppPhone('3001234567'), '923001234567');
  assert.equal(normalizeWhatsAppPhone('12345'), '');
  assert.equal(formatWhatsAppPhoneDisplay('0300-1234567'), '+92 300 1234567');
});

test('buildWhatsAppDirectWebUrl skips wa.me landing page and encodes text', () => {
  assert.equal(
    buildWhatsAppDirectWebUrl('0300-1234567', 'Invoice #101\nTotal: 500'),
    'https://web.whatsapp.com/send?phone=923001234567&text=Invoice%20%23101%0ATotal%3A%20500'
  );
  assert.equal(buildWhatsAppDirectWebUrl('', 'Hello'), 'https://web.whatsapp.com/');
  assert.equal(
    buildWhatsAppWebUrl('03001234567', 'Hi'),
    'https://wa.me/923001234567?text=Hi'
  );
  assert.equal(
    buildWhatsAppAppUrl('03001234567', 'Hi'),
    'whatsapp://send?phone=923001234567&text=Hi'
  );
});

test('buildDefaultWhatsAppMessage formats company, title, subtitle, and filename', () => {
  const msg = buildDefaultWhatsAppMessage({
    companyName: 'AL-HARRAM ENTERPRISES, KOHAT.',
    title: 'Invoice #INV-42640',
    subtitle: 'Total: PKR 15,000',
    fileName: 'inv_42640.pdf',
  });
  assert.match(msg, /\*AL-HARRAM ENTERPRISES, KOHAT\.\*/);
  assert.match(msg, /Invoice #INV-42640/);
  assert.match(msg, /Total: PKR 15,000/);
  assert.match(msg, /PDF File: inv_42640\.pdf/);
});
