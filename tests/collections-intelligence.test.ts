import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET, POST } from '../app/api/collections/route';
import {
  analyzeInvoiceGate,
  collectionsIntelligence,
  CollectionsNotFoundError,
  previewCollectionsReminder,
} from '../lib/collections-intelligence';
import type { Invoice, Policies, Workspace } from '../lib/domain';
import { sessionToken } from '../lib/auth';
import { db } from '../lib/store';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const defaultPolicies: Policies = {
  protectedClient: false,
  reminderLimit: 3,
  cooldownDays: 7,
};

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'FICTIONAL-INV-001',
    proposalId: 'base',
    status: 'UNPAID',
    amountCents: 200000,
    outstandingCents: 200000,
    createdAt: '2026-10-01T00:00:00.000Z',
    dueDate: '2026-10-10',
    reminders: 0,
    ...overrides,
  };
}

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  const extraInvoicedId = '11111111-1111-4111-8111-111111111111';
  const extraUninvoicedId = '22222222-2222-4222-8222-222222222222';
  const extraAwaitingId = '33333333-3333-4333-8333-333333333333';
  return {
    version: 7,
    mode: 'sandbox',
    clientToken: 'fictional-client-token-collections',
    agreement: {
      title: 'Fictional Studio Website\u0007 https://evil.example/phish',
      clientName: 'Fictional Client\nName',
      clientEmail: 'fictional-client@fictional.example',
      amountCents: 250000,
      clauses: [
        { id: 'S1', text: 'Five marketing pages included.' },
        { id: 'S2', text: 'Custom booking is excluded.' },
      ],
    },
    agreementStatus: 'accepted',
    agreementAcceptedAt: '2026-10-01T09:00:00.000Z',
    proposals: [
      {
        id: extraInvoicedId,
        origin: 'manual',
        manualSubmissionKey: 'manual-extra-invoiced',
        request: 'Add booking module.',
        amountCents: 80000,
        deliverables: ['Booking page www.evil.example/bad'],
        status: 'accepted',
        approvedAt: '2026-10-02T09:00:00.000Z',
        acceptedAt: '2026-10-02T12:00:00.000Z',
      },
      {
        id: extraUninvoicedId,
        origin: 'manual',
        manualSubmissionKey: 'manual-extra-uninvoiced',
        request: 'Add analytics setup.',
        amountCents: 45000,
        deliverables: ['Analytics dashboard setup'],
        status: 'accepted',
        approvedAt: '2026-10-03T09:00:00.000Z',
        acceptedAt: '2026-10-03T12:00:00.000Z',
      },
      {
        id: extraAwaitingId,
        origin: 'manual',
        manualSubmissionKey: 'manual-extra-awaiting',
        request: 'Add newsletter signup.',
        amountCents: 30000,
        deliverables: ['Newsletter signup block'],
        status: 'approved',
        approvedAt: '2026-10-04T09:00:00.000Z',
      },
    ],
    invoices: [
      makeInvoice({
        id: 'FICTIONAL-BASE-PARTIAL',
        proposalId: 'base',
        status: 'PARTIALLY_PAID',
        amountCents: 250000,
        outstandingCents: 100000,
        dueDate: '2026-10-10',
        reminders: 0,
      }),
      makeInvoice({
        id: 'FICTIONAL-EXTRA-DRAFT',
        proposalId: extraInvoicedId,
        status: 'DRAFT',
        amountCents: 80000,
        outstandingCents: 80000,
        dueDate: '2026-10-25',
        reminders: 0,
      }),
      makeInvoice({
        id: 'FICTIONAL-EXAMPLE-IGNORE',
        proposalId: 'example',
        status: 'UNPAID',
        amountCents: 999999,
        outstandingCents: 999999,
        dueDate: '2026-09-01',
        reminders: 0,
      }),
    ],
    audit: [],
    policies: defaultPolicies,
    ...overrides,
  };
}

