import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatApproxKb,
  isValidImageDataUrl,
  MAX_RECEIVING_PHOTO_DATA_URL_LEN,
  resolveReceivingProofType,
} from './imageProof.ts';

test('isValidImageDataUrl accepts safe compressed image data URLs and rejects invalid ones', () => {
  const okJpg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
  const okPng = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(isValidImageDataUrl(okJpg, MAX_RECEIVING_PHOTO_DATA_URL_LEN), true);
  assert.equal(isValidImageDataUrl(okPng, MAX_RECEIVING_PHOTO_DATA_URL_LEN), true);
  assert.equal(isValidImageDataUrl('https://evil.example/a.png', MAX_RECEIVING_PHOTO_DATA_URL_LEN), false);
  assert.equal(isValidImageDataUrl('data:image/svg+xml;base64,PHN2Zz4=', MAX_RECEIVING_PHOTO_DATA_URL_LEN), false);
  assert.equal(isValidImageDataUrl('data:image/jpeg;base64,' + 'A'.repeat(200), 100), false);
});

test('resolveReceivingProofType classifies signature, photo, both, otp, and none', () => {
  assert.equal(resolveReceivingProofType({}), 'none');
  assert.equal(resolveReceivingProofType({ otpCode: '4829' }), 'otp');
  assert.equal(resolveReceivingProofType({ signatureDataUrl: 'data:image/png;base64,AA==' }), 'signature');
  assert.equal(resolveReceivingProofType({ receivingPhotoDataUrl: 'data:image/jpeg;base64,BB==' }), 'photo');
  assert.equal(
    resolveReceivingProofType({
      signatureDataUrl: 'data:image/png;base64,AA==',
      receivingPhotoDataUrl: 'data:image/jpeg;base64,BB==',
    }),
    'both'
  );
});

test('formatApproxKb estimates size cleanly', () => {
  const sample = 'data:image/jpeg;base64,' + 'A'.repeat(4000);
  assert.equal(formatApproxKb(sample), '3 KB');
  assert.equal(formatApproxKb(undefined), '0 KB');
});
