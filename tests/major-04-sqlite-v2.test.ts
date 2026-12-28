import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { NextRequest } from 'next/server';
import {
  acquireOperationLease,
  enqueueOutboxJob,
  getSchemaVersion,
  recordOutboxOutcome,
  releaseOperationLease,
  runMigrations,
  saveClauseTemplate,
  SCHEMA_VERSION_V2,
} from '../lib/db-migrations';
import {
  indexSearchDocument,
  sanitizeFts5Query,
  searchWorkspace,
  syncWorkspaceSearchIndex,
} from '../lib/search-index';
import {
  archiveProject,
  cleanupExpiredDemoProjects,
  createProject,
  getProject,
  listProjects,
} from '../lib/projects';
import {
  createDemoSidCookieValue,
  createServerSession,
  isServerSessionActive,
  revokeServerSession,
  sessionToken,
  verifyDemoSidCookieValue,
} from '../lib/auth';
import { validateClientPortalUrl } from '../lib/polite-pushback';
import { emitWorkspaceEvent } from '../lib/event-bus';
import { GET as eventsGet } from '../app/api/events/route';
import { db, read, seed } from '../lib/store';
import {
  createDatabaseSnapshot,
  createRecoveryCopy,
  verifyDatabaseSnapshot,
} from '../scripts/database-lifecycle.mjs';

function withDisposableEnv<T>(fn: (root: string, dbPath: string) => Promise<T> | T): Promise<T> {
  const prevFetch = globalThis.fetch;
  const prevDbPath: string | undefined = process.env.NUDGE_DB_PATH;
  const prevMode: string | undefined = process.env.NUDGE_MODE;
  const prevAdmin: string | undefined = process.env.NUDGE_ADMIN_TOKEN;
  const prevAi: string | undefined = process.env.NUDGE_AI_ENABLED;

  globalThis.fetch = async () => {
    throw new Error('Network forbidden in offline T-MAJOR-04 tests.');
  };
  mkdirSync('./data', { recursive: true });
  const root: string = mkdtempSync(resolve('data/major-04-'));
  mkdirSync(join(root, 'data'), { recursive: true });
  const dbPath: string = join(root, 'data', `major-04-${randomUUID()}.sqlite`);

  process.env.NUDGE_DB_PATH = dbPath;
  process.env.NUDGE_MODE = 'demo';
  process.env.NUDGE_AI_ENABLED = 'false';
  process.env.NUDGE_ADMIN_TOKEN = 'fictional-admin-token-0123456789abcdef';

  return Promise.resolve()
    .then(() => fn(root, dbPath))
    .finally(() => {
      globalThis.fetch = prevFetch;
      if (prevDbPath === undefined) delete process.env.NUDGE_DB_PATH;
      else process.env.NUDGE_DB_PATH = prevDbPath;
      if (prevMode === undefined) delete process.env.NUDGE_MODE;
      else process.env.NUDGE_MODE = prevMode;
      if (prevAdmin === undefined) delete process.env.NUDGE_ADMIN_TOKEN;
      else process.env.NUDGE_ADMIN_TOKEN = prevAdmin;
      if (prevAi === undefined) delete process.env.NUDGE_AI_ENABLED;
      else process.env.NUDGE_AI_ENABLED = prevAi;
    });
}

test('v1 to v2 migration is idempotent and preserves 100% of existing v1 rows', async () => {
  await withDisposableEnv((_root, dbPath) => {
    const conn = new DatabaseSync(dbPath);
    try {
      conn.exec(`
        CREATE TABLE workspaces (mode TEXT PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE webhook_events (id TEXT PRIMARY KEY, received_at TEXT NOT NULL);
        CREATE TABLE remote_operations (key TEXT PRIMARY KEY, body TEXT NOT NULL);
      `);
      const v1Workspace = seed();
      conn.prepare('INSERT INTO workspaces (mode, body) VALUES (?, ?)').run('demo', JSON.stringify(v1Workspace));
      conn.prepare('INSERT INTO webhook_events (id, received_at) VALUES (?, ?)').run('fictional-evt-1', '2026-12-01T00:00:00.000Z');
      conn.prepare('INSERT INTO remote_operations (key, body) VALUES (?, ?)').run('fictional-op-1', JSON.stringify({ ok: true }));

      assert.equal(getSchemaVersion(conn), 0);
      const first = runMigrations(conn);
      assert.equal(first.fromVersion, 0);
      assert.equal(first.toVersion, SCHEMA_VERSION_V2);
      assert.deepEqual(first.applied, [SCHEMA_VERSION_V2]);

      const second = runMigrations(conn);
      assert.equal(second.fromVersion, SCHEMA_VERSION_V2);
      assert.deepEqual(second.applied, []);

      assert.equal(
        Number((conn.prepare('SELECT COUNT(*) AS count FROM workspaces').get() as { count: number }).count),
        1,
      );
      assert.equal(
        Number((conn.prepare('SELECT COUNT(*) AS count FROM webhook_events').get() as { count: number }).count),
        1,
      );
      assert.equal(
        Number((conn.prepare('SELECT COUNT(*) AS count FROM remote_operations').get() as { count: number }).count),
        1,
      );
    } finally {
      conn.close();
    }
  });
});