test('analyzeInvoiceGate computes blockerCodes and exact nextEligibleDate across overdue, promise, cooldown, VIP, limit, and pendingReminder', () => {
  // 1. Eligible now: overdue, no cooldown, no promise
  const eligible = analyzeInvoiceGate(makeInvoice({ dueDate: '2026-10-10' }), defaultPolicies, undefined, NOW);
  assert.equal(eligible.eligibleToSendNow, true);
  assert.deepEqual(eligible.blockerCodes, []);
  assert.equal(eligible.overdueDays, 10);
  assert.equal(eligible.nextEligibleDate, '2026-10-11');

  // 2. Not overdue yet -> nextEligibleDate is dayAfter(dueDate)
  const notOverdue = analyzeInvoiceGate(makeInvoice({ dueDate: '2026-10-25' }), defaultPolicies, undefined, NOW);
  assert.equal(notOverdue.eligibleToSendNow, false);
  assert.deepEqual(notOverdue.blockerCodes, ['not_overdue']);
  assert.equal(notOverdue.nextEligibleDate, '2026-10-26');

  // 3. Promise date pauses until dayAfter(promiseDate), beating earlier dueDate and cooldown
  const promised = analyzeInvoiceGate(
    makeInvoice({ dueDate: '2026-10-10', lastRemindedAt: '2026-10-15T08:00:00.000Z', reminders: 1 }),
    defaultPolicies,
    '2026-10-28',
    NOW,
  );
  assert.equal(promised.eligibleToSendNow, false);
  assert.ok(promised.blockerCodes.includes('promise_paused'));
  assert.ok(promised.blockerCodes.includes('cooldown_active'));
  assert.equal(promised.promisePausedUntil, '2026-10-28');
  assert.equal(promised.cooldownEndsAt, '2026-10-22T08:00:00.000Z');
  assert.equal(promised.nextEligibleDate, '2026-10-29');

  // 4. Cooldown active without promise -> nextEligibleDate is cooldown civil date
  const cooling = analyzeInvoiceGate(
    makeInvoice({ dueDate: '2026-10-10', lastRemindedAt: '2026-10-16T18:00:00.000Z', reminders: 1 }),
    defaultPolicies,
    undefined,
    NOW,
  );
  assert.deepEqual(cooling.blockerCodes, ['cooldown_active']);
  assert.equal(cooling.nextEligibleDate, '2026-10-23');

  // 5. Hard blockers return nextEligibleDate === null
  const vip = analyzeInvoiceGate(makeInvoice(), { ...defaultPolicies, protectedClient: true }, undefined, NOW);
  assert.ok(vip.blockerCodes.includes('protected_client'));
  assert.equal(vip.nextEligibleDate, null);

  const maxed = analyzeInvoiceGate(makeInvoice({ reminders: 3 }), defaultPolicies, undefined, NOW);
  assert.ok(maxed.blockerCodes.includes('reminder_limit_reached'));
  assert.equal(maxed.remainingReminders, 0);
  assert.equal(maxed.nextEligibleDate, null);

  const pending = analyzeInvoiceGate(
    makeInvoice({ pendingReminder: { draftId: 'draft-1', startedAt: '2026-10-19T00:00:00.000Z' } }),
    defaultPolicies,
    undefined,
    NOW,
  );
  assert.ok(pending.blockerCodes.includes('pending_reminder'));
  assert.equal(pending.nextEligibleDate, null);

  const paid = analyzeInvoiceGate(makeInvoice({ status: 'PAID', outstandingCents: 0 }), defaultPolicies, undefined, NOW);
  assert.ok(paid.blockerCodes.includes('not_receivable'));
  assert.equal(paid.nextEligibleDate, null);
});

test('collectionsIntelligence computes exact integer-cent funnel, excludes example invoices, and tracks uninvoiced accepted scope', () => {
  const ws = makeWorkspace();
  const report = collectionsIntelligence(ws, NOW);

  assert.equal(report.version, 7);
  assert.equal(report.currency, 'USD');
  assert.equal(report.invoices.length, 2); // example invoice excluded
  assert.equal(report.funnel.acceptedAgreementCents, 250000);
  assert.equal(report.funnel.acceptedExtrasCents, 125000); // 80000 + 45000
  assert.equal(report.funnel.approvedAwaitingAcceptanceCents, 30000);
  assert.equal(report.funnel.totalCommittedScopeCents, 375000);
  assert.equal(report.funnel.invoicedNonCancelledCents, 330000); // 250000 + 80000
  assert.equal(report.funnel.collectedCents, 150000); // 250000 - 100000 partial payment
  assert.equal(report.funnel.receivableCents, 100000);
  assert.equal(report.funnel.overdueCents, 100000);
  assert.equal(report.uninvoicedAcceptedAgreementCents, 0);
  assert.equal(report.uninvoicedAcceptedExtras.length, 1);
  assert.equal(report.uninvoicedAcceptedExtras[0].amountCents, 45000);
  assert.equal(report.funnel.uninvoicedCommittedCents, 45000);

  // Action priority order: send_reminder_now (2) -> send_draft_invoice (3) -> invoice_accepted_scope (4)
  assert.deepEqual(
    report.nextActions.map(a => a.kind),
    ['send_reminder_now', 'send_draft_invoice', 'invoice_accepted_scope'],
  );

  // Cancelled base invoice leaves accepted agreement uninvoiced
  const cancelledWs = makeWorkspace({
    invoices: [makeInvoice({ id: 'FICTIONAL-BASE-CANCELLED', proposalId: 'base', status: 'CANCELLED', amountCents: 250000, outstandingCents: 0 })],
  });
  const cancelledReport = collectionsIntelligence(cancelledWs, NOW);
  assert.equal(cancelledReport.uninvoicedAcceptedAgreementCents, 250000);
  assert.equal(cancelledReport.funnel.uninvoicedCommittedCents, 375000);
});

