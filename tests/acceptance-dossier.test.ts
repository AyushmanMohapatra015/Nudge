import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import {
  acceptedTermsFingerprint,
  clientAcceptanceReceipt,
  ownerAcceptanceReceipt,
} from '../lib/acceptance-receipt';
import {
  appendAcceptanceChainEntry,
  buildAcceptanceDossier,
  diffAcceptanceReceipts,
  escapeHtml,
  GENESIS_PREVIOUS_HASH,
  renderPrintableAcceptanceHtml,
  verifyAcceptanceChain,
  type AcceptanceChainEntry,
} from '../lib/acceptance-dossier';
import { sessionToken } from '../lib/auth';
import type { Proposal, Workspace } from '../lib/domain';
import { db, mutate, read, seed } from '../lib/store';
import { GET as dossierGet, POST as dossierPost } from '../app/api/receipt/dossier/route';

function makeDossierWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  const base = seed();
  const proposals: Proposal[] = [
    {
      id: 'p-later-accepted',
      origin: 'ai',
      request: 'fictional-private-request-ai',
      amountCents: 25000,
      deliverables: ['Booking calendar <script>alert(1)</script> & sync'],
      status: 'accepted',
      approvedAt: '2026-10-14T08:00:00.000Z',
      acceptedAt: '2026-10-14T10:00:00.000Z',
      analysis: {
        classification: 'additional',
        summary: 'fictional-private-analysis-summary',
        references: ['S3'],
        questions: [],
        deliverables: ['Booking calendar'],
        source: 'claude',
      },
      clientExplanation: {
        message: 'Quoted under "S3" & \'S4\' <img src=x onerror=alert(1)>',
        references: [{ id: 'S3', text: 'Booking systems, e-commerce, and additional pages are excluded.' }],
      },
    },
    {
      id: 'p-earlier-accepted',
      origin: 'manual',
      manualSubmissionKey: 'fictional-manual-key-1',
      request: 'fictional-private-request-manual',
      amountCents: 15000,
      deliverables: ['Extra case study page'],
      status: 'accepted',
      approvedAt: '2026-10-11T08:00:00.000Z',
      acceptedAt: '2026-10-11T09:00:00.000Z',
      scopeReview: {
        id: 'sr-fictional-1',
        classification: 'additional',
        rationale: 'fictional-private-scope-review-rationale',
        references: ['S3'],
        clarification: 'Confirmed separately.',
        deliverables: ['Extra case study page'],
        reviewedAt: '2026-10-11T07:30:00.000Z',
        actor: 'You',
      },
    },
    {
      id: 'p-declined',
      origin: 'manual',
      manualSubmissionKey: 'fictional-manual-key-2',
      request: 'fictional-private-request-declined',
      amountCents: 40000,
      deliverables: ['Declined store module'],
      status: 'declined',
      approvedAt: '2026-10-12T08:00:00.000Z',
    },
    {
      id: 'p-draft-hidden',
      origin: 'manual',
      manualSubmissionKey: 'fictional-manual-key-3',
      request: 'fictional-private-draft-request',
      amountCents: 9900,
      deliverables: ['Hidden owner draft deliverable'],
      status: 'draft',
    },
  ];

  return {
    ...base,
    agreement: {
      ...base.agreement,
      title: 'Website redesign <script>alert("xss")</script>',
      clientName: 'Olivia "O\'Connor" & Co',
      clientEmail: 'fictional-client@client.example',
      amountCents: 120000,
    },
    agreementStatus: 'accepted',
    agreementAcceptedAt: '2026-10-10T10:00:00.000Z',
    integrationError: 'fictional-private-integration-error',
    proposals,
    invoices: [
      {
        id: 'INV2-VISIBLE-1',
        proposalId: 'base',
        status: 'UNPAID',
        amountCents: 120000,
        outstandingCents: 120000,
        createdAt: '2026-10-10T11:00:00.000Z',
        dueDate: '2026-10-17',
        reminders: 0,
      },
      {
        id: 'INV2-DRAFT-HIDDEN',
        proposalId: 'p-earlier-accepted',
        status: 'DRAFT',
        amountCents: 15000,
        outstandingCents: 15000,
        createdAt: '2026-10-11T11:00:00.000Z',
        dueDate: '2026-10-18',
        reminders: 0,
      },
      {
        id: 'SIM-EXAMPLE-HIDDEN',
        proposalId: 'example',
        status: 'UNPAID',
        amountCents: 50000,
        outstandingCents: 50000,
        createdAt: '2026-10-01T11:00:00.000Z',
        dueDate: '2026-10-05',
        reminders: 0,
      },
    ],
    ...overrides,
  };
}

