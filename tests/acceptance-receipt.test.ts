import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import {
  acceptedTermsFingerprint,
  canonicalJson,
  clientAcceptanceReceipt,
  ownerAcceptanceReceipt,
  ownerDraftProvenance,
} from '../lib/acceptance-receipt';
import type { Proposal, Workspace } from '../lib/domain';
import { GET as ownerGet, POST as ownerPost } from '../app/api/workspace/route';
import { GET as clientGet, POST as clientPost } from '../app/api/client/[token]/route';
import { sessionToken } from '../lib/auth';
import { mutate, read, seed } from '../lib/store';

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    ...seed(),
    agreementStatus: 'accepted',
    agreementAcceptedAt: '2026-10-10T10:00:00.000Z',
    ...overrides,
  };
}

test('canonicalJson and acceptedTermsFingerprint are deterministic across key and proposal ordering', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 }, ignored: undefined }), '{"a":{"c":3,"d":2},"b":1}');

  const extraA: Proposal = {
    id: 'extra-a',
    origin: 'manual',
    manualSubmissionKey: 'key-a',
    request: 'Private request A',
    amountCents: 30000,
    deliverables: ['Booking page'],
    status: 'accepted',
    approvedAt: '2026-10-11T09:00:00.000Z',
    acceptedAt: '2026-10-11T10:00:00.000Z',
    clientExplanation: {
      message: 'Excluded under S3 and quoted under S4.',
      references: [
        { id: 'S4', text: 'Additional work requires a separately priced proposal.' },
        { id: 'S3', text: 'Booking systems are excluded.' },
      ],
    },
  };
  const extraB: Proposal = {
    id: 'extra-b',
    origin: 'ai',
    request: 'Private request B',
    amountCents: 15000,
    deliverables: ['Extra case study page'],
    status: 'accepted',
    approvedAt: '2026-10-12T09:00:00.000Z',
    acceptedAt: '2026-10-12T10:00:00.000Z',
    analysis: {
      classification: 'additional',
      summary: 'Private AI summary',
      references: ['S3'],
      questions: [],
      deliverables: ['Extra case study page'],
      source: 'elastic',
    },
  };
  const extraAReordered: Proposal = {
    ...extraA,
    clientExplanation: {
      message: extraA.clientExplanation!.message,
      references: [...extraA.clientExplanation!.references].reverse(),
    },
  };

  const w1 = makeWorkspace({ proposals: [extraA, extraB] });
  const w2 = makeWorkspace({ proposals: [extraB, extraAReordered] });

  const fp1 = acceptedTermsFingerprint(w1);
  const fp2 = acceptedTermsFingerprint(w2);
  assert.match(fp1.value, /^[a-f0-9]{64}$/);
  assert.equal(fp1.algorithm, 'sha256');
  assert.equal(fp1.scope, 'accepted-terms-and-extras-only');
  assert.equal(fp1.value, fp2.value);
  assert.equal(clientAcceptanceReceipt(w1).fingerprint.value, ownerAcceptanceReceipt(w1).fingerprint.value);
  assert.match(fp1.disclaimer, /does not authenticate historical state on its own/i);
  assert.match(fp1.disclaimer, /verified legal signature/i);
  assert.match(clientAcceptanceReceipt(w1).acceptanceNotice, /not verified identity/i);
});

