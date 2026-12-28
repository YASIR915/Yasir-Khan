import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeJoiningFormStats,
  formatPakCnicInput,
  generateJoiningFormNo,
  getSafeUploadExt,
  isValidJoiningFileId,
  isValidPakCnicFormat,
  resolveJoiningFormProgress,
  validateJoiningForm,
} from './joiningFormEngine.ts';
import type { EmployeeJoiningForm } from '../types/extensions.ts';

function sampleForm(overrides: Partial<EmployeeJoiningForm> = {}): EmployeeJoiningForm {
  return {
    id: 'ejf_1',
    formNo: 'EJF-2026-0001',
    fullName: 'Muhammad Ali',
    fatherName: 'Ahmad Khan',
    cnic: '14301-1234567-1',
    phone: '0300-1112233',
    currentAddress: 'Kohat Road, Kohat',
    designation: 'Salesman / Booker',
    joiningDate: '2026-12-28',
    basicSalary: 35000,
    guarantor1: {
      fullName: 'Tariq Mahmood',
      cnic: '14301-2222222-3',
      phone: '0301-2223344',
      relation: 'Brother',
      address: 'Hangu Road, Kohat',
    },
    guarantor2: {
      fullName: 'Imran Shah',
      cnic: '14301-3333333-5',
      phone: '0302-3334455',
      relation: 'Friend',
      address: 'Jungle Khel, Kohat',
    },
    status: 'draft',
    printedCount: 0,
    attachments: {},
    createdBy: 'Admin',
    createdAt: '2026-12-28T07:00:00.000Z',
    updatedAt: '2026-12-28T07:00:00.000Z',
    ...overrides,
  };
}

test('formatPakCnicInput and isValidPakCnicFormat handle dashes properly', () => {
  assert.equal(formatPakCnicInput('1430112345671'), '14301-1234567-1');
  assert.equal(formatPakCnicInput('14301-1234'), '14301-1234');
  assert.equal(isValidPakCnicFormat('14301-1234567-1'), true);
  assert.equal(isValidPakCnicFormat('14301-12345'), false);
});

test('generateJoiningFormNo increments sequence per year', () => {
  assert.equal(generateJoiningFormNo([], 2026), 'EJF-2026-0001');
  assert.equal(
    generateJoiningFormNo(
      [{ formNo: 'EJF-2026-0001' }, { formNo: 'EJF-2026-0014' }, { formNo: 'EJF-2025-0099' }],
      2026
    ),
    'EJF-2026-0015'
  );
});

test('validateJoiningForm accepts valid 2-guarantor form and blocks duplicate CNICs', () => {
  const ok = validateJoiningForm(sampleForm());
  assert.equal(ok.valid, true);
  assert.equal(ok.errors.length, 0);

  const dupG = validateJoiningForm(
    sampleForm({
      guarantor2: {
        fullName: 'Duplicate Person',
        cnic: '14301-2222222-3',
        phone: '0305-5556677',
        relation: 'Uncle',
        address: 'Kohat',
      },
    })
  );
  assert.equal(dupG.valid, false);
  assert.ok(dupG.errors.some((e) => e.includes('different persons')));

  const dupEmp = validateJoiningForm(
    sampleForm({
      guarantor1: {
        fullName: 'Self',
        cnic: '14301-1234567-1',
        phone: '0300-1112233',
        relation: 'Self',
        address: 'Kohat',
      },
    })
  );
  assert.equal(dupEmp.valid, false);
  assert.ok(dupEmp.errors.some((e) => e.includes('Employee CNIC')));
});

test('resolveJoiningFormProgress and computeJoiningFormStats track uploaded & verified states', () => {
  const f1 = sampleForm({ status: 'draft' });
  const f2 = sampleForm({
    id: 'ejf_2',
    status: 'signed_uploaded',
    attachments: {
      signed_form_page1: {
        slot: 'signed_form_page1',
        fileId: 'jf_123_abc.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 120000,
        uploadedAt: '2026-12-28T07:05:00.000Z',
        uploadedBy: 'Admin',
      },
    },
  });
  const f3 = sampleForm({
    id: 'ejf_3',
    status: 'verified',
    attachments: f2.attachments,
  });

  assert.equal(resolveJoiningFormProgress(f1).completedSteps, 3);
  assert.equal(resolveJoiningFormProgress(f2).completedSteps, 4);
  assert.equal(resolveJoiningFormProgress(f3).pct, 100);

  const stats = computeJoiningFormStats([f1, f2, f3]);
  assert.equal(stats.total, 3);
  assert.equal(stats.awaitingSignedCopy, 1);
  assert.equal(stats.signedUploaded, 1);
  assert.equal(stats.verified, 1);
});

test('upload safety validators reject traversal or unsupported mime types', () => {
  assert.equal(isValidJoiningFileId('jf_1735400000_ab12c.jpg'), true);
  assert.equal(isValidJoiningFileId('../erp-state.json'), false);
  assert.equal(isValidJoiningFileId('evil.html'), false);
  assert.equal(getSafeUploadExt('image/jpeg'), 'jpg');
  assert.equal(getSafeUploadExt('image/svg+xml'), null);
});