test('buildAcceptanceDossier enforces client vs owner privacy boundaries and chronological running totals', () => {
  const workspace = makeDossierWorkspace();

  const clientDossier = buildAcceptanceDossier(workspace, 'client');
  assert.equal(clientDossier.audience, 'client');
  assert.equal(clientDossier.documentTitle, 'Client Acceptance Record');
  assert.equal(clientDossier.fingerprint.value, acceptedTermsFingerprint(workspace).value);
  assert.equal(clientDossier.totals.originalAgreementCents, 120000);
  assert.equal(clientDossier.totals.acceptedExtrasCents, 40000);
  assert.equal(clientDossier.totals.totalAcceptedCents, 160000);

  // Chronological order: agreement (Oct 10) -> p-earlier-accepted (Oct 11) -> p-declined (Oct 12) -> p-later-accepted (Oct 14).
  // Draft proposal p-draft-hidden MUST be excluded for client.
  assert.deepEqual(
    clientDossier.timeline.map(e => e.id),
    ['agreement', 'p-earlier-accepted', 'p-declined', 'p-later-accepted'],
  );
  assert.deepEqual(
    clientDossier.timeline.map(e => e.runningAcceptedTotalCents),
    [120000, 135000, 135000, 160000],
  );
  assert.equal(clientDossier.paymentStatus.invoices.length, 1);
  assert.equal(clientDossier.paymentStatus.invoices[0].id, 'INV2-VISIBLE-1');

  const clientSerialized = JSON.stringify(clientDossier);
  for (const forbidden of [
    'fictional-private-request-ai',
    'fictional-private-request-manual',
    'fictional-private-request-declined',
    'fictional-private-draft-request',
    'fictional-private-analysis-summary',
    'fictional-private-scope-review-rationale',
    'fictional-private-integration-error',
    'Hidden owner draft deliverable',
    'draftProvenance',
    'scopeReview',
    'INV2-DRAFT-HIDDEN',
    'SIM-EXAMPLE-HIDDEN',
    'p-draft-hidden',
    'declinedAt',
  ]) {
    assert.equal(clientSerialized.includes(forbidden), false, `Client dossier must not expose ${forbidden}`);
  }

  const ownerDossier = buildAcceptanceDossier(workspace, 'owner');
  assert.equal(ownerDossier.audience, 'owner');
  assert.equal(ownerDossier.documentTitle, 'Owner Audit Dossier');
  assert.equal(ownerDossier.timeline.length, 5);
  assert.equal(ownerDossier.timeline.find(e => e.id === 'p-earlier-accepted')?.draftProvenance, 'manual');
  assert.equal(ownerDossier.timeline.find(e => e.id === 'p-later-accepted')?.draftProvenance, 'claude');
  assert.equal(ownerDossier.timeline.find(e => e.id === 'p-draft-hidden')?.includedInFingerprint, false);
  assert.equal(ownerDossier.paymentStatus.invoices.length, 2);
});

