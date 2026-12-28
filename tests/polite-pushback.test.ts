import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  POLITE_PUSHBACK_DISCLAIMER,
  composePolitePushback,
  validateClientPortalUrl,
  type PolitePushbackInput,
} from '../lib/polite-pushback';

const baseInput: PolitePushbackInput = {
  tone: 'warm',
  clientName: 'Amina Patel',
  projectTitle: 'Northwind Fictional Rebrand',
  deliverables: ['Custom booking calendar page', 'Confirmation email template'],
  amountMinor: 45_000,
  currency: 'USD',
  references: [
    { id: 'S2', text: 'Booking and appointment scheduling systems are excluded.' },
    { id: 'S4', text: 'Includes up to two revision rounds on agreed pages.' },
  ],
  scheduleSlipWorkingDays: 3,
  targetLaunchDateAfter: '2026-11-24',
  revisionStatus: { used: 2, included: 2 },
  clientPortalUrl: '/client/fictional-token-001',
};

test('composePolitePushback supports warm, direct, and firm tones with owner-review boundary and zero network calls', () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls: number = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Network and AI calls are forbidden in polite-pushback.');
  };

  try {
    const warm = composePolitePushback({ ...baseInput, tone: 'warm' });
    const direct = composePolitePushback({ ...baseInput, tone: 'direct' });
    const firm = composePolitePushback({ ...baseInput, tone: 'firm' });

    assert.notEqual(warm.body, direct.body);
    assert.notEqual(direct.body, firm.body);
    assert.notEqual(warm.body, firm.body);

    for (const draft of [warm, direct, firm]) {
      assert.equal(draft.requiresOwnerReview, true);
      assert.equal(draft.autoSent, false);
      assert.equal(draft.disclaimer, POLITE_PUSHBACK_DISCLAIMER);
      assert.equal(draft.includedFacts.amountFormatted, '$450.00');
      assert.equal(draft.includedFacts.scheduleSlipWorkingDays, 3);
      assert.equal(draft.includedFacts.references.length, 2);
      assert.ok(draft.body.includes('$450.00'));
      assert.ok(draft.body.includes('[S2]'));
      assert.ok(draft.body.includes('3 working days'));
      assert.ok(draft.body.includes('2026-11-24'));
      assert.ok(draft.body.includes('/client/fictional-token-001'));
    }

    assert.ok(warm.body.startsWith('Hi Amina,'));
    assert.ok(direct.body.startsWith('Hi Amina,'));
    assert.ok(firm.body.startsWith('Hello Amina Patel,'));
    assert.ok(firm.body.includes('will not begin until approved'));

    // Deterministic output for identical inputs
    assert.deepEqual(composePolitePushback({ ...baseInput, tone: 'direct' }), direct);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('composePolitePushback handles 0d schedule buffer, single-day slip, revision status, empty references, single-word names, and missing portal URL', () => {
  const zeroSlip = composePolitePushback({
    tone: 'direct',
    clientName: 'Sam',
    projectTitle: 'Fictional Docs Site',
    deliverables: ['FAQ accordion block'],
    amountMinor: 15_000,
    currency: 'JPY',
    references: [],
    scheduleSlipWorkingDays: 0,
    targetLaunchDateAfter: null,
    revisionStatus: { used: 1, included: 3 },
    clientPortalUrl: null,
  });

  assert.equal(zeroSlip.requiresOwnerReview, true);
  assert.equal(zeroSlip.autoSent, false);
  assert.equal(zeroSlip.includedFacts.amountFormatted, '¥15,000');
  assert.equal(zeroSlip.includedFacts.scheduleSlipWorkingDays, 0);
  assert.deepEqual(zeroSlip.includedFacts.references, []);
  assert.ok(zeroSlip.body.startsWith('Hi Sam,'));
  assert.ok(zeroSlip.body.includes('buffer'));
  assert.ok(zeroSlip.body.includes('0 working days'));
  assert.ok(zeroSlip.includedFacts.revisionSummary?.includes('2 rounds remaining'));
  assert.equal(zeroSlip.body.includes('Agreement references:'), false);
  assert.equal(zeroSlip.body.includes('/client/'), false);

  const exhaustedRevisions = composePolitePushback({
    ...baseInput,
    tone: 'warm',
    scheduleSlipWorkingDays: 1,
    targetLaunchDateAfter: null,
    revisionStatus: { used: 3, included: 2 },
    clientPortalUrl: undefined,
  });

  assert.ok(exhaustedRevisions.body.includes('1 working day'));
  assert.equal(exhaustedRevisions.body.includes('1 working days'), false);
  assert.ok(exhaustedRevisions.includedFacts.revisionSummary?.includes('All 2 included revision rounds have been used (3/2)'));
  assert.ok(exhaustedRevisions.body.includes('reply to confirm'));
});

test('validateClientPortalUrl and composePolitePushback enforce strict URL schemes and reject javascript/data URLs', () => {
  assert.equal(validateClientPortalUrl('/client/fictional-abc-123'), '/client/fictional-abc-123');
  assert.equal(
    validateClientPortalUrl('https://portal.fictional-studio.example/client/fictional-abc-123'),
    'https://portal.fictional-studio.example/client/fictional-abc-123',
  );
  assert.equal(
    validateClientPortalUrl('http://portal.fictional-studio.example/client/fictional-abc-123'),
    'http://portal.fictional-studio.example/client/fictional-abc-123',
  );

  const forbiddenUrls: string[] = [
    'javascript:alert(1)',
    'JAVASCRIPT:void(0)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'ftp://files.fictional-studio.example/quote',
    '//evil.fictional-studio.example/client/token',
    '/admin/settings',
    '/client/../admin',
    'https://user:pass@portal.fictional-studio.example/client/token',
    '   ',
  ];

  for (const badUrl of forbiddenUrls) {
    assert.throws(() => validateClientPortalUrl(badUrl), `Expected rejection for ${badUrl}`);
    assert.throws(
      () => composePolitePushback({ ...baseInput, clientPortalUrl: badUrl }),
      `Expected composePolitePushback rejection for ${badUrl}`,
    );
  }

  // Reject unsupported currency codes inside composePolitePushback
  assert.throws(() => composePolitePushback({ ...baseInput, currency: 'ZZZ' }));
});