test('previewCollectionsReminder supports gentle, firm, and final tones and sanitizes control chars and URLs', () => {
  const ws = makeWorkspace();
  for (const tone of ['gentle', 'firm', 'final'] as const) {
    const preview = previewCollectionsReminder(ws, 'FICTIONAL-BASE-PARTIAL', tone, NOW);
    assert.equal(preview.advisoryOnly, true);
    assert.equal(preview.previewOnly, true);
    assert.equal(preview.tone, tone);
    assert.equal(preview.eligibleToSendNow, true);
    assert.equal(preview.recipientEmail, 'fictional-client@fictional.example');
    assert.ok(preview.body.includes('FICTIONAL-BASE-PARTIAL'));
    assert.ok(preview.body.includes('$1,000'));
    assert.ok(preview.body.includes('2026-10-10'));
    assert.ok(preview.body.includes('10 days past due'));
    assert.equal(preview.body.includes('https://evil.example'), false);
    assert.equal(/[\u0000-\u001f\u007f]/.test(preview.body), false);
    assert.match(preview.notice, /draftReminder -> sendReminder/);
  }

  // Extra invoice sanitizes www URLs from deliverables
  const extraPreview = previewCollectionsReminder(ws, 'FICTIONAL-EXTRA-DRAFT', 'firm', NOW);
  assert.equal(extraPreview.body.includes('www.evil.example'), false);
  assert.ok(extraPreview.body.includes('[link removed]'));

  // Example or missing invoices throw CollectionsNotFoundError
  assert.throws(() => previewCollectionsReminder(ws, 'FICTIONAL-EXAMPLE-IGNORE', 'gentle', NOW), CollectionsNotFoundError);
  assert.throws(() => previewCollectionsReminder(ws, 'MISSING-INV', 'gentle', NOW), CollectionsNotFoundError);
});

