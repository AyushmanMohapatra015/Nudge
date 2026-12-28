import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import {
  acceptedTermsFingerprint,
  clientAcceptanceReceipt,
  ownerAcceptanceReceipt,
} from '../lib/acceptance-receipt';
import { sessionToken } from '../lib/auth';
import type { Proposal, Workspace } from '../lib/domain';
import {
  formatCsvCell,
  receiptCsvLedger,
  sanitizeCsvText,
  verifySubmittedReceipt,
} from '../lib/receipt-export';
import { db, mutate, read, seed } from '../lib/store';
import { GET as exportGet } from '../app/api/receipt/export/route';
import { POST as verifyPost } from '../app/api/receipt/verify/route';
import { GET as clientReceiptGet } from '../app/api/client/[token]/receipt/route';

function parseRfc4180Csv(csv: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let i = 0;

  while (i < csv.length) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"') {
        if (csv[i + 1] === '"') {
          cell += '"';
          i += 2;
        } else {
          inQuotes = false;
          i += 1;
        }
      } else {
        cell += ch;
        i += 1;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
      i += 1;
    } else if (ch === '\r' && csv[i + 1] === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 2;
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else {
      cell += ch;
      i += 1;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function makeRichWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  const proposals: Proposal[] = [
    {
      id: 'p-manual',
      origin: 'manual',
      manualSubmissionKey: 'manual-key-1',
      request: 'PRIVATE_REQUEST_MANUAL_MARKER',
      amountCents: 30000,
      deliverables: ['=SUM(A1:A10)', 'Line 1\n"Quoted" deliverable'],
      status: 'accepted',
      approvedAt: '2026-10-11T08:00:00.000Z',
      acceptedAt: '2026-10-11T09:00:00.000Z',
      scopeReview: {
        id: 'sr-1',
        classification: 'additional',
        rationale: 'PRIVATE_SCOPE_REVIEW_MARKER',
        references: ['S3'],
        clarification: 'Confirmed separately.',
        deliverables: ['=SUM(A1:A10)'],
        reviewedAt: '2026-10-11T07:30:00.000Z',
        actor: 'You',
      },
      clientExplanation: {
        message: '  =HYPERLINK("https://example.invalid")',
        references: [{ id: 'S3', text: 'Booking systems, e-commerce, and additional pages are excluded.' }],
      },
    },
    {
      id: 'p-sim',
      request: 'PRIVATE_REQUEST_SIM_MARKER',
      amountCents: 12550,
      deliverables: ['+cmd|\' /C calc\'!A0'],
      status: 'declined',
      approvedAt: '2026-10-12T08:00:00.000Z',
      analysis: {
        classification: 'additional',
        summary: 'PRIVATE_ANALYSIS_SIM_MARKER',
        references: ['S3'],
        questions: [],
        deliverables: ['+cmd|\' /C calc\'!A0'],
        source: 'simulation',
      },
    },
    {
      id: 'p-claude',
      origin: 'ai',
      request: 'PRIVATE_REQUEST_CLAUDE_MARKER',
      amountCents: 15000,
      deliverables: ['-1+1'],
      status: 'approved',
      approvedAt: '2026-10-13T08:00:00.000Z',
      analysis: {
        classification: 'additional',
        summary: 'PRIVATE_ANALYSIS_CLAUDE_MARKER',
        references: ['S3'],
        questions: [],
        deliverables: ['-1+1'],
        source: 'claude',
      },
    },
    {
      id: 'p-elastic',
      origin: 'ai',
      request: 'PRIVATE_REQUEST_ELASTIC_MARKER',
      amountCents: 18000,
      deliverables: ['@IMPORT("http://example.invalid")'],
      status: 'accepted',
      approvedAt: '2026-10-14T08:00:00.000Z',
      acceptedAt: '2026-10-14T09:00:00.000Z',
      analysis: {
        classification: 'additional',
        summary: 'PRIVATE_ANALYSIS_ELASTIC_MARKER',
        references: ['S3'],
        questions: [],
        deliverables: ['@IMPORT("http://example.invalid")'],
        source: 'elastic',
      },
    },
    {
      id: 'p-nebius',
      origin: 'ai',
      request: 'PRIVATE_REQUEST_NEBIUS_MARKER',
      amountCents: 21000,
      deliverables: ['\t=2+2'],
      status: 'draft',
      analysis: {
        classification: 'additional',
        summary: 'PRIVATE_ANALYSIS_NEBIUS_MARKER',
        references: ['S3'],
        questions: [],
        deliverables: ['\t=2+2'],
        source: 'nebius',
      },
    },
    {
      id: 'p-sarvam',
      origin: 'ai',
      request: 'PRIVATE_REQUEST_SARVAM_MARKER',
      amountCents: 9900,
      deliverables: ['\r=3+3'],
      status: 'draft',
      analysis: {
        classification: 'additional',
        summary: 'PRIVATE_ANALYSIS_SARVAM_MARKER',
        references: ['S3'],
        questions: [],
        deliverables: ['\r=3+3'],
        source: 'sarvam',
      },
    },
  ];

  const base = seed();
  return {
    ...base,
    agreement: {
      ...base.agreement,
      title: '=Website redesign, "Phase 1"',
      clientName: '  +Olivia Chen',
    },
    agreementStatus: 'accepted',
    agreementAcceptedAt: '2026-10-10T10:00:00.000Z',
    integrationError: 'PRIVATE_INTEGRATION_ERROR_MARKER',
    proposals,
    invoices: [
      {
        id: 'INV-BASE-1',
        proposalId: 'base',
        status: 'UNPAID',
        amountCents: 120000,
        outstandingCents: 120000,
        createdAt: '2026-10-10T11:00:00.000Z',
        dueDate: '2026-10-17',
        reminders: 0,
      },
      {
        id: 'INV-DRAFT-1',
        proposalId: 'p-manual',
        status: 'DRAFT',
        amountCents: 30000,
        outstandingCents: 30000,
        createdAt: '2026-10-11T11:00:00.000Z',
        dueDate: '2026-10-18',
        reminders: 0,
      },
      {
        id: 'INV-EXAMPLE-1',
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

test('CSV ledger neutralizes formula injection, preserves RFC-4180 quoting, exact cents, and all owner provenances', () => {
  assert.equal(sanitizeCsvText('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(sanitizeCsvText('+cmd'), "'+cmd");
  assert.equal(sanitizeCsvText('-1+1'), "'-1+1");
  assert.equal(sanitizeCsvText('@IMPORT'), "'@IMPORT");
  assert.equal(sanitizeCsvText('\t=1+1'), "'\t=1+1");
  assert.equal(sanitizeCsvText('\r=1+1'), "'\r=1+1");
  assert.equal(sanitizeCsvText('   =1+1'), "'   =1+1");
  assert.equal(sanitizeCsvText('Normal text'), 'Normal text');
  assert.equal(formatCsvCell('Line 1\n"Quoted", item'), '"Line 1\n""Quoted"", item"');

  const workspace = makeRichWorkspace();
  const csv = receiptCsvLedger(workspace);
  assert.ok(csv.includes('\r\n'), 'expected RFC-4180 CRLF line endings');
  assert.equal(csv.includes('declinedAt'), false);

  const rows = parseRfc4180Csv(csv);
  const headers = rows[0];
  const index = (name: string): number => headers.indexOf(name);
  assert.ok(index('amount_cents') >= 0);
  assert.ok(index('amount_usd') >= 0);
  assert.ok(index('outstanding_cents') >= 0);
  assert.ok(index('outstanding_usd') >= 0);
  assert.ok(index('owner_provenance') >= 0);

  // 1 header + 1 agreement + 6 change_history + 2 invoices (example invoice excluded) = 10 rows
  assert.equal(rows.length, 10);

  const agreementRow = rows.find(r => r[index('record_type')] === 'agreement');
  assert.ok(agreementRow);
  assert.equal(agreementRow[index('title_or_deliverables')], '\'=Website redesign, "Phase 1"');
  assert.equal(agreementRow[index('client_name')], "'  +Olivia Chen");
  assert.equal(agreementRow[index('amount_cents')], '120000');
  assert.equal(agreementRow[index('amount_usd')], '$1,200.00');
  assert.equal(agreementRow[index('owner_provenance')], 'manual');
  assert.equal(agreementRow[index('included_in_fingerprint')], 'true');
  assert.equal(agreementRow[index('fingerprint_sha256')], acceptedTermsFingerprint(workspace).value);

  const changeRows = rows.filter(r => r[index('record_type')] === 'change_history');
  assert.equal(changeRows.length, 6);
  const provenances = changeRows.map(r => r[index('owner_provenance')]);
  assert.deepEqual(provenances, ['manual', 'simulation', 'claude', 'elastic', 'nebius', 'sarvam']);

  const manualRow = changeRows.find(r => r[index('record_id')] === 'p-manual');
  assert.ok(manualRow);
  assert.equal(manualRow[index('title_or_deliverables')], '\'=SUM(A1:A10); Line 1\n"Quoted" deliverable');
  assert.equal(manualRow[index('notes')], '\'  =HYPERLINK("https://example.invalid")');
  assert.equal(manualRow[index('amount_cents')], '30000');
  assert.equal(manualRow[index('amount_usd')], '$300.00');

  const simRow = changeRows.find(r => r[index('record_id')] === 'p-sim');
  assert.ok(simRow);
  assert.equal(simRow[index('title_or_deliverables')], "'+cmd|' /C calc'!A0");
  assert.equal(simRow[index('amount_cents')], '12550');
  assert.equal(simRow[index('amount_usd')], '$125.50');
  assert.equal(simRow[index('accepted_at')], '');

  const claudeRow = changeRows.find(r => r[index('record_id')] === 'p-claude');
  assert.ok(claudeRow);
  assert.equal(claudeRow[index('title_or_deliverables')], "'-1+1");

  const elasticRow = changeRows.find(r => r[index('record_id')] === 'p-elastic');
  assert.ok(elasticRow);
  assert.equal(elasticRow[index('title_or_deliverables')], '\'@IMPORT("http://example.invalid")');

  const nebiusRow = changeRows.find(r => r[index('record_id')] === 'p-nebius');
  assert.ok(nebiusRow);
  assert.equal(nebiusRow[index('title_or_deliverables')], "'\t=2+2");

  const sarvamRow = changeRows.find(r => r[index('record_id')] === 'p-sarvam');
  assert.ok(sarvamRow);
  assert.equal(sarvamRow[index('title_or_deliverables')], "'\r=3+3");

  const invoiceRows = rows.filter(r => r[index('record_type')] === 'invoice');
  assert.equal(invoiceRows.length, 2);
  assert.equal(invoiceRows.some(r => r[index('record_id')] === 'INV-EXAMPLE-1'), false);
  const baseInv = invoiceRows.find(r => r[index('record_id')] === 'INV-BASE-1');
  assert.ok(baseInv);
  assert.equal(baseInv[index('amount_cents')], '120000');
  assert.equal(baseInv[index('outstanding_cents')], '120000');
  assert.equal(baseInv[index('outstanding_usd')], '$1,200.00');
  assert.equal(baseInv[index('included_in_fingerprint')], 'false');
});

test('verifySubmittedReceipt matches live receipt, ignores mutable payment/token changes, and flags tampered terms', () => {
  const workspace = makeRichWorkspace();
  const ownerReceipt = ownerAcceptanceReceipt(workspace);
  const clientReceipt = clientAcceptanceReceipt(workspace);

  const ownerReport = verifySubmittedReceipt(workspace, ownerReceipt);
  assert.equal(ownerReport.matches, true);
  assert.equal(ownerReport.storedFingerprint, ownerReceipt.fingerprint.value);
  assert.equal(ownerReport.submittedFingerprint, ownerReceipt.fingerprint.value);
  assert.equal(ownerReport.agreementMatch, true);
  assert.equal(ownerReport.acceptedExtrasCountMatch, true);
  assert.equal(ownerReport.totalAcceptedCentsMatch, true);
  assert.deepEqual(ownerReport.mismatchedAreas, []);
  assert.match(ownerReport.disclaimer, /canonical copies of accepted scope terms/i);
  assert.match(ownerReport.disclaimer, /does not authenticate historical state on its own/i);
  assert.match(ownerReport.disclaimer, /verified legal signature/i);
  assert.match(ownerReport.mutablePaymentNote, /excluded from the content fingerprint/i);

  const clientReport = verifySubmittedReceipt(workspace, clientReceipt);
  assert.equal(clientReport.matches, true);
  assert.deepEqual(clientReport.mismatchedAreas, []);

  // Mutating payment/invoice status or clientToken MUST NOT break matching.
  const mutatedPaymentAndToken: Workspace = {
    ...workspace,
    version: workspace.version + 5,
    clientToken: 'rotated-' + 'b'.repeat(40),
    invoices: workspace.invoices.map(inv => ({
      ...inv,
      status: 'PAID',
      outstandingCents: 0,
    })),
  };
  const afterPaymentChange = verifySubmittedReceipt(mutatedPaymentAndToken, clientReceipt);
  assert.equal(afterPaymentChange.matches, true);
  assert.deepEqual(afterPaymentChange.mismatchedAreas, []);

  // Tampering accepted agreement while leaving fingerprint untouched MUST fail.
  const tamperedAgreement = {
    ...clientReceipt,
    agreedScope: clientReceipt.agreedScope
      ? { ...clientReceipt.agreedScope, title: 'Tampered Title' }
      : null,
  };
  const agreementReport = verifySubmittedReceipt(workspace, tamperedAgreement);
  assert.equal(agreementReport.matches, false);
  assert.equal(agreementReport.agreementMatch, false);
  assert.ok(agreementReport.mismatchedAreas.includes('agreement'));

  // Tampering accepted extras count and totals MUST fail.
  const tamperedExtras = {
    ...clientReceipt,
    acceptedExtras: clientReceipt.acceptedExtras.slice(0, 1),
    totals: {
      ...clientReceipt.totals,
      totalAcceptedCents: clientReceipt.totals.totalAcceptedCents - 18000,
    },
  };
  const extrasReport = verifySubmittedReceipt(workspace, tamperedExtras);
  assert.equal(extrasReport.matches, false);
  assert.equal(extrasReport.acceptedExtrasCountMatch, false);
  assert.equal(extrasReport.totalAcceptedCentsMatch, false);
  assert.ok(extrasReport.mismatchedAreas.includes('acceptedExtrasCount'));
  assert.ok(extrasReport.mismatchedAreas.includes('acceptedExtras'));
  assert.ok(extrasReport.mismatchedAreas.includes('totalAcceptedCents'));

  // Tampering fingerprint hex MUST fail.
  const flippedChar = clientReceipt.fingerprint.value.startsWith('0') ? '1' : '0';
  const tamperedFingerprint = {
    ...clientReceipt,
    fingerprint: {
      ...clientReceipt.fingerprint,
      value: flippedChar + clientReceipt.fingerprint.value.slice(1),
    },
  };
  const fpReport = verifySubmittedReceipt(workspace, tamperedFingerprint);
  assert.equal(fpReport.matches, false);
  assert.ok(fpReport.mismatchedAreas.includes('fingerprint'));
});

test('receipt export, verify, and client receipt download API routes enforce auth, privacy, bounds, and non-seeding', async t => {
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
    NUDGE_DB_PATH: `./data/receipt-export-verify-${randomUUID()}.sqlite`,
    NUDGE_ADMIN_TOKEN: 'fictional-receipt-test-secret-never-a-real-credential',
    NUDGE_AI_ENABLED: 'false',
  });
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Provider network access forbidden in receipt tests');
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
    const ownerCookie = `nudge_session=${sessionToken()}`;
    const ownerHeaders = { cookie: ownerCookie };

    await t.test('unauthenticated owner export and verify requests return 401 with no-store', async () => {
      const exportRes = await exportGet(makeReq('/api/receipt/export?format=json'));
      assert.equal(exportRes.status, 401);
      assert.equal(exportRes.headers.get('cache-control'), 'no-store');
      assert.equal(exportRes.headers.get('x-content-type-options'), 'nosniff');

      const verifyRes = await verifyPost(makeReq('/api/receipt/verify', { body: '{}' }));
      assert.equal(verifyRes.status, 401);
      assert.equal(verifyRes.headers.get('cache-control'), 'no-store');
    });

    await t.test('cross-origin POST to /api/receipt/verify returns 403', async () => {
      const res = await verifyPost(
        makeReq('/api/receipt/verify', {
          body: '{}',
          headers: { ...ownerHeaders, origin: 'https://evil.example' },
        }),
      );
      assert.equal(res.status, 403);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });

    await t.test('missing workspace returns 404 on export and verify without auto-seeding DB', async () => {
      db().prepare('DELETE FROM workspaces WHERE mode = ?').run('sandbox');
      const beforeRow = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox');
      assert.equal(beforeRow, undefined);

      const exportRes = await exportGet(makeReq('/api/receipt/export?format=json', { headers: ownerHeaders }));
      assert.equal(exportRes.status, 404);
      assert.equal(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox'), undefined);

      const validSampleReceipt = ownerAcceptanceReceipt(makeRichWorkspace());
      const verifyRes = await verifyPost(
        makeReq('/api/receipt/verify', {
          body: JSON.stringify(validSampleReceipt),
          headers: ownerHeaders,
        }),
      );
      assert.equal(verifyRes.status, 404);
      assert.equal(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox'), undefined);
    });

    await t.test('invalid export format returns 400', async () => {
      const res = await exportGet(makeReq('/api/receipt/export?format=xml', { headers: ownerHeaders }));
      assert.equal(res.status, 400);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });

    // Seed and populate rich workspace for export, verify, and client download tests.
    const fixture = makeRichWorkspace({ mode: 'sandbox' });
    mutate(s => {
      s.agreement = fixture.agreement;
      s.agreementStatus = fixture.agreementStatus;
      s.agreementAcceptedAt = fixture.agreementAcceptedAt;
      s.proposals = fixture.proposals;
      s.invoices = fixture.invoices;
      s.integrationError = fixture.integrationError;
    });
    const liveState = read();
    const savedBeforeApi = JSON.stringify(liveState);

    await t.test('owner JSON and CSV export return attachments with expected headers and content', async () => {
      const jsonRes = await exportGet(makeReq('/api/receipt/export?format=json', { headers: ownerHeaders }));
      assert.equal(jsonRes.status, 200);
      assert.equal(jsonRes.headers.get('cache-control'), 'no-store');
      assert.equal(jsonRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(jsonRes.headers.get('content-disposition'), 'attachment; filename="nudge-receipt-sandbox.json"');
      const exportedJson = JSON.parse(await jsonRes.text());
      assert.equal(exportedJson.fingerprint.value, acceptedTermsFingerprint(liveState).value);
      assert.equal(exportedJson.changeHistory.length, 6);

      const csvRes = await exportGet(makeReq('/api/receipt/export?format=csv', { headers: ownerHeaders }));
      assert.equal(csvRes.status, 200);
      assert.equal(csvRes.headers.get('cache-control'), 'no-store');
      assert.equal(csvRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(csvRes.headers.get('content-type'), 'text/csv; charset=utf-8');
      assert.equal(csvRes.headers.get('content-disposition'), 'attachment; filename="nudge-ledger-sandbox.csv"');
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('record_type,record_id'));
      assert.ok(csvText.includes("'=SUM(A1:A10)"));
    });

    await t.test('verify endpoint validates bounds (413), malformed/schema-invalid JSON (400), and verifies without mutating', async () => {
      const oversized = JSON.stringify({ pad: 'x'.repeat(270000) });
      const res413 = await verifyPost(
        makeReq('/api/receipt/verify', { body: oversized, headers: ownerHeaders }),
      );
      assert.equal(res413.status, 413);
      assert.equal(res413.headers.get('cache-control'), 'no-store');

      const resMalformed = await verifyPost(
        makeReq('/api/receipt/verify', { body: '{"broken":', headers: ownerHeaders }),
      );
      assert.equal(resMalformed.status, 400);

      const resInvalidSchema = await verifyPost(
        makeReq('/api/receipt/verify', { body: JSON.stringify({ schemaVersion: 1 }), headers: ownerHeaders }),
      );
      assert.equal(resInvalidSchema.status, 400);

      const liveReceipt = ownerAcceptanceReceipt(liveState);
      const resOk = await verifyPost(
        makeReq('/api/receipt/verify', { body: JSON.stringify(liveReceipt), headers: ownerHeaders }),
      );
      assert.equal(resOk.status, 200);
      assert.equal(resOk.headers.get('cache-control'), 'no-store');
      const body = await resOk.json();
      assert.equal(body.matches, true);
      assert.deepEqual(body.mismatchedAreas, []);

      // Non-mutating check: workspace row is completely unchanged.
      assert.equal(JSON.stringify(read()), savedBeforeApi);
    });

    await t.test('client receipt download enforces token validity, expiry, and strict privacy boundaries', async () => {
      const invalidRes = await clientReceiptGet(
        makeReq('/api/client/invalid-token/receipt'),
        { params: Promise.resolve({ token: 'invalid-token' }) },
      );
      assert.equal(invalidRes.status, 404);
      assert.equal(invalidRes.headers.get('cache-control'), 'no-store');
      assert.equal(invalidRes.headers.get('x-content-type-options'), 'nosniff');

      const validRes = await clientReceiptGet(
        makeReq(`/api/client/${liveState.clientToken}/receipt`),
        { params: Promise.resolve({ token: liveState.clientToken }) },
      );
      assert.equal(validRes.status, 200);
      assert.equal(validRes.headers.get('cache-control'), 'no-store');
      assert.equal(validRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(
        validRes.headers.get('content-disposition'),
        'attachment; filename="nudge-acceptance-receipt.json"',
      );
      const rawText = await validRes.text();
      for (const forbidden of [
        'PRIVATE_REQUEST_MANUAL_MARKER',
        'PRIVATE_REQUEST_SIM_MARKER',
        'PRIVATE_REQUEST_CLAUDE_MARKER',
        'PRIVATE_REQUEST_ELASTIC_MARKER',
        'PRIVATE_REQUEST_NEBIUS_MARKER',
        'PRIVATE_REQUEST_SARVAM_MARKER',
        'PRIVATE_SCOPE_REVIEW_MARKER',
        'PRIVATE_ANALYSIS_SIM_MARKER',
        'PRIVATE_ANALYSIS_CLAUDE_MARKER',
        'PRIVATE_ANALYSIS_ELASTIC_MARKER',
        'PRIVATE_ANALYSIS_NEBIUS_MARKER',
        'PRIVATE_ANALYSIS_SARVAM_MARKER',
        'PRIVATE_INTEGRATION_ERROR_MARKER',
        'draftProvenance',
        'scopeReview',
        'declinedAt',
        'INV-DRAFT-1',
        'INV-EXAMPLE-1',
        'p-nebius',
        'p-sarvam',
      ]) {
        assert.equal(rawText.includes(forbidden), false, `Client receipt must not expose ${forbidden}`);
      }
      const parsedClient = JSON.parse(rawText);
      assert.equal(parsedClient.fingerprint.value, acceptedTermsFingerprint(liveState).value);
      assert.equal(parsedClient.changeHistory.length, 4);
      assert.equal(parsedClient.paymentStatus.invoices.length, 1);
      assert.equal(parsedClient.paymentStatus.invoices[0].id, 'INV-BASE-1');

      // Expired client token MUST return 404.
      mutate(s => {
        s.clientLinkExpiresAt = '2020-01-01T00:00:00.000Z';
      });
      const expiredRes = await clientReceiptGet(
        makeReq(`/api/client/${liveState.clientToken}/receipt`),
        { params: Promise.resolve({ token: liveState.clientToken }) },
      );
      assert.equal(expiredRes.status, 404);
      db().prepare('UPDATE workspaces SET body = ? WHERE mode = ?').run(savedBeforeApi, 'sandbox');
    });

    await t.test('corrupt stored JSON returns 503 with safe diagnostics and no secret leakage', async () => {
      const secretMarker = 'fictional-corrupt-secret-marker';
      db().prepare('UPDATE workspaces SET body = ? WHERE mode = ?').run(`{"broken":"${secretMarker}"`, 'sandbox');
      try {
        const exportRes = await exportGet(makeReq('/api/receipt/export?format=json', { headers: ownerHeaders }));
        assert.equal(exportRes.status, 503);
        const exportText = await exportRes.text();
        assert.equal(exportText.includes(secretMarker), false);

        const verifyRes = await verifyPost(
          makeReq('/api/receipt/verify', {
            body: JSON.stringify(ownerAcceptanceReceipt(liveState)),
            headers: ownerHeaders,
          }),
        );
        assert.equal(verifyRes.status, 503);
        const verifyText = await verifyRes.text();
        assert.equal(verifyText.includes(secretMarker), false);

        const clientRes = await clientReceiptGet(
          makeReq(`/api/client/${liveState.clientToken}/receipt`),
          { params: Promise.resolve({ token: liveState.clientToken }) },
        );
        assert.equal(clientRes.status, 503);
        const clientText = await clientRes.text();
        assert.equal(clientText.includes(secretMarker), false);
      } finally {
        db().prepare('UPDATE workspaces SET body = ? WHERE mode = ?').run(savedBeforeApi, 'sandbox');
      }

      assert.ok(diagnostics.length >= 3);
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