test('FTS5 search ranks workspace entities and sanitizes adversarial FTS5 query syntax', async () => {
  await withDisposableEnv(() => {
    const conn = db();
    const workspace = read();
    syncWorkspaceSearchIndex(conn, workspace, 'default');
    indexSearchDocument(conn, {
      entityType: 'clause',
      entityId: 'S9',
      projectId: 'default',
      mode: 'demo',
      title: 'Fictional Booking Exclusion',
      body: 'Custom appointment booking calendar is excluded from fixed scope.',
    });

    const hits = searchWorkspace(conn, 'booking calendar', { mode: 'demo' });
    assert.ok(hits.length >= 1);
    assert.ok(hits.some(hit => hit.entityId === 'S9'));

    // Adversarial FTS5 syntax must never throw SQLite syntax errors.
    const adversarialInputs: string[] = [
      '"unterminated quote',
      'booking OR NOT * (title:secret) ^ NEAR/2',
      '***:::^^^((( )))',
      '   ',
    ];
    for (const raw of adversarialInputs) {
      const sanitized: string = sanitizeFts5Query(raw);
      assert.equal(typeof sanitized, 'string');
      const safeResults = searchWorkspace(conn, raw, { mode: 'demo' });
      assert.ok(Array.isArray(safeResults));
    }
  });
});

test('multi-project isolation, nudge_demo_sid HMAC cookie, and TTL cleanup isolate visitors cleanly', async () => {
  await withDisposableEnv(() => {
    const conn = db();
    const cookieA: string = createDemoSidCookieValue(1700000000000);
    const cookieB: string = createDemoSidCookieValue(1700000000000);
    const sidA: string | null = verifyDemoSidCookieValue(cookieA, 1700000001000);
    const sidB: string | null = verifyDemoSidCookieValue(cookieB, 1700000001000);
    assert.ok(sidA && sidB && sidA !== sidB);
    assert.equal(verifyDemoSidCookieValue(`${cookieA}tampered`, 1700000001000), null);

    const projA = createProject(conn, { mode: 'demo', title: 'Fictional Visitor A Project', demoSid: sidA, nowMs: 1700000000000 });
    const projB = createProject(conn, { mode: 'demo', title: 'Fictional Visitor B Project', demoSid: sidB, nowMs: 1700000000000 });

    const listA = listProjects(conn, 'demo', { demoSid: sidA });
    assert.equal(listA.length, 1);
    assert.equal(listA[0].id, projA.id);
    assert.equal(getProject(conn, projB.id, 'demo', sidA), null);

    const archived = archiveProject(conn, projB.id, 'demo', sidB, 1700000000000);
    assert.ok(archived && archived.archivedAt !== null);
    assert.equal(listProjects(conn, 'demo', { demoSid: sidB }).length, 0);

    const cleaned: number = cleanupExpiredDemoProjects(conn, 1000, 1700000005000);
    assert.equal(cleaned, 2);
  });
});

test('revocable server-side sessions revoke active tokens while preserving stateless fallback', async () => {
  await withDisposableEnv(() => {
    process.env.NUDGE_MODE = 'sandbox';
    const now: number = 1700000000000;
    const serverSession = createServerSession({ label: 'fictional-device', now });
    assert.equal(isServerSessionActive(serverSession.token, now + 1000), true);

    const revoked: boolean = revokeServerSession(serverSession.token, now + 2000);
    assert.equal(revoked, true);
    assert.equal(isServerSessionActive(serverSession.token, now + 3000), false);

    // Legacy stateless HMAC token without a sessions row remains valid until expiry.
    const statelessToken: string = sessionToken(now);
    assert.equal(isServerSessionActive(statelessToken, now + 1000), true);
  });
});

