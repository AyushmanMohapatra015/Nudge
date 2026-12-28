import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET as ownerGet, POST as ownerPost } from '../app/api/workspace/route';
import { GET as clientGet, POST as clientPost } from '../app/api/client/[token]/route';
import { sessionToken } from '../lib/auth';
import { isManualProposal } from '../lib/domain';
import { mutate, read, seed } from '../lib/store';

const envKeys = [
  'NUDGE_MODE',
  'NUDGE_DB_PATH',
  'NUDGE_ADMIN_TOKEN',
  'NUDGE_AI_ENABLED',
  'NUDGE_AI_PROVIDER',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_MODEL',
  'ELASTIC_KIBANA_URL',
  'ELASTIC_API_KEY',
  'ELASTIC_AGENT_ID',
  'PAYPAL_CLIENT_ID',
  'PAYPAL_CLIENT_SECRET',
  'PAYPAL_MERCHANT_EMAIL',
];

async function withIsolatedWorkspace(
  modeValue: 'sandbox' | 'demo',
  run: (ctx: {
    ownerReq: (body?: unknown, extraHeaders?: Record<string, string>) => NextRequest;
    clientReq: (token: string, body?: unknown) => NextRequest;
    fetchCalls: () => number;
    setFetchImpl: (fn: typeof globalThis.fetch) => void;
  }) => Promise<void>,
) {
  const before = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
  const originalFetch = globalThis.fetch;
  for (const k of envKeys) delete process.env[k];
  process.env.NUDGE_MODE = modeValue;
  process.env.NUDGE_DB_PATH = `./data/manual-scope-${randomUUID()}.sqlite`;
  if (modeValue === 'sandbox') {
    process.env.NUDGE_ADMIN_TOKEN = 'fictional-manual-test-secret-long-enough';
  }
  let calls = 0;
  let fetchImpl: typeof globalThis.fetch = async () => {
    calls++;
    throw new Error('Network forbidden in manual workflow tests');
  };
  globalThis.fetch = (input, init) => fetchImpl(input, init);
  const ownerReq = (body?: unknown, extraHeaders: Record<string, string> = {}) => {
    const cookieHeader: Record<string, string> = modeValue === 'sandbox' ? { cookie: `nudge_session=${sessionToken()}` } : {};
    return new NextRequest('http://localhost:3000/api/workspace', {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        ...cookieHeader,
        ...extraHeaders,
      },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
  };
  const clientReq = (token: string, body?: unknown) =>
    new NextRequest(`http://localhost:3000/api/client/${token}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  try {
    await run({
      ownerReq,
      clientReq,
      fetchCalls: () => calls,
      setFetchImpl: fn => {
        fetchImpl = (input, init) => {
          calls++;
          return fn(input, init);
        };
      },
    });
  } finally {
    globalThis.fetch = originalFetch;
    for (const k of envKeys) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  }
}

test('manual draft creation works in sandbox with AI disabled/unconfigured and makes zero network calls', async () => {
  await withIsolatedWorkspace('sandbox', async ({ ownerReq, clientReq, fetchCalls, setFetchImpl }) => {
    mutate(s => {
      Object.assign(s, seed());
      s.agreementStatus = 'accepted';
    });
    const before = read();
    const submissionKey = 'manual-booking-001';

    const createRes = await ownerPost(
      ownerReq({
        type: 'createManualProposal',
        expectedVersion: before.version,
        submissionKey,
        request: 'Please add a built-in appointment booking system with available time slots.',
        deliverables: ['Built-in appointment booking page with available time slots'],
      }),
    );
    assert.equal(createRes.status, 200);
    assert.equal(fetchCalls(), 0, 'manual creation must make zero network/model calls');

    const afterCreate = read();
    assert.equal(afterCreate.invoices.length, 0, 'manual creation must not create an invoice');
    assert.equal(afterCreate.proposals.length, 1);
    const draft = afterCreate.proposals[0];
    assert.equal(draft.origin, 'manual');
    assert.equal(draft.analysis, undefined, 'manual draft must not invent AI analysis');
    assert.equal(isManualProposal(draft), true);
    assert.equal(draft.status, 'draft');
    assert.equal(draft.amountCents, 0);
    assert.deepEqual(draft.deliverables, ['Built-in appointment booking page with available time slots']);
    assert.ok(afterCreate.audit.some(a => a.actor === 'You' && a.title === 'Manual scope draft created'));
    assert.equal(afterCreate.audit.some(a => /Elastic|Claude|Simulation/i.test(a.actor)), false);

    // Owner cannot approve before explicit human scope review.
    const unreviewedApprove = await ownerPost(
      ownerReq({
        type: 'approveProposal',
        id: draft.id,
        reviewId: 'missing',
        extrasConfirmed: true,
        amountCents: 30000,
        deliverables: draft.deliverables,
      }),
    );
    assert.equal(unreviewedApprove.status, 400);

    // Included and ambiguous manual reviews remain unchargeable.
    const includedReview = await ownerPost(
      ownerReq({
        type: 'reviewScope',
        id: draft.id,
        expectedReviewId: '',
        classification: 'included',
        rationale: 'Checked against S1 and temporarily marked included to verify pricing block.',
        references: ['S1'],
        clarification: '',
        deliverables: draft.deliverables,
      }),
    );
    assert.equal(includedReview.status, 200);
    const includedReviewId = read().proposals[0].scopeReview!.id;
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'approveProposal',
            id: draft.id,
            reviewId: includedReviewId,
            extrasConfirmed: true,
            amountCents: 30000,
            deliverables: draft.deliverables,
          }),
        )
      ).status,
      400,
    );

    const ambiguousReview = await ownerPost(
      ownerReq({
        type: 'reviewScope',
        id: draft.id,
        expectedReviewId: includedReviewId,
        classification: 'ambiguous',
        rationale: 'Need clarification on whether the client wants an external link or built-in slots.',
        references: ['S3'],
        clarification: '',
        deliverables: draft.deliverables,
      }),
    );
    assert.equal(ambiguousReview.status, 200);
    const ambiguousReviewId = read().proposals[0].scopeReview!.id;
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'approveProposal',
            id: draft.id,
            reviewId: ambiguousReviewId,
            extrasConfirmed: true,
            amountCents: 30000,
            deliverables: draft.deliverables,
          }),
        )
      ).status,
      400,
    );

    // Additional review requires supporting clause or >= 20-char clarification.
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'reviewScope',
            id: draft.id,
            expectedReviewId: ambiguousReviewId,
            classification: 'additional',
            rationale: 'Booking systems are explicitly excluded from the original fixed-price scope.',
            references: [],
            clarification: '',
            deliverables: draft.deliverables,
          }),
        )
      ).status,
      400,
    );

    const additionalReview = await ownerPost(
      ownerReq({
        type: 'reviewScope',
        id: draft.id,
        expectedReviewId: ambiguousReviewId,
        classification: 'additional',
        rationale: 'Private owner rationale: S3 excludes booking systems and S4 requires a separate quote.',
        references: ['S3', 'S4'],
        clarification: 'Private owner clarification note for internal record only.',
        deliverables: draft.deliverables,
      }),
    );
    assert.equal(additionalReview.status, 200);
    const additionalReviewId = read().proposals[0].scopeReview!.id;

    // Changed deliverables after review are rejected.
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'approveProposal',
            id: draft.id,
            reviewId: additionalReviewId,
            extrasConfirmed: true,
            amountCents: 30000,
            deliverables: [...draft.deliverables, 'Unreviewed extra item'],
          }),
        )
      ).status,
      400,
    );

    // Approve with owner-set price and intended client explanation.
    const approveRes = await ownerPost(
      ownerReq({
        type: 'approveProposal',
        id: draft.id,
        reviewId: additionalReviewId,
        extrasConfirmed: true,
        amountCents: 30000,
        deliverables: draft.deliverables,
        clientMessage: 'Appointment booking is excluded under S3 and quoted separately per S4.',
      }),
    );
    assert.equal(approveRes.status, 200);
    assert.equal(read().proposals[0].status, 'approved');
    assert.equal(read().proposals[0].amountCents, 30000);
    assert.equal(read().proposals[0].analysis, undefined);

    // Client view omits owner-private rationale, clarification, request, origin and submission key.
    const token = read().clientToken;
    const clientCtx = { params: Promise.resolve({ token }) };
    const clientViewRes = await clientGet(clientReq(token), clientCtx);
    assert.equal(clientViewRes.status, 200);
    const clientPayload = await clientViewRes.json();
    const rawClientJson = JSON.stringify(clientPayload);
    assert.equal(rawClientJson.includes('Private owner rationale'), false);
    assert.equal(rawClientJson.includes('Private owner clarification'), false);
    assert.equal(rawClientJson.includes(submissionKey), false);
    assert.equal('origin' in clientPayload.proposals[0], false);
    assert.equal('analysis' in clientPayload.proposals[0], false);
    assert.equal('scopeReview' in clientPayload.proposals[0], false);
    assert.equal(clientPayload.proposals[0].clientExplanation.message, 'Appointment booking is excluded under S3 and quoted separately per S4.');

    // Invoice creation remains blocked until client accepts.
    assert.equal((await ownerPost(ownerReq({ type: 'createInvoice', id: draft.id }))).status, 400);

    // Client accepts through the scoped client link.
    const acceptRes = await clientPost(clientReq(token, { type: 'acceptProposal', id: draft.id }), clientCtx);
    assert.equal(acceptRes.status, 200);
    const acceptedClientPayload = await acceptRes.json();
    const ownerAfterAccept = await (await ownerGet(ownerReq())).json();
    assert.equal(read().proposals[0].status, 'accepted');
    assert.equal(acceptedClientPayload.acceptanceReceipt.fingerprint.value, ownerAfterAccept.acceptanceReceipt.fingerprint.value);
    assert.equal(acceptedClientPayload.acceptanceReceipt.totals.acceptedExtrasCents, 30000);
    assert.equal(ownerAfterAccept.acceptanceReceipt.acceptedExtras[0].draftProvenance, 'manual');
    assert.equal(fetchCalls(), 0);

    // Exercise the existing sandbox payment boundary with transport mocks only.
    Object.assign(process.env, {
      PAYPAL_CLIENT_ID: 'fictional-manual-paypal-id',
      PAYPAL_CLIENT_SECRET: 'fictional-manual-paypal-secret',
      PAYPAL_MERCHANT_EMAIL: 'merchant@example.com',
    });
    let creates = 0, sends = 0;
    let remoteStatus = 'DRAFT';
    setFetchImpl(async (input, init) => {
      const url = String(input);
      assert.ok(url.startsWith('https://api-m.sandbox.paypal.com/'), 'only sandbox PayPal transport allowed');
      if (url.endsWith('/v1/oauth2/token')) return Response.json({ access_token: 'fictional-token', expires_in: 3600 });
      if (url.endsWith('/v2/invoicing/invoices') && init?.method === 'POST') {
        creates++;
        const body = JSON.parse(String(init.body));
        assert.equal(body.items[0].unit_amount.value, '300.00');
        assert.equal(body.primary_recipients[0].billing_info.email_address, read().agreement.clientEmail);
        return Response.json({ id: 'INV2-MANUAL-0001' }, { status: 201 });
      }
      if (url.endsWith('/INV2-MANUAL-0001/send') && init?.method === 'POST') {
        sends++;
        remoteStatus = 'SENT';
        return new Response(null, { status: 202 });
      }
      if (url.endsWith('/INV2-MANUAL-0001')) return Response.json({
        id: 'INV2-MANUAL-0001', status: remoteStatus,
        amount: { value: '300.00', currency_code: 'USD' },
        due_amount: { value: '300.00', currency_code: 'USD' },
      });
      throw Error('Unexpected mocked sandbox request');
    });
    assert.equal((await ownerPost(ownerReq({ type: 'createInvoice', id: draft.id }))).status, 200);
    assert.equal(creates, 1);
    assert.equal(sends, 0, 'creation must not send the invoice');
    assert.equal(read().invoices[0].status, 'DRAFT');
    assert.equal((await ownerPost(ownerReq({ type: 'createInvoice', id: draft.id }))).status, 400);
    assert.equal(creates, 1, 'duplicate invoice creation blocked');
    assert.equal((await ownerPost(ownerReq({ type: 'sendInvoice', id: 'INV2-MANUAL-0001' }))).status, 200);
    assert.equal(sends, 1, 'sending requires its own explicit action');
    assert.equal(read().invoices[0].status, 'UNPAID');
    assert.equal(read().invoices[0].outstandingCents, 30000);
    const afterInvoiceClient = await (await clientGet(clientReq(token), clientCtx)).json();
    assert.equal(afterInvoiceClient.acceptanceReceipt.fingerprint.value, acceptedClientPayload.acceptanceReceipt.fingerprint.value, 'mutable invoice status must not change accepted-terms fingerprint');
    assert.equal(afterInvoiceClient.acceptanceReceipt.paymentStatus.invoices[0].status, 'UNPAID');

  });
});

test('failed AI call never auto-creates a manual draft, while explicit manual creation succeeds after failure', async () => {
  await withIsolatedWorkspace('sandbox', async ({ ownerReq, fetchCalls, setFetchImpl }) => {
    process.env.NUDGE_AI_ENABLED = 'true';
    process.env.NUDGE_AI_PROVIDER = 'elastic';
    process.env.ELASTIC_KIBANA_URL = 'https://scope.elastic.cloud';
    process.env.ELASTIC_API_KEY = 'fictional-key';
    process.env.ELASTIC_AGENT_ID = 'nudge-scope';
    setFetchImpl(async () => Response.json({ error: 'expired trial' }, { status: 401 }));

    mutate(s => {
      Object.assign(s, seed());
      s.agreementStatus = 'accepted';
    });

    const failedAi = await ownerPost(ownerReq({ type: 'analyze', request: 'Please add an appointment booking calendar.' }));
    assert.equal(failedAi.status, 400);
    assert.equal(fetchCalls(), 1);
    assert.equal(read().proposals.length, 0, 'failed AI call must never silently create a manual draft');

    const currentVersion = read().version;
    const manualRes = await ownerPost(
      ownerReq({
        type: 'createManualProposal',
        expectedVersion: currentVersion,
        submissionKey: 'manual-after-ai-failure-01',
        request: 'Please add an appointment booking calendar.',
        deliverables: ['Appointment booking calendar'],
      }),
    );
    assert.equal(manualRes.status, 200);
    assert.equal(fetchCalls(), 1, 'explicit manual creation after AI failure must not call the provider');
    assert.equal(read().proposals.length, 1);
    assert.equal(read().proposals[0].origin, 'manual');
    assert.equal(read().proposals[0].analysis, undefined);
    for (const [index, response] of [
      async () => Response.json({ status: 'completed', response: { message: '{"invalid":true}' } }),
      async () => { throw Error('Fictional offline transport'); },
    ].entries()) {
      setFetchImpl(response);
      const count = read().proposals.length;
      assert.equal((await ownerPost(ownerReq({ type: 'analyze', request: 'Please add appointment booking.' }))).status, 400);
      assert.equal(read().proposals.length, count, 'bad AI output and offline errors cannot create drafts');
      const calls = fetchCalls();
      assert.equal((await ownerPost(ownerReq({ type: 'createManualProposal', expectedVersion: read().version,
        submissionKey: `manual-after-failure-${index}`, request: 'Please add appointment booking.', deliverables: ['Appointment booking'] }))).status, 200);
      assert.equal(fetchCalls(), calls, 'manual continuation makes no new network calls');
    }
  });
});

test('manual draft enforces auth, origin, size, agreement, lock, stale, repeat and dismissal boundaries', async () => {
  await withIsolatedWorkspace('sandbox', async ({ ownerReq, fetchCalls }) => {
    mutate(s => {
      Object.assign(s, seed());
    });
    const basePayload = () => ({
      type: 'createManualProposal',
      expectedVersion: read().version,
      submissionKey: 'manual-guard-key-01',
      request: 'Please add a booking form with calendar slots.',
      deliverables: ['Booking form with calendar slots'],
    });

    // Unaccepted agreement rejected.
    assert.equal((await ownerPost(ownerReq(basePayload()))).status, 400);

    mutate(s => {
      s.agreementStatus = 'accepted';
    });

    // Unauthorized (missing cookie) rejected.
    const unauth = new NextRequest('http://localhost:3000/api/workspace', {
      method: 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' },
      body: JSON.stringify(basePayload()),
    });
    assert.equal((await ownerPost(unauth)).status, 401);

    // Cross-origin rejected.
    assert.equal((await ownerPost(ownerReq(basePayload(), { origin: 'https://evil.example' }))).status, 403);

    // Oversized body rejected.
    const oversized = JSON.stringify({ ...basePayload(), request: 'x'.repeat(1024 * 1024 + 100) });
    assert.equal((await ownerPost(ownerReq(oversized))).status, 413);

    // Invalid fields rejected.
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), request: 'short' }))).status, 400);
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), deliverables: [] }))).status, 400);
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), submissionKey: 'bad key!' }))).status, 400);

    // Processing lock blocks manual draft creation.
    mutate(s => {
      s.processing = { key: 'active-lock', operation: 'sendInvoice', startedAt: new Date().toISOString() };
    });
    assert.equal((await ownerPost(ownerReq(basePayload()))).status, 400);
    mutate(s => {
      s.processing = undefined;
    });

    // Stale expectedVersion rejected.
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), expectedVersion: read().version - 1 }))).status, 400);

    // First valid submission succeeds.
    const v1 = read().version;
    const first = await ownerPost(ownerReq({ ...basePayload(), expectedVersion: v1, submissionKey: 'repeat-key-01' }));
    assert.equal(first.status, 200);

    // Accidental duplicate with stale version OR reused submissionKey is rejected.
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), expectedVersion: v1, submissionKey: 'repeat-key-01' }))).status, 400);
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), expectedVersion: read().version, submissionKey: 'repeat-key-01' }))).status, 400);

    // Intentional future similar request with fresh submissionKey and current version succeeds.
    const second = await ownerPost(ownerReq({ ...basePayload(), expectedVersion: read().version, submissionKey: 'repeat-key-02' }));
    assert.equal(second.status, 200);
    assert.equal(read().proposals.length, 2);

    // Dismissing a manual draft works cleanly without analysis and logs honest provenance.
    const dismissId = read().proposals[0].id;
    const dismissRes = await ownerPost(ownerReq({ type: 'dismissProposal', id: dismissId }));
    assert.equal(dismissRes.status, 200);
    assert.ok(read().audit[0].detail.includes('Origin: manual draft (no AI analysis).'));

    // Replaying the dismissed submissionKey still fails; a fresh submissionKey succeeds.
    assert.equal((await ownerPost(ownerReq({ ...basePayload(), expectedVersion: read().version, submissionKey: 'repeat-key-02' }))).status, 400);
    assert.equal(fetchCalls(), 0);
  });
});

test('historic persisted AI/simulation proposals remain compatible alongside manual drafts and demo invoicing', async () => {
  await withIsolatedWorkspace('demo', async ({ ownerReq, clientReq, fetchCalls }) => {
    mutate(s => {
      Object.assign(s, seed());
      s.agreementStatus = 'accepted';
      // Historic persisted proposal with no `origin` field.
      s.proposals = [
        {
          id: 'historic-elastic-draft',
          request: 'Historic persisted request',
          analysis: {
            classification: 'additional',
            summary: 'Historic persisted analysis without origin field.',
            references: ['S3'],
            questions: [],
            deliverables: ['Historic extra'],
            source: 'elastic',
          },
          amountCents: 0,
          deliverables: ['Historic extra'],
          status: 'draft',
        },
      ];
    });

    assert.equal(isManualProposal(read().proposals[0]), false);

    // Create a manual draft alongside the historic proposal.
    const created = await ownerPost(
      ownerReq({
        type: 'createManualProposal',
        expectedVersion: read().version,
        submissionKey: 'manual-demo-invoice-01',
        request: 'Please add a booking calendar for appointments.',
        deliverables: ['Booking calendar'],
      }),
    );
    assert.equal(created.status, 200);
    const manualId = read().proposals[0].id;

    // Review, approve, client-accept, and create demo invoice for the manual proposal.
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'reviewScope',
            id: manualId,
            expectedReviewId: '',
            classification: 'additional',
            rationale: 'Booking calendars are excluded under S3 and quoted separately under S4.',
            references: ['S3', 'S4'],
            clarification: '',
            deliverables: ['Booking calendar'],
          }),
        )
      ).status,
      200,
    );
    const reviewId = read().proposals[0].scopeReview!.id;
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'approveProposal',
            id: manualId,
            reviewId,
            extrasConfirmed: true,
            amountCents: 30000,
            deliverables: ['Booking calendar'],
          }),
        )
      ).status,
      200,
    );
    const token = read().clientToken;
    assert.equal(
      (await clientPost(clientReq(token, { type: 'acceptProposal', id: manualId }), { params: Promise.resolve({ token }) })).status,
      200,
    );
    assert.equal((await ownerPost(ownerReq({ type: 'createInvoice', id: manualId }))).status, 200);
    assert.equal(read().invoices.length, 1);
    assert.equal(read().invoices[0].amountCents, 30000);
    assert.equal(read().invoices[0].proposalId, manualId);

    // Historic proposal still present and owner GET succeeds cleanly.
    const ownerView = await (await ownerGet(ownerReq())).json();
    assert.equal(ownerView.proposals.length, 2);
    assert.equal(ownerView.proposals[1].id, 'historic-elastic-draft');
    assert.equal(ownerView.proposals[1].analysis.source, 'elastic');
    assert.equal(fetchCalls(), 0);
  });
});


test('manual creation remains an explicit choice while AI is enabled and configured', async () => {
  await withIsolatedWorkspace('sandbox', async ({ ownerReq, fetchCalls }) => {
    Object.assign(process.env, { NUDGE_AI_ENABLED: 'true', NUDGE_AI_PROVIDER: 'elastic',
      ELASTIC_KIBANA_URL: 'https://scope.elastic.cloud', ELASTIC_API_KEY: 'fictional-key', ELASTIC_AGENT_ID: 'nudge-scope' });
    mutate(s => { Object.assign(s, seed()); s.agreementStatus = 'accepted'; });
    const view = await (await ownerGet(ownerReq())).json();
    assert.equal(view.aiEnabled, true);
    assert.equal(view.connections.ai, true);
    const result = await ownerPost(ownerReq({ type: 'createManualProposal', expectedVersion: read().version,
      submissionKey: 'manual-by-choice-001', request: 'Please add appointment booking to the website.', deliverables: ['Appointment booking'] }));
    assert.equal(result.status, 200);
    assert.equal(read().proposals[0].origin, 'manual');
    assert.equal(read().proposals[0].analysis, undefined);
    assert.equal(fetchCalls(), 0);
  });
});