test('content fingerprint stays invariant across mutable payment, invoice, token, and unaccepted proposal changes', () => {
  const acceptedExtra: Proposal = {
    id: 'extra-accepted',
    origin: 'manual',
    manualSubmissionKey: 'manual-fp-1',
    request: 'Add booking flow',
    amountCents: 30000,
    deliverables: ['Booking flow'],
    status: 'accepted',
    approvedAt: '2026-10-11T09:00:00.000Z',
    acceptedAt: '2026-10-11T10:00:00.000Z',
  };
  const base = makeWorkspace({ proposals: [acceptedExtra] });
  const baselineHash = acceptedTermsFingerprint(base).value;

  const mutated = makeWorkspace({
    version: 99,
    clientToken: 'rotated-token-' + 'a'.repeat(34),
    policies: { protectedClient: true, reminderLimit: 5, cooldownDays: 14 },
    integrationError: 'private-error',
    proposals: [
      acceptedExtra,
      {
        id: 'extra-draft',
        origin: 'manual',
        manualSubmissionKey: 'manual-fp-2',
        request: 'Draft private request',
        amountCents: 0,
        deliverables: ['Draft work'],
        status: 'draft',
      },
      {
        id: 'extra-declined',
        origin: 'manual',
        manualSubmissionKey: 'manual-fp-3',
        request: 'Declined request',
        amountCents: 20000,
        deliverables: ['Declined work'],
        status: 'declined',
        approvedAt: '2026-10-12T09:00:00.000Z',
      },
    ],
    invoices: [
      {
        id: 'INV2-DRAFT-1',
        proposalId: 'base',
        status: 'DRAFT',
        amountCents: 120000,
        outstandingCents: 120000,
        createdAt: '2026-10-12T00:00:00.000Z',
        dueDate: '2026-10-19',
        reminders: 0,
      },
      {
        id: 'INV2-PAID-1',
        proposalId: 'extra-accepted',
        status: 'PAID',
        amountCents: 30000,
        outstandingCents: 0,
        createdAt: '2026-10-12T00:00:00.000Z',
        dueDate: '2026-10-19',
        reminders: 1,
      },
      {
        id: 'SIM-OVERDUE',
        proposalId: 'example',
        status: 'UNPAID',
        amountCents: 80000,
        outstandingCents: 80000,
        createdAt: '2026-10-01T00:00:00.000Z',
        dueDate: '2026-10-05',
        reminders: 0,
      },
    ],
  });

  assert.equal(acceptedTermsFingerprint(mutated).value, baselineHash);

  // Accepting a new extra MUST change the fingerprint.
  const withSecondAccepted = makeWorkspace({
    proposals: [
      acceptedExtra,
      {
        id: 'extra-second',
        origin: 'manual',
        manualSubmissionKey: 'manual-fp-4',
        request: 'Add contact map',
        amountCents: 10000,
        deliverables: ['Interactive contact map'],
        status: 'accepted',
        acceptedAt: '2026-10-13T10:00:00.000Z',
      },
    ],
  });
  assert.notEqual(acceptedTermsFingerprint(withSecondAccepted).value, baselineHash);
  assert.equal(clientAcceptanceReceipt(withSecondAccepted).totals.totalAcceptedCents, 160000);
});

test('declined proposals never invent declinedAt and provenance is preserved for owner while hidden from client', () => {
  const proposals: Proposal[] = [
    {
      id: 'p-manual',
      origin: 'manual',
      manualSubmissionKey: 'manual-prov-1',
      request: 'Private manual request',
      amountCents: 10000,
      deliverables: ['Manual deliverable'],
      status: 'accepted',
      approvedAt: '2026-10-11T08:00:00.000Z',
      acceptedAt: '2026-10-11T09:00:00.000Z',
    },
    {
      id: 'p-sim',
      request: 'Private sim request',
      amountCents: 12000,
      deliverables: ['Sim deliverable'],
      status: 'declined',
      approvedAt: '2026-10-12T08:00:00.000Z',
      analysis: {
        classification: 'additional',
        summary: 'Simulation summary',
        references: ['S3'],
        questions: [],
        deliverables: ['Sim deliverable'],
        source: 'simulation',
      },
    },
    {
      id: 'p-nebius',
      origin: 'ai',
      request: 'Private nebius request',
      amountCents: 14000,
      deliverables: ['Nebius deliverable'],
      status: 'approved',
      approvedAt: '2026-10-13T08:00:00.000Z',
      analysis: {
        classification: 'additional',
        summary: 'Nebius summary',
        references: ['S3'],
        questions: [],
        deliverables: ['Nebius deliverable'],
        source: 'nebius',
      },
    },
    {
      id: 'p-draft',
      origin: 'manual',
      manualSubmissionKey: 'manual-prov-draft',
      request: 'Private draft request',
      amountCents: 0,
      deliverables: ['Hidden draft'],
      status: 'draft',
    },
  ];
  const workspace = makeWorkspace({ proposals });
  assert.equal(ownerDraftProvenance(proposals[0]), 'manual');
  assert.equal(ownerDraftProvenance(proposals[1]), 'simulation');
  assert.equal(ownerDraftProvenance(proposals[2]), 'nebius');

  const owner = ownerAcceptanceReceipt(workspace);
  assert.equal(owner.changeHistory.length, 4);
  assert.deepEqual(
    owner.changeHistory.map(item => [item.id, item.draftProvenance]),
    [
      ['p-manual', 'manual'],
      ['p-sim', 'simulation'],
      ['p-nebius', 'nebius'],
      ['p-draft', 'manual'],
    ],
  );
  const ownerDeclined = owner.changeHistory.find(item => item.id === 'p-sim')!;
  assert.equal(ownerDeclined.acceptedAt, null);
  assert.equal('declinedAt' in ownerDeclined, false);

  const client = clientAcceptanceReceipt(workspace);
  assert.equal(client.changeHistory.length, 3, 'client changeHistory must exclude drafts');
  assert.equal(client.acceptedExtras.length, 1);
  assert.equal(client.fingerprint.value, owner.fingerprint.value);
  const clientDeclined = client.changeHistory.find(item => item.id === 'p-sim')!;
  assert.equal(clientDeclined.status, 'declined');
  assert.equal(clientDeclined.acceptedAt, null);
  assert.equal('declinedAt' in clientDeclined, false);
  const clientJson = JSON.stringify(client);
  for (const forbidden of [
    'Private manual request',
    'Private sim request',
    'Private draft request',
    'Hidden draft',
    'Simulation summary',
    'Nebius summary',
    'manual-prov-1',
    'draftProvenance',
    'declinedAt',
  ]) {
    assert.equal(clientJson.includes(forbidden), false, `client receipt must not expose ${forbidden}`);
  }
});