test('operation_leases coordinate contention/expiry and outbox_jobs never auto-retry PayPal invoice actions', async () => {
  await withDisposableEnv(() => {
    const conn = db();
    const now: number = 1700000000000;

    const firstLease = acquireOperationLease(conn, {
      key: 'fictional-lease-key',
      mode: 'sandbox',
      ownerId: 'owner-a',
      ttlMs: 5000,
      nowMs: now,
    });
    assert.equal(firstLease.acquired, true);

    const contested = acquireOperationLease(conn, {
      key: 'fictional-lease-key',
      mode: 'sandbox',
      ownerId: 'owner-b',
      ttlMs: 5000,
      nowMs: now + 1000,
    });
    assert.equal(contested.acquired, false);

    // After expiry, a new owner can take over.
    const takeover = acquireOperationLease(conn, {
      key: 'fictional-lease-key',
      mode: 'sandbox',
      ownerId: 'owner-b',
      ttlMs: 5000,
      nowMs: now + 6000,
    });
    assert.equal(takeover.acquired, true);
    assert.equal(releaseOperationLease(conn, 'fictional-lease-key', 'owner-b'), true);

    const enqueued = enqueueOutboxJob(conn, {
      mode: 'sandbox',
      kind: 'paypal_invoice_send',
      idempotencyKey: 'fictional-send-key-1',
      payload: { invoiceId: 'INV2-FICTIONAL' },
      nowMs: now,
    });
    assert.equal(enqueued.created, true);

    const dup = enqueueOutboxJob(conn, {
      mode: 'sandbox',
      kind: 'paypal_invoice_send',
      idempotencyKey: 'fictional-send-key-1',
      payload: { invoiceId: 'INV2-FICTIONAL' },
      nowMs: now,
    });
    assert.equal(dup.created, false);

    const uncertain = recordOutboxOutcome(conn, {
      id: enqueued.job.id,
      outcome: 'failed',
      errorMessage: 'Network timeout after send request',
      nowMs: now + 1000,
    });
    assert.ok(uncertain);
    assert.equal(uncertain.status, 'needs_review');
  });
});

test('database-lifecycle.mjs validates, snapshots, verifies, and recovers v2 databases with FTS5 shadow tables', async () => {
  await withDisposableEnv(async (root, dbPath) => {
    const conn = db();
    const workspace = read();
    syncWorkspaceSearchIndex(conn, workspace, 'default');
    saveClauseTemplate(conn, {
      mode: 'demo',
      title: 'Fictional Exclusion',
      category: 'exclusions',
      body: 'Third-party integrations are excluded.',
    });

    const snapshot = await createDatabaseSnapshot(root, dbPath);
    assert.equal(snapshot.counts.schemaVersion, 2);
    assert.equal(snapshot.counts.clauseTemplates, 1);

    const verified = await verifyDatabaseSnapshot(root, snapshot.directory);
    assert.equal(verified.counts.schemaVersion, 2);

    const recovered = await createRecoveryCopy(root, snapshot.directory);
    assert.equal(recovered.counts.schemaVersion, 2);
  });
});

test('SSE /api/events enforces strict client privacy boundary and clean abort cleanup', async () => {
  await withDisposableEnv(async () => {
    const workspace = read();
    const controller = new AbortController();
    const req = new NextRequest(
      `http://127.0.0.1:3000/api/events?token=${encodeURIComponent(workspace.clientToken)}`,
      { signal: controller.signal },
    );

    const res = eventsGet(req);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-accel-buffering'), 'no');
    assert.ok(res.body);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const firstChunk = await reader.read();
    const firstText: string = decoder.decode(firstChunk.value);
    assert.match(firstText, /event: version/);
    assert.match(firstText, /"audience":"client"/);
    assert.equal(firstText.includes('olivia@example.com'), false);
    assert.equal(firstText.includes('integrationError'), false);
    assert.equal(firstText.includes('scopeReview'), false);

    emitWorkspaceEvent({
      mode: 'demo',
      projectId: 'default',
      version: workspace.version + 1,
      updatedAt: new Date().toISOString(),
    });
    const secondChunk = await reader.read();
    const secondText: string = decoder.decode(secondChunk.value);
    assert.match(secondText, new RegExp(`"version":${workspace.version + 1}`));

    controller.abort();
    await reader.cancel();
  });
});

test('validateClientPortalUrl rejects URL-encoded traversal sequences (%2e%2e and %5c)', () => {
  assert.equal(validateClientPortalUrl('/client/fictional-token-123'), '/client/fictional-token-123');
  assert.throws(() => validateClientPortalUrl('/client/%2e%2e/admin'), /safe relative/);
  assert.throws(() => validateClientPortalUrl('/client/%2E%2E/admin'), /safe relative/);
  assert.throws(() => validateClientPortalUrl('/client/foo%5cbar'), /safe relative/);
  assert.throws(() => validateClientPortalUrl('/client/%252e%252e/admin'), /safe relative/);
});