test('renderPrintableAcceptanceHtml escapes XSS payloads cleanly and omits external assets or scripts', () => {
  assert.equal(escapeHtml(`<script>"'&`), '&lt;script&gt;&quot;&#39;&amp;');

  const workspace = makeDossierWorkspace();
  const clientHtml = renderPrintableAcceptanceHtml(buildAcceptanceDossier(workspace, 'client'));
  assert.ok(clientHtml.startsWith('<!doctype html>'));
  assert.ok(clientHtml.includes('@media print'));
  assert.ok(clientHtml.includes('Client Acceptance Record'));
  assert.ok(clientHtml.includes(acceptedTermsFingerprint(workspace).value));
  assert.ok(clientHtml.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(clientHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(clientHtml.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.equal(/<script\b/i.test(clientHtml), false, 'Rendered HTML must never contain raw <script> tags');
  assert.equal(/https?:\/\//i.test(clientHtml), false, 'Rendered HTML must not reference external URLs');
  assert.equal(clientHtml.includes('fictional-private-request-ai'), false);
  assert.equal(clientHtml.includes('fictional-private-scope-review-rationale'), false);
  assert.equal(clientHtml.includes('Hidden owner draft deliverable'), false);
  assert.equal(clientHtml.includes('<th>Provenance</th>'), false);

  const ownerHtml = renderPrintableAcceptanceHtml(buildAcceptanceDossier(workspace, 'owner'));
  assert.ok(ownerHtml.includes('Owner Audit Dossier'));
  assert.ok(ownerHtml.includes('<th>Provenance</th>'));
  assert.equal(/<script\b/i.test(ownerHtml), false);
});

test('diffAcceptanceReceipts detects agreement changes, added/removed/modified extras, and netDeltaCents', () => {
  const baseWorkspace = makeDossierWorkspace();
  const baseReceipt = clientAcceptanceReceipt(baseWorkspace);

  const sameDiff = diffAcceptanceReceipts(baseReceipt, ownerAcceptanceReceipt(baseWorkspace));
  assert.equal(sameDiff.hasChanges, false);
  assert.equal(sameDiff.fingerprintMatch, true);
  assert.equal(sameDiff.agreementChanged, false);
  assert.equal(sameDiff.addedExtras.length, 0);
  assert.equal(sameDiff.removedExtras.length, 0);
  assert.equal(sameDiff.modifiedExtras.length, 0);
  assert.equal(sameDiff.netDeltaCents, 0);

  const targetWorkspace = makeDossierWorkspace({
    agreement: {
      ...baseWorkspace.agreement,
      title: 'Website redesign v2',
      amountCents: 130000,
    },
    proposals: [
      // Modified p-earlier-accepted (+5000 cents)
      {
        ...baseWorkspace.proposals[1],
        amountCents: 20000,
        deliverables: ['Extra case study page', 'SEO metadata'],
      },
      // Removed p-later-accepted (-25000 cents)
      // Added p-brand-new (+18000 cents)
      {
        id: 'p-brand-new',
        origin: 'manual',
        manualSubmissionKey: 'fictional-manual-key-new',
        request: 'fictional-new-request',
        amountCents: 18000,
        deliverables: ['Interactive map'],
        status: 'accepted',
        acceptedAt: '2026-10-16T10:00:00.000Z',
      },
    ],
  });
  const targetReceipt = ownerAcceptanceReceipt(targetWorkspace);

  const diff = diffAcceptanceReceipts(baseReceipt, targetReceipt);
  assert.equal(diff.hasChanges, true);
  assert.equal(diff.fingerprintMatch, false);
  assert.equal(diff.agreementChanged, true);
  assert.deepEqual(
    diff.agreementFieldChanges.map(c => c.field),
    ['title', 'amountCents'],
  );
  assert.deepEqual(
    diff.addedExtras.map(e => e.id),
    ['p-brand-new'],
  );
  assert.deepEqual(
    diff.removedExtras.map(e => e.id),
    ['p-later-accepted'],
  );
  assert.equal(diff.modifiedExtras.length, 1);
  assert.equal(diff.modifiedExtras[0].id, 'p-earlier-accepted');
  assert.equal(diff.modifiedExtras[0].deltaCents, 5000);
  // Base total: 120000 + 15000 + 25000 = 160000; Target total: 130000 + 20000 + 18000 = 168000 -> +8000
  assert.equal(diff.netDeltaCents, 8000);
  assert.equal(diff.netDeltaUsd, '+$80.00');
  assert.match(diff.disclaimer, /verified legal signature/i);
});

test('appendAcceptanceChainEntry and verifyAcceptanceChain validate integrity and catch tampering', () => {
  const w1 = makeDossierWorkspace({ proposals: [] });
  const w2 = makeDossierWorkspace({ proposals: [makeDossierWorkspace().proposals[1]] });
  const w3 = makeDossierWorkspace();

  let chain: AcceptanceChainEntry[] = [];
  chain = appendAcceptanceChainEntry(chain, w1, '2026-10-10T10:00:00.000Z');
  chain = appendAcceptanceChainEntry(chain, w2, '2026-10-11T09:00:00.000Z');
  chain = appendAcceptanceChainEntry(chain, w3, '2026-10-14T10:00:00.000Z');

  assert.equal(chain.length, 3);
  assert.equal(chain[0].previousHash, GENESIS_PREVIOUS_HASH);
  assert.equal(chain[1].previousHash, chain[0].chainHash);
  assert.equal(chain[2].previousHash, chain[1].chainHash);

  const ok = verifyAcceptanceChain(chain, w3);
  assert.equal(ok.valid, true);
  assert.equal(ok.entryCount, 3);
  assert.equal(ok.brokenAtSeq, null);
  assert.equal(ok.matchesLiveWorkspace, true);
  assert.equal(ok.latestPayloadHash, acceptedTermsFingerprint(w3).value);

  // Tamper middle totalAcceptedCents -> chainHash mismatch at seq 2.
  const tamperedAmount = chain.map((entry, idx) =>
    idx === 1 ? { ...entry, totalAcceptedCents: entry.totalAcceptedCents + 100 } : entry,
  );
  const resAmount = verifyAcceptanceChain(tamperedAmount);
  assert.equal(resAmount.valid, false);
  assert.equal(resAmount.brokenAtSeq, 2);

  // Break previousHash linkage at seq 3.
  const brokenLink = chain.map((entry, idx) =>
    idx === 2 ? { ...entry, previousHash: 'a'.repeat(64) } : entry,
  );
  const resLink = verifyAcceptanceChain(brokenLink);
  assert.equal(resLink.valid, false);
  assert.equal(resLink.brokenAtSeq, 3);

  // Reject genesis hash on seq > 1.
  const genesisLater = chain.map((entry, idx) =>
    idx === 1 ? { ...entry, previousHash: GENESIS_PREVIOUS_HASH } : entry,
  );
  const resGenesis = verifyAcceptanceChain(genesisLater);
  assert.equal(resGenesis.valid, false);
  assert.equal(resGenesis.brokenAtSeq, 2);

  // Reordering entries fails monotonic seq check.
  const reordered = [chain[0], chain[2], chain[1]];
  const resReordered = verifyAcceptanceChain(reordered);
  assert.equal(resReordered.valid, false);
  assert.equal(resReordered.brokenAtSeq, 3);
});

test('GET and POST /api/receipt/dossier enforce auth, CSRF, bounds, CSP, non-seeding, and 503 diagnostics', async t => {
  const envNames = ['NUDGE_MODE', 'NUDGE_DB_PATH', 'NUDGE_ADMIN_TOKEN', 'NUDGE_AI_ENABLED'];
  const previousEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  const originalConsoleError = console.error;
  const diagnostics: string[] = [];
  let fetchCalls: number = 0;

  console.error = (...args: unknown[]) => {
    diagnostics.push(args.map(arg => String(arg)).join(' '));
  };
  Object.assign(process.env, {
    NUDGE_MODE: 'sandbox',
    NUDGE_DB_PATH: `./data/acceptance-dossier-${randomUUID()}.sqlite`,
    NUDGE_ADMIN_TOKEN: 'fictional-dossier-test-secret-never-a-real-credential',
    NUDGE_AI_ENABLED: 'false',
  });
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Provider network access forbidden in dossier tests');
  };

  const makeReq = (
    path: string,
    options: { method?: 'GET' | 'POST'; body?: string; headers?: Record<string, string> } = {},
  ): NextRequest => {
    const method = options.method ?? (options.body !== undefined ? 'POST' : 'GET');
    return new NextRequest(`http://localhost:3000${path}`, {
      method,
      headers: {
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options.headers ?? {}),
      },
      ...(options.body !== undefined ? { body: options.body } : {}),
    });
  };

  try {
    const ownerHeaders = { cookie: `nudge_session=${sessionToken()}` };

    await t.test('unauthenticated requests return 401 and cross-origin POST returns 403', async () => {
      const resGet = await dossierGet(makeReq('/api/receipt/dossier'));
      assert.equal(resGet.status, 401);
      assert.equal(resGet.headers.get('cache-control'), 'no-store');

      const resPostAuth = await dossierPost(makeReq('/api/receipt/dossier', { body: '{}' }));
      assert.equal(resPostAuth.status, 401);

      const resCsrf = await dossierPost(
        makeReq('/api/receipt/dossier', {
          body: '{}',
          headers: { ...ownerHeaders, origin: 'https://evil.example' },
        }),
      );
      assert.equal(resCsrf.status, 403);
    });

    await t.test('invalid query parameters return 400', async () => {
      const badAudience = await dossierGet(
        makeReq('/api/receipt/dossier?audience=admin', { headers: ownerHeaders }),
      );
      assert.equal(badAudience.status, 400);

      const badFormat = await dossierGet(
        makeReq('/api/receipt/dossier?format=pdf', { headers: ownerHeaders }),
      );
      assert.equal(badFormat.status, 400);
    });

    await t.test('missing workspace returns 404 without auto-seeding DB', async () => {
      db().prepare('DELETE FROM workspaces WHERE mode = ?').run('sandbox');
      assert.equal(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox'), undefined);

      const resGet = await dossierGet(makeReq('/api/receipt/dossier', { headers: ownerHeaders }));
      assert.equal(resGet.status, 404);
      assert.equal(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox'), undefined);

      const sample = makeDossierWorkspace({ mode: 'sandbox' });
      const resDiff = await dossierPost(
        makeReq('/api/receipt/dossier', {
          body: JSON.stringify({ type: 'diff', baseReceipt: ownerAcceptanceReceipt(sample) }),
          headers: ownerHeaders,
        }),
      );
      assert.equal(resDiff.status, 404);
      assert.equal(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox'), undefined);

      const chain = appendAcceptanceChainEntry([], sample, '2026-10-14T10:00:00.000Z');
      const resChain = await dossierPost(
        makeReq('/api/receipt/dossier', {
          body: JSON.stringify({ type: 'verifyChain', entries: chain, compareToLive: true }),
          headers: ownerHeaders,
        }),
      );
      assert.equal(resChain.status, 404);
      assert.equal(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox'), undefined);
    });

    // Populate live workspace for positive GET/POST tests.
    const fixture = makeDossierWorkspace({ mode: 'sandbox' });
    mutate(s => {
      s.agreement = fixture.agreement;
      s.agreementStatus = fixture.agreementStatus;
      s.agreementAcceptedAt = fixture.agreementAcceptedAt;
      s.proposals = fixture.proposals;
      s.invoices = fixture.invoices;
      s.integrationError = fixture.integrationError;
    });
    const liveState = read();
    const savedBefore = JSON.stringify(liveState);

    await t.test('GET serves JSON and CSP-hardened printable HTML with optional download header', async () => {
      const jsonRes = await dossierGet(
        makeReq('/api/receipt/dossier?audience=client&format=json', { headers: ownerHeaders }),
      );
      assert.equal(jsonRes.status, 200);
      assert.equal(jsonRes.headers.get('cache-control'), 'no-store');
      assert.equal(jsonRes.headers.get('x-content-type-options'), 'nosniff');
      const jsonBody = await jsonRes.json();
      assert.equal(jsonBody.audience, 'client');
      assert.equal(jsonBody.totals.totalAcceptedCents, 160000);

      const htmlRes = await dossierGet(
        makeReq('/api/receipt/dossier?audience=owner&format=html&download=1', { headers: ownerHeaders }),
      );
      assert.equal(htmlRes.status, 200);
      assert.equal(htmlRes.headers.get('cache-control'), 'no-store');
      assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(htmlRes.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(
        htmlRes.headers.get('content-security-policy'),
        "default-src 'none'; style-src 'unsafe-inline'",
      );
      assert.equal(
        htmlRes.headers.get('content-disposition'),
        'attachment; filename="nudge-dossier-sandbox.html"',
      );
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('Owner Audit Dossier'));
      assert.equal(/<script\b/i.test(htmlText), false);
    });

    await t.test('POST handles oversized (413), malformed (400), diff (200), and verifyChain (200) without mutating', async () => {
      const oversizedRes = await dossierPost(
        makeReq('/api/receipt/dossier', {
          body: JSON.stringify({ type: 'diff', pad: 'x'.repeat(270000) }),
          headers: ownerHeaders,
        }),
      );
      assert.equal(oversizedRes.status, 413);

      const malformedRes = await dossierPost(
        makeReq('/api/receipt/dossier', { body: '{"type":', headers: ownerHeaders }),
      );
      assert.equal(malformedRes.status, 400);

      const baseReceipt = clientAcceptanceReceipt(liveState);
      const diffRes = await dossierPost(
        makeReq('/api/receipt/dossier', {
          body: JSON.stringify({ type: 'diff', baseReceipt }),
          headers: ownerHeaders,
        }),
      );
      assert.equal(diffRes.status, 200);
      const diffBody = await diffRes.json();
      assert.equal(diffBody.hasChanges, false);
      assert.equal(diffBody.netDeltaCents, 0);

      const chain = appendAcceptanceChainEntry([], liveState, '2026-10-14T10:00:00.000Z');
      const chainRes = await dossierPost(
        makeReq('/api/receipt/dossier', {
          body: JSON.stringify({ type: 'verifyChain', entries: chain, compareToLive: true }),
          headers: ownerHeaders,
        }),
      );
      assert.equal(chainRes.status, 200);
      const chainBody = await chainRes.json();
      assert.equal(chainBody.valid, true);
      assert.equal(chainBody.matchesLiveWorkspace, true);

      assert.equal(JSON.stringify(read()), savedBefore);
    });

    await t.test('corrupt stored JSON returns 503 with safe diagnostics and no secret leakage', async () => {
      const secretMarker = 'fictional-corrupt-dossier-secret';
      db()
        .prepare('UPDATE workspaces SET body = ? WHERE mode = ?')
        .run(`{"corrupt":"${secretMarker}"`, 'sandbox');
      try {
        const resGet = await dossierGet(makeReq('/api/receipt/dossier', { headers: ownerHeaders }));
        assert.equal(resGet.status, 503);
        assert.equal((await resGet.text()).includes(secretMarker), false);

        const resPost = await dossierPost(
          makeReq('/api/receipt/dossier', {
            body: JSON.stringify({ type: 'diff', baseReceipt: ownerAcceptanceReceipt(fixture) }),
            headers: ownerHeaders,
          }),
        );
        assert.equal(resPost.status, 503);
        assert.equal((await resPost.text()).includes(secretMarker), false);
      } finally {
        db().prepare('UPDATE workspaces SET body = ? WHERE mode = ?').run(savedBefore, 'sandbox');
      }

      assert.ok(diagnostics.length >= 2);
      for (const line of diagnostics) {
        assert.equal(line.includes(secretMarker), false);
        const parsed = JSON.parse(line) as Record<string, unknown>;
        assert.deepEqual(Object.keys(parsed).sort(), ['category', 'event', 'route']);
        assert.equal(parsed.event, 'nudge_api_error');
      }
    });

    const finalFetchCalls: number = fetchCalls;
    assert.equal(finalFetchCalls, 0);
  } finally {
    console.error = originalConsoleError;
    globalThis.fetch = originalFetch;
    for (const name of envNames) {
      if (previousEnv[name] === undefined) delete process.env[name];
      else process.env[name] = previousEnv[name];
    }
  }
});