test('legacy workspaces without optional timestamps or origin fields derive canonical receipts cleanly', () => {
  const legacy: Workspace = {
    ...seed(),
    agreementStatus: 'accepted',
    agreementAcceptedAt: undefined,
    clientLinkExpiresAt: undefined,
    proposals: [
      {
        id: 'legacy-ai-extra',
        request: 'Legacy request',
        amountCents: 25000,
        deliverables: ['Legacy extra'],
        status: 'accepted',
        analysis: {
          classification: 'additional',
          summary: 'Legacy Claude summary',
          references: ['S3'],
          questions: [],
          deliverables: ['Legacy extra'],
          source: 'claude',
        },
      },
    ],
  };

  const client = clientAcceptanceReceipt(legacy);
  const owner = ownerAcceptanceReceipt(legacy);
  assert.equal(client.status, 'accepted');
  assert.equal(client.agreedScope?.acceptedAt, null);
  assert.equal(client.acceptedExtras[0].acceptedAt, null);
  assert.equal(client.acceptedExtras[0].clientExplanation, null);
  assert.equal(client.changeHistory[0].approvedAt, null);
  assert.equal(client.totals.totalAcceptedCents, 145000);
  assert.equal(owner.acceptedExtras[0].draftProvenance, 'claude');
  assert.equal(client.fingerprint.value, owner.fingerprint.value);
  assert.match(client.fingerprint.value, /^[a-f0-9]{64}$/);
});