test('GET and POST /api/collections enforce auth, sameOrigin, 404 non-seeding, 413/400 validation, non-mutation, safe 503 diagnostics, and NUDGE_AI_ENABLED=false', async () => {
  const saved = {
    mode: process.env.NUDGE_MODE,
    path: process.env.NUDGE_DB_PATH,
    admin: process.env.NUDGE_ADMIN_TOKEN,
    ai: process.env.NUDGE_AI_ENABLED,
  };
  const oldFetch = globalThis.fetch;
  const oldConsoleError = console.error;
  let fetchCalls: number = 0;
  const loggedErrors: string[] = [];

  process.env.NUDGE_MODE = 'sandbox';
  process.env.NUDGE_DB_PATH = `./data/collections-${randomUUID()}.sqlite`;
  process.env.NUDGE_ADMIN_TOKEN = 'fictional-collections-owner-secret-token';
  process.env.NUDGE_AI_ENABLED = 'false';
  globalThis.fetch = async () => {
    fetchCalls++;
    throw Error('Network forbidden');
  };
  console.error = (...args: unknown[]) => {
    loggedErrors.push(args.map(arg => String(arg)).join(' '));
  };

  const cookie = sessionToken();
  const origin = 'http://localhost:3000';
  const get = (token: string | undefined = cookie) =>
    GET(
      new NextRequest(`${origin}/api/collections`, {
        method: 'GET',
        headers: token ? { cookie: `nudge_session=${token}` } : {},
      }),
    );
  const postRaw = (rawBody: string, token: string | undefined = cookie, reqOrigin: string = origin) =>
    POST(
      new NextRequest(`${origin}/api/collections`, {
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: reqOrigin,
          'content-type': 'application/json',
          ...(token ? { cookie: `nudge_session=${token}` } : {}),
        },
        body: rawBody,
      }),
    );

  try {
    // 401 unauthenticated
    assert.equal(get('').status, 401);
    assert.equal((await postRaw(JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL' }), '')).status, 401);

    // 403 cross-origin POST
    assert.equal(
      (await postRaw(JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL' }), cookie, 'https://foreign.example')).status,
      403,
    );

    // 404 when workspace is missing and must NEVER auto-seed
    const missingGet = get();
    assert.equal(missingGet.status, 404);
    assert.equal(missingGet.headers.get('cache-control'), 'no-store');
    assert.equal(missingGet.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(
      (await postRaw(JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL' }))).status,
      404,
    );
    assert.equal(db().prepare('SELECT COUNT(*) AS count FROM workspaces').get()!.count, 0);

    // Seed workspace directly
    const ws = makeWorkspace();
    const storedJson = JSON.stringify(ws);
    db().prepare('INSERT OR REPLACE INTO workspaces VALUES (?, ?)').run('sandbox', storedJson);

    // 200 GET and POST under PRAGMA query_only=ON (proves zero SQLite writes)
    db().exec('PRAGMA query_only=ON');
    try {
      const okGet = get();
      assert.equal(okGet.status, 200);
      assert.equal(okGet.headers.get('cache-control'), 'no-store');
      assert.equal(okGet.headers.get('x-content-type-options'), 'nosniff');
      const getBody = await okGet.json();
      assert.equal(getBody.stateSource, 'local-records');
      assert.equal(getBody.funnel.totalCommittedScopeCents, 375000);

      // 413 oversized body
      const oversized = await postRaw('x'.repeat(65537));
      assert.equal(oversized.status, 413);

      // 400 malformed JSON & invalid schema
      assert.equal((await postRaw('{"broken":')).status, 400);
      assert.equal((await postRaw(JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL', tone: 'angry' }))).status, 400);
      assert.equal((await postRaw(JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL', extra: true }))).status, 400);

      // 404 unknown invoice
      assert.equal((await postRaw(JSON.stringify({ type: 'previewReminderNote', invoiceId: 'UNKNOWN-INV' }))).status, 404);

      // 200 valid preview
      const okPost = await postRaw(
        JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL', tone: 'final' }),
      );
      assert.equal(okPost.status, 200);
      assert.equal(okPost.headers.get('cache-control'), 'no-store');
      assert.equal(okPost.headers.get('x-content-type-options'), 'nosniff');
      const postBody = await okPost.json();
      assert.equal(postBody.advisoryOnly, true);
      assert.equal(postBody.previewOnly, true);
      assert.equal(postBody.tone, 'final');
      assert.equal(postBody.version, 7);
    } finally {
      db().exec('PRAGMA query_only=OFF');
    }

    // DB row byte-identical
    assert.equal(
      String(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox')!.body),
      storedJson,
    );

    // Corrupt JSON -> 503 with safe fixed-category diagnostics and zero secret leakage
    const privateSecret = 'fictional-private-diagnostic-collections-secret';
    db().prepare('UPDATE workspaces SET body = ? WHERE mode = ?').run(`{"secret":"${privateSecret}"`, 'sandbox');
    const corruptGet = get();
    assert.equal(corruptGet.status, 503);
    assert.equal((await corruptGet.text()).includes(privateSecret), false);
    const corruptPost = await postRaw(
      JSON.stringify({ type: 'previewReminderNote', invoiceId: 'FICTIONAL-BASE-PARTIAL' }),
    );
    assert.equal(corruptPost.status, 503);
    assert.equal((await corruptPost.text()).includes(privateSecret), false);

    assert.equal(loggedErrors.length, 2);
    for (const line of loggedErrors) {
      assert.equal(line.includes(privateSecret), false);
      const parsed = JSON.parse(line) as Record<string, unknown>;
      assert.deepEqual(Object.keys(parsed).sort(), ['category', 'event', 'route']);
      assert.equal(parsed.event, 'nudge_api_error');
      assert.equal(parsed.category, 'json_parse_error');
    }

    assert.equal(fetchCalls, 0);
  } finally {
    console.error = oldConsoleError;
    globalThis.fetch = oldFetch;
    for (const [k, v] of Object.entries({
      NUDGE_MODE: saved.mode,
      NUDGE_DB_PATH: saved.path,
      NUDGE_ADMIN_TOKEN: saved.admin,
      NUDGE_AI_ENABLED: saved.ai,
    })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
