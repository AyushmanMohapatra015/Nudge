import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { apiErrorResponse } from '../lib/api-errors';
import { agreementFingerprint } from '../lib/brief';
import { DEFAULT_PROCESSING_LEASE_MS, processingOwner, processingRecovery } from '../lib/processing';
import { isSecureRequest, sessionToken } from '../lib/auth';
import { db, mutate, read } from '../lib/store';
import type { Agreement } from '../lib/domain';
import { POST as sessionPost, DELETE as sessionDelete } from '../app/api/session/route';
import { GET as clientGet, POST as clientPost } from '../app/api/client/[token]/route';
import { GET as clientReceiptGet } from '../app/api/client/[token]/receipt/route';
import { GET as workspaceGet, POST as workspacePost } from '../app/api/workspace/route';

const TEST_DB_PATH: string = `./data/major-01-${randomUUID()}.sqlite`;

function withBlockedFetch<T>(fn: (getFetchCalls: () => number) => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  let fetchCalls: number = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Network access forbidden in major-01 hardening tests.');
  };
  return fn(() => fetchCalls).finally(() => {
    globalThis.fetch = originalFetch;
  });
}

test('unauthenticated client routes return 404 without seeding an empty SQLite database', async () => {
  const oldMode = process.env.NUDGE_MODE;
  const oldPath = process.env.NUDGE_DB_PATH;
  process.env.NUDGE_MODE = 'sandbox';
  process.env.NUDGE_DB_PATH = TEST_DB_PATH;
  try {
    await withBlockedFetch(async getFetchCalls => {
      db().exec('DELETE FROM workspaces;');
      const countRows = (): number => {
        const row = db().prepare('SELECT COUNT(*) AS count FROM workspaces').get() as { count: number };
        return Number(row.count);
      };
      assert.equal(countRows(), 0);

      const badContext = { params: Promise.resolve({ token: 'fictional-bad-token' }) };

      const getRes = await clientGet(
        new NextRequest('http://nudge.example/api/client/fictional-bad-token', {
          method: 'GET',
          headers: { host: 'nudge.example' },
        }),
        badContext,
      );
      assert.equal(getRes.status, 404);
      assert.equal(getRes.headers.get('cache-control'), 'no-store');
      assert.equal(getRes.headers.get('x-content-type-options'), 'nosniff');
      const getBody = (await getRes.json()) as { error: string; errorCode: string };
      assert.equal(getBody.error, 'Client link not found.');
      assert.equal(getBody.errorCode, 'NOT_FOUND');
      assert.equal(countRows(), 0);

      const postRes = await clientPost(
        new NextRequest('http://nudge.example/api/client/fictional-bad-token', {
          method: 'POST',
          headers: {
            host: 'nudge.example',
            origin: 'http://nudge.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ type: 'acceptAgreement' }),
        }),
        badContext,
      );
      assert.equal(postRes.status, 404);
      assert.equal(postRes.headers.get('cache-control'), 'no-store');
      assert.equal(postRes.headers.get('x-content-type-options'), 'nosniff');
      const postBody = (await postRes.json()) as { error: string; errorCode: string };
      assert.equal(postBody.error, 'Client link not found.');
      assert.equal(postBody.errorCode, 'NOT_FOUND');
      assert.equal(countRows(), 0);

      const receiptRes = await clientReceiptGet(
        new NextRequest('http://nudge.example/api/client/fictional-bad-token/receipt', {
          method: 'GET',
          headers: { host: 'nudge.example' },
        }),
        badContext,
      );
      assert.equal(receiptRes.status, 404);
      assert.equal(receiptRes.headers.get('cache-control'), 'no-store');
      assert.equal(receiptRes.headers.get('x-content-type-options'), 'nosniff');
      const receiptBody = (await receiptRes.json()) as { error: string; errorCode: string };
      assert.equal(receiptBody.error, 'Client link not found.');
      assert.equal(receiptBody.errorCode, 'NOT_FOUND');
      assert.equal(countRows(), 0);
      assert.equal(getFetchCalls(), 0);
    });
  } finally {
    if (oldMode === undefined) delete process.env.NUDGE_MODE; else process.env.NUDGE_MODE = oldMode;
    if (oldPath === undefined) delete process.env.NUDGE_DB_PATH; else process.env.NUDGE_DB_PATH = oldPath;
  }
});

test('apiErrorResponse returns typed JSON payload with no-store, nosniff, retryAfter, and currentVersion', async () => {
  const rateLimited = apiErrorResponse('Too many requests.', 'RATE_LIMITED', 429, { retryAfter: 45 });
  assert.equal(rateLimited.status, 429);
  assert.equal(rateLimited.headers.get('cache-control'), 'no-store');
  assert.equal(rateLimited.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(rateLimited.headers.get('retry-after'), '45');
  assert.deepEqual(await rateLimited.json(), {
    error: 'Too many requests.',
    errorCode: 'RATE_LIMITED',
    retryAfter: 45,
  });

  const conflict = apiErrorResponse('Stale version.', 'VERSION_CONFLICT', 409, { currentVersion: 7 });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.headers.get('cache-control'), 'no-store');
  assert.equal(conflict.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(conflict.headers.get('retry-after'), null);
  assert.deepEqual(await conflict.json(), {
    error: 'Stale version.',
    errorCode: 'VERSION_CONFLICT',
    currentVersion: 7,
  });
});

test('agreementFingerprint is invariant to object key ordering', () => {
  const agreementA: Agreement = {
    title: 'Brand site refresh',
    clientName: 'Fictional Client',
    clientEmail: 'client@fictional.example',
    amountCents: 150000,
    clauses: [
      { id: 'S1', text: 'Deliver five responsive marketing pages.' },
      { id: 'S2', text: 'Exclude booking and e-commerce features.' },
    ],
  };
  const agreementB = {
    clauses: [
      { text: 'Deliver five responsive marketing pages.', id: 'S1' },
      { text: 'Exclude booking and e-commerce features.', id: 'S2' },
    ],
    amountCents: 150000,
    clientEmail: 'client@fictional.example',
    clientName: 'Fictional Client',
    title: 'Brand site refresh',
  } as unknown as Agreement;

  assert.equal(agreementFingerprint(agreementA), agreementFingerprint(agreementB));
  assert.notEqual(
    agreementFingerprint(agreementA),
    agreementFingerprint({ ...agreementA, amountCents: 150001 }),
  );
});

test('processingRecovery expires locks past lease TTL across hosts while preserving in-lease statuses', () => {
  assert.equal(DEFAULT_PROCESSING_LEASE_MS, 120_000);
  const startMs: number = 1_700_000_000_000;
  const startedAt: string = new Date(startMs).toISOString();
  const localLock = {
    key: 'fictional-lock-key',
    operation: 'sendInvoice',
    startedAt,
    owner: processingOwner(),
  };
  const remoteHostLock = {
    ...localLock,
    owner: { pid: 999999, host: 'different-container.example' },
  };

  const expiredRemote = processingRecovery(
    remoteHostLock,
    () => undefined,
    startMs + DEFAULT_PROCESSING_LEASE_MS,
  );
  assert.equal(expiredRemote.status, 'expired');
  assert.match(expiredRemote.reason, /uncertain/i);

  const insideLeaseRemote = processingRecovery(
    remoteHostLock,
    () => undefined,
    startMs + DEFAULT_PROCESSING_LEASE_MS - 1,
  );
  assert.equal(insideLeaseRemote.status, 'unknown');

  const running = processingRecovery(
    localLock,
    () => undefined,
    startMs + 10_000,
  );
  assert.equal(running.status, 'running');

  const exited = processingRecovery(
    localLock,
    () => {
      throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
    },
    startMs + 10_000,
  );
  assert.equal(exited.status, 'exited');
});

test('isSecureRequest honors first x-forwarded-proto entry and session routes use it for cookie Secure flags', async () => {
  assert.equal(
    isSecureRequest(new NextRequest('http://nudge.example/api/session', { headers: { 'x-forwarded-proto': 'https' } })),
    true,
  );
  assert.equal(
    isSecureRequest(new NextRequest('http://nudge.example/api/session', { headers: { 'x-forwarded-proto': 'https, http' } })),
    true,
  );
  assert.equal(
    isSecureRequest(new NextRequest('https://nudge.example/api/session', { headers: { 'x-forwarded-proto': 'http' } })),
    false,
  );
  assert.equal(
    isSecureRequest(new NextRequest('https://nudge.example/api/session')),
    true,
  );
  assert.equal(
    isSecureRequest(new NextRequest('http://nudge.example/api/session')),
    false,
  );

  const oldToken = process.env.NUDGE_ADMIN_TOKEN;
  const secret: string = 'fictional-major-01-session-secret-token';
  process.env.NUDGE_ADMIN_TOKEN = secret;
  try {
    await withBlockedFetch(async getFetchCalls => {
      const loginRes = await sessionPost(
        new NextRequest('http://nudge.example/api/session', {
          method: 'POST',
          headers: {
            host: 'nudge.example',
            origin: 'https://nudge.example',
            'x-forwarded-proto': 'https, http',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: secret }),
        }),
      );
      assert.equal(loginRes.status, 200);
      assert.ok((loginRes.headers.get('set-cookie') ?? '').includes('Secure'));

      const badLogin = await sessionPost(
        new NextRequest('http://nudge.example/api/session', {
          method: 'POST',
          headers: {
            host: 'nudge.example',
            origin: 'https://nudge.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ token: 'fictional-wrong-token' }),
        }),
      );
      assert.equal(badLogin.status, 401);
      assert.equal(badLogin.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(((await badLogin.json()) as { errorCode: string }).errorCode, 'AUTH_REQUIRED');

      const logoutRes = await sessionDelete(
        new NextRequest('http://nudge.example/api/session', {
          method: 'DELETE',
          headers: {
            host: 'nudge.example',
            origin: 'https://nudge.example',
            'x-forwarded-proto': 'https',
          },
        }),
      );
      assert.equal(logoutRes.status, 200);
      assert.ok((logoutRes.headers.get('set-cookie') ?? '').includes('Secure'));
      assert.equal(getFetchCalls(), 0);
    });
  } finally {
    if (oldToken === undefined) delete process.env.NUDGE_ADMIN_TOKEN; else process.env.NUDGE_ADMIN_TOKEN = oldToken;
  }
});

test('POST /api/workspace rejects stale expectedVersion with 409 VERSION_CONFLICT without mutating DB', async () => {
  const oldMode = process.env.NUDGE_MODE;
  const oldPath = process.env.NUDGE_DB_PATH;
  process.env.NUDGE_MODE = 'demo';
  process.env.NUDGE_DB_PATH = TEST_DB_PATH;
  try {
    await withBlockedFetch(async getFetchCalls => {
      const baseline = read();
      const staleVersion: number = baseline.version + 5;
      const staleRes = await workspacePost(
        new NextRequest('http://nudge.example/api/workspace', {
          method: 'POST',
          headers: {
            host: 'nudge.example',
            origin: 'http://nudge.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            type: 'policies',
            expectedVersion: staleVersion,
            protectedClient: true,
            reminderLimit: 2,
            cooldownDays: 10,
          }),
        }),
      );
      assert.equal(staleRes.status, 409);
      assert.equal(staleRes.headers.get('cache-control'), 'no-store');
      assert.equal(staleRes.headers.get('x-content-type-options'), 'nosniff');
      assert.deepEqual(await staleRes.json(), {
        error: 'Workspace changed in another tab or request. Refresh before saving.',
        errorCode: 'VERSION_CONFLICT',
        currentVersion: baseline.version,
      });
      assert.deepEqual(read(), baseline);

      const okRes = await workspacePost(
        new NextRequest('http://nudge.example/api/workspace', {
          method: 'POST',
          headers: {
            host: 'nudge.example',
            origin: 'http://nudge.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            type: 'policies',
            expectedVersion: baseline.version,
            protectedClient: true,
            reminderLimit: 2,
            cooldownDays: 10,
          }),
        }),
      );
      assert.equal(okRes.status, 200);
      assert.equal(read().version, baseline.version + 1);
      assert.equal(read().policies.protectedClient, true);
      assert.equal(getFetchCalls(), 0);
    });
  } finally {
    if (oldMode === undefined) delete process.env.NUDGE_MODE; else process.env.NUDGE_MODE = oldMode;
    if (oldPath === undefined) delete process.env.NUDGE_DB_PATH; else process.env.NUDGE_DB_PATH = oldPath;
  }
});

test('GET /api/workspace?reconcile=0 skips outbound PayPal reconciliation calls even when configured', async () => {
  const envNames = [
    'NUDGE_MODE',
    'NUDGE_DB_PATH',
    'NUDGE_ADMIN_TOKEN',
    'PAYPAL_CLIENT_ID',
    'PAYPAL_CLIENT_SECRET',
    'PAYPAL_MERCHANT_EMAIL',
  ] as const;
  const previous = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  process.env.NUDGE_MODE = 'sandbox';
  process.env.NUDGE_DB_PATH = TEST_DB_PATH;
  process.env.NUDGE_ADMIN_TOKEN = 'fictional-major-01-reconcile-secret-token';
  process.env.PAYPAL_CLIENT_ID = 'fictional-paypal-client-id';
  process.env.PAYPAL_CLIENT_SECRET = 'fictional-paypal-client-secret';
  process.env.PAYPAL_MERCHANT_EMAIL = 'merchant@fictional.example';
  try {
    await withBlockedFetch(async getFetchCalls => {
      mutate(s => {
        s.invoices = [
          {
            id: 'INV2-FICTIONAL-0001',
            proposalId: 'base',
            status: 'UNPAID',
            amountCents: 120000,
            outstandingCents: 120000,
            createdAt: new Date().toISOString(),
            dueDate: '2026-12-31',
            reminders: 0,
          },
        ];
      });
      const res = await workspaceGet(
        new NextRequest('http://nudge.example/api/workspace?reconcile=0', {
          method: 'GET',
          headers: {
            host: 'nudge.example',
            cookie: `nudge_session=${sessionToken()}`,
          },
        }),
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(getFetchCalls(), 0);
    });
  } finally {
    for (const name of envNames) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});