test('API routes expose matching canonical receipt with NUDGE_AI_ENABLED=false and preserve privacy boundaries', async () => {
  const names = ['NUDGE_MODE', 'NUDGE_DB_PATH', 'NUDGE_ADMIN_TOKEN', 'NUDGE_AI_ENABLED'];
  const previous = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  let networkCalls = 0;
  Object.assign(process.env, {
    NUDGE_MODE: 'sandbox',
    NUDGE_DB_PATH: `./data/acceptance-receipt-api-${randomUUID()}.sqlite`,
    NUDGE_ADMIN_TOKEN: 'fictional-receipt-api-secret-for-tests-only',
    NUDGE_AI_ENABLED: 'false',
  });
  globalThis.fetch = async () => {
    networkCalls++;
    throw new Error('Network forbidden in acceptance receipt API test');
  };

  const ownerReq = (body?: unknown) =>
    new NextRequest('http://localhost:3000/api/workspace', {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        'content-type': 'application/json',
        cookie: `nudge_session=${sessionToken()}`,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const clientReq = (token: string, body?: unknown) =>
    new NextRequest(`http://localhost:3000/api/client/${token}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { host: 'localhost:3000', origin: 'http://localhost:3000', 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  try {
    mutate(s => {
      Object.assign(s, seed());
      s.briefDraft = { id: 'brief-1', notes: 'Private owner brief notes' } as unknown as Workspace['briefDraft'];
      s.reminderDraft = { id: 'rem-1', invoiceId: 'INV2-1', note: 'Private reminder note', createdAt: '2026-10-01T00:00:00.000Z' };
      s.integrationError = 'Private owner integration detail';
    });
    const token = read().clientToken;
    const ctx = { params: Promise.resolve({ token }) };

    // Draft agreement: client receipt must not leak draft agreement terms or briefDraft.
    const draftClient = await (await clientGet(clientReq(token), ctx)).json();
    assert.equal(draftClient.acceptanceReceipt.status, 'pending-agreement');
    assert.equal(draftClient.acceptanceReceipt.agreedScope, null);
    assert.equal(draftClient.acceptanceReceipt.totals.totalAcceptedCents, 0);
    assert.equal(JSON.stringify(draftClient).includes('Private owner brief notes'), false);

    // Approve & accept agreement without AI.
    assert.equal((await ownerPost(ownerReq({ type: 'approveAgreement' }))).status, 200);
    const afterAgreementAccept = await (await clientPost(clientReq(token, { type: 'acceptAgreement' }), ctx)).json();
    assert.equal(afterAgreementAccept.acceptanceReceipt.status, 'accepted');
    assert.equal(afterAgreementAccept.acceptanceReceipt.totals.originalAgreementCents, 120000);
    const agreementOnlyFingerprint = afterAgreementAccept.acceptanceReceipt.fingerprint.value;

    // Create manual proposal -> review -> approve -> accept.
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'createManualProposal',
            expectedVersion: read().version,
            submissionKey: 'receipt-manual-001',
            request: 'Private raw client email asking for booking calendar.',
            deliverables: ['Booking calendar page'],
          }),
        )
      ).status,
      200,
    );
    const proposalId = read().proposals[0].id;
    assert.equal(
      (
        await ownerPost(
          ownerReq({
            type: 'reviewScope',
            id: proposalId,
            expectedReviewId: '',
            classification: 'additional',
            rationale: 'Private owner rationale referencing S3 booking exclusion.',
            references: ['S3'],
            clarification: '',
            deliverables: ['Booking calendar page'],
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
            id: proposalId,
            reviewId,
            extrasConfirmed: true,
            amountCents: 30000,
            deliverables: ['Booking calendar page'],
            clientMessage: 'Booking is excluded under S3 and quoted separately.',
          }),
        )
      ).status,
      200,
    );
    // Before client accepts the extra, fingerprint still matches agreement-only hash.
    const beforeExtraAccept = await (await clientGet(clientReq(token), ctx)).json();
    assert.equal(beforeExtraAccept.acceptanceReceipt.fingerprint.value, agreementOnlyFingerprint);
    assert.equal(beforeExtraAccept.acceptanceReceipt.changeHistory.length, 1);
    assert.equal(beforeExtraAccept.acceptanceReceipt.changeHistory[0].status, 'approved');

    // Client accepts the manual extra.
    const afterExtraAccept = await (await clientPost(clientReq(token, { type: 'acceptProposal', id: proposalId }), ctx)).json();
    const ownerPayload = await (await ownerGet(ownerReq())).json();
    assert.notEqual(afterExtraAccept.acceptanceReceipt.fingerprint.value, agreementOnlyFingerprint);
    assert.equal(afterExtraAccept.acceptanceReceipt.fingerprint.value, ownerPayload.acceptanceReceipt.fingerprint.value);
    assert.equal(afterExtraAccept.acceptanceReceipt.totals.acceptedExtrasCents, 30000);
    assert.equal(afterExtraAccept.acceptanceReceipt.totals.totalAcceptedCents, 150000);
    assert.equal(ownerPayload.acceptanceReceipt.acceptedExtras[0].draftProvenance, 'manual');

    // Mutable invoice status updates stay outside fingerprint and DRAFT/example invoices stay hidden from client.
    mutate(s => {
      s.invoices.push(
        {
          id: 'INV2-DRAFT-HIDDEN',
          proposalId: 'base',
          status: 'DRAFT',
          amountCents: 120000,
          outstandingCents: 120000,
          createdAt: '2026-10-15T00:00:00.000Z',
          dueDate: '2026-10-22',
          reminders: 0,
        },
        {
          id: 'INV2-EXTRA-PAID',
          proposalId,
          status: 'PAID',
          amountCents: 30000,
          outstandingCents: 0,
          createdAt: '2026-10-15T00:00:00.000Z',
          dueDate: '2026-10-22',
          reminders: 0,
        },
        {
          id: 'SIM-OVERDUE',
          proposalId: 'example',
          status: 'UNPAID',
          amountCents: 80000,
          outstandingCents: 80000,
          createdAt: '2026-10-01T00:00:00.000Z',
          dueDate: '2026-10-05',
          reminders: 0,
        },
      );
    });
    const finalClient = await (await clientGet(clientReq(token), ctx)).json();
    assert.equal(finalClient.acceptanceReceipt.fingerprint.value, afterExtraAccept.acceptanceReceipt.fingerprint.value);
    assert.equal(finalClient.acceptanceReceipt.paymentStatus.invoices.length, 1);
    assert.equal(finalClient.acceptanceReceipt.paymentStatus.invoices[0].id, 'INV2-EXTRA-PAID');
    assert.equal(finalClient.acceptanceReceipt.paymentStatus.summary.paidCount, 1);
    const serialized = JSON.stringify(finalClient);
    for (const secret of [
      'Private owner brief notes',
      'Private raw client email',
      'Private owner rationale',
      'receipt-manual-001',
      'INV2-DRAFT-HIDDEN',
      'SIM-OVERDUE',
      'Private reminder note',
      'Private owner integration detail',
    ]) {
      assert.equal(serialized.includes(secret), false, `client API leaked ${secret}`);
    }
    assert.equal(networkCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
