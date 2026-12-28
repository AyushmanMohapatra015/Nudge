import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

export const SCHEMA_VERSION_V1: number = 0;
export const SCHEMA_VERSION_V2: number = 2;

export const V2_EXTRA_TABLES: readonly string[] = [
  'clause_templates',
  'operation_leases',
  'outbox_jobs',
  'projects',
  'search_index',
  'sessions',
];

export const FTS5_SHADOW_TABLES: readonly string[] = [
  'search_index_config',
  'search_index_content',
  'search_index_data',
  'search_index_docsize',
  'search_index_idx',
];

export type MigrationResult = {
  fromVersion: number;
  toVersion: number;
  applied: number[];
};

export type OperationLeaseRecord = {
  key: string;
  mode: 'demo' | 'sandbox';
  ownerId: string;
  host: string;
  pid: number;
  startedAt: string;
  expiresAt: string;
  status: 'active' | 'released';
};

export type OutboxJobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'needs_review';

export type OutboxJobRecord = {
  id: string;
  mode: 'demo' | 'sandbox';
  projectId: string | null;
  kind: string;
  idempotencyKey: string;
  payload: unknown;
  status: OutboxJobStatus;
  attempts: number;
  nextRunAt: string;
  lockedBy: string | null;
  lockedAt: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ClauseTemplateRecord = {
  id: string;
  mode: 'demo' | 'sandbox';
  title: string;
  category: string;
  body: string;
  createdAt: string;
  updatedAt: string;
};

// Remote payment mutations must NEVER be silently auto-retried after an uncertain outcome.
const NON_RETRYABLE_OUTBOX_KINDS = new Set<string>([
  'paypal_invoice_create',
  'paypal_invoice_send',
  'paypal_invoice_remind',
]);

export function isNonRetryableOutboxKind(kind: string): boolean {
  return NON_RETRYABLE_OUTBOX_KINDS.has(kind);
}

export function getSchemaVersion(conn: DatabaseSync): number {
  const row = conn.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  return row ? Number(row.user_version) : 0;
}

const V1_BASELINE_SQL = `
CREATE TABLE IF NOT EXISTS workspaces (
  mode TEXT PRIMARY KEY,
  body TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS remote_operations (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL
);
`;

const V2_MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  demo_sid TEXT,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_mode_demo_slug
  ON projects (mode, COALESCE(demo_sid, ''), slug);
CREATE INDEX IF NOT EXISTS idx_projects_mode_updated
  ON projects (mode, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_demo_sid
  ON projects (demo_sid) WHERE demo_sid IS NOT NULL;

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  project_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT NOT NULL,
  label TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_mode_expires
  ON sessions (mode, expires_at);

CREATE TABLE IF NOT EXISTS operation_leases (
  key TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  host TEXT NOT NULL,
  pid INTEGER NOT NULL,
  started_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_operation_leases_mode_expires
  ON operation_leases (mode, expires_at);

CREATE TABLE IF NOT EXISTS outbox_jobs (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  project_id TEXT,
  kind TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_run_at TEXT NOT NULL,
  locked_by TEXT,
  locked_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_outbox_jobs_status_next
  ON outbox_jobs (mode, status, next_run_at);

CREATE TABLE IF NOT EXISTS clause_templates (
  id TEXT PRIMARY KEY,
  mode TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_clause_templates_mode_cat
  ON clause_templates (mode, category);

CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  entity_type,
  entity_id,
  project_id,
  mode,
  title,
  body,
  tokenize='porter unicode61'
);
`;

/**
 * Runs idempotent PRAGMA user_version migrations inside BEGIN IMMEDIATE.
 * Preserves 100% of existing v1 rows in workspaces, remote_operations,
 * webhook_events, and optional studio_request_allowances.
 */
export function runMigrations(conn: DatabaseSync): MigrationResult {
  const fromVersion: number = getSchemaVersion(conn);
  if (fromVersion >= SCHEMA_VERSION_V2) {
    return { fromVersion, toVersion: fromVersion, applied: [] };
  }

  const applied: number[] = [];
  conn.exec('BEGIN IMMEDIATE');
  try {
    const insideVersion: number = getSchemaVersion(conn);
    if (insideVersion < SCHEMA_VERSION_V2) {
      conn.exec(V1_BASELINE_SQL);
      conn.exec(V2_MIGRATION_SQL);
      conn.exec(`PRAGMA user_version = ${SCHEMA_VERSION_V2}`);
      applied.push(SCHEMA_VERSION_V2);
    }
    conn.exec('COMMIT');
  } catch (error: unknown) {
    conn.exec('ROLLBACK');
    throw error;
  }

  return {
    fromVersion,
    toVersion: getSchemaVersion(conn),
    applied,
  };
}

export function acquireOperationLease(
  conn: DatabaseSync,
  input: {
    key: string;
    mode: 'demo' | 'sandbox';
    ownerId?: string;
    ttlMs?: number;
    nowMs?: number;
  },
): { acquired: true; lease: OperationLeaseRecord } | { acquired: false; existing: OperationLeaseRecord } {
  const nowMs: number = input.nowMs ?? Date.now();
  const ttlMs: number = input.ttlMs ?? 120000;
  const ownerId: string = input.ownerId ?? randomUUID();
  const host: string = hostname();
  const pid: number = process.pid;
  const startedAt: string = new Date(nowMs).toISOString();
  const expiresAt: string = new Date(nowMs + ttlMs).toISOString();

  conn.exec('BEGIN IMMEDIATE');
  try {
    const row = conn
      .prepare('SELECT key, mode, owner_id, host, pid, started_at, expires_at, status FROM operation_leases WHERE key = ?')
      .get(input.key) as
      | {
          key: string;
          mode: 'demo' | 'sandbox';
          owner_id: string;
          host: string;
          pid: number;
          started_at: string;
          expires_at: string;
          status: 'active' | 'released';
        }
      | undefined;

    if (row && row.status === 'active' && Date.parse(row.expires_at) > nowMs && row.owner_id !== ownerId) {
      conn.exec('COMMIT');
      return {
        acquired: false,
        existing: {
          key: row.key,
          mode: row.mode,
          ownerId: row.owner_id,
          host: row.host,
          pid: row.pid,
          startedAt: row.started_at,
          expiresAt: row.expires_at,
          status: row.status,
        },
      };
    }

    conn
      .prepare(
        `INSERT OR REPLACE INTO operation_leases (key, mode, owner_id, host, pid, started_at, expires_at, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`,
      )
      .run(input.key, input.mode, ownerId, host, pid, startedAt, expiresAt);
    conn.exec('COMMIT');

    return {
      acquired: true,
      lease: {
        key: input.key,
        mode: input.mode,
        ownerId,
        host,
        pid,
        startedAt,
        expiresAt,
        status: 'active',
      },
    };
  } catch (error: unknown) {
    conn.exec('ROLLBACK');
    throw error;
  }
}

export function releaseOperationLease(conn: DatabaseSync, key: string, ownerId: string): boolean {
  const result = conn
    .prepare("UPDATE operation_leases SET status = 'released' WHERE key = ? AND owner_id = ? AND status = 'active'")
    .run(key, ownerId);
  return Number(result.changes) > 0;
}

export function enqueueOutboxJob(
  conn: DatabaseSync,
  input: {
    mode: 'demo' | 'sandbox';
    projectId?: string | null;
    kind: string;
    idempotencyKey: string;
    payload: unknown;
    nextRunAt?: string;
    nowMs?: number;
  },
): { created: boolean; job: OutboxJobRecord } {
  const nowIso: string = new Date(input.nowMs ?? Date.now()).toISOString();
  const nextRunAt: string = input.nextRunAt ?? nowIso;
  const id: string = randomUUID();
  const serializedPayload: string = JSON.stringify(input.payload ?? {});

  const insertResult = conn
    .prepare(
      `INSERT OR IGNORE INTO outbox_jobs
       (id, mode, project_id, kind, idempotency_key, payload, status, attempts, next_run_at, locked_by, locked_at, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?, NULL, NULL, NULL, ?, ?)`,
    )
    .run(
      id,
      input.mode,
      input.projectId ?? null,
      input.kind,
      input.idempotencyKey,
      serializedPayload,
      nextRunAt,
      nowIso,
      nowIso,
    );

  const row = conn
    .prepare('SELECT * FROM outbox_jobs WHERE idempotency_key = ?')
    .get(input.idempotencyKey) as Record<string, unknown>;

  return {
    created: Number(insertResult.changes) > 0,
    job: mapOutboxRow(row),
  };
}

export function recordOutboxOutcome(
  conn: DatabaseSync,
  input: {
    id: string;
    outcome: 'completed' | 'failed';
    errorMessage?: string;
    retryDelayMs?: number;
    nowMs?: number;
  },
): OutboxJobRecord | null {
  const nowMs: number = input.nowMs ?? Date.now();
  const nowIso: string = new Date(nowMs).toISOString();
  const existing = conn.prepare('SELECT * FROM outbox_jobs WHERE id = ?').get(input.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) return null;

  const kind: string = String(existing.kind);
  const attempts: number = Number(existing.attempts) + 1;

  if (input.outcome === 'completed') {
    conn
      .prepare(
        "UPDATE outbox_jobs SET status = 'completed', attempts = ?, locked_by = NULL, locked_at = NULL, last_error = NULL, updated_at = ? WHERE id = ?",
      )
      .run(attempts, nowIso, input.id);
  } else if (isNonRetryableOutboxKind(kind)) {
    // PayPal create/send/remind must NEVER auto-retry; escalate to human review.
    conn
      .prepare(
        "UPDATE outbox_jobs SET status = 'needs_review', attempts = ?, locked_by = NULL, locked_at = NULL, last_error = ?, updated_at = ? WHERE id = ?",
      )
      .run(attempts, (input.errorMessage ?? 'Uncertain remote outcome requires human review.').slice(0, 500), nowIso, input.id);
  } else {
    const nextRunAt: string = new Date(nowMs + (input.retryDelayMs ?? 60000)).toISOString();
    const nextStatus: OutboxJobStatus = attempts >= 3 ? 'failed' : 'pending';
    conn
      .prepare(
        'UPDATE outbox_jobs SET status = ?, attempts = ?, next_run_at = ?, locked_by = NULL, locked_at = NULL, last_error = ?, updated_at = ? WHERE id = ?',
      )
      .run(nextStatus, attempts, nextRunAt, (input.errorMessage ?? 'Job failed.').slice(0, 500), nowIso, input.id);
  }

  const updated = conn.prepare('SELECT * FROM outbox_jobs WHERE id = ?').get(input.id) as Record<string, unknown>;
  return mapOutboxRow(updated);
}

function mapOutboxRow(row: Record<string, unknown>): OutboxJobRecord {
  return {
    id: String(row.id),
    mode: row.mode === 'sandbox' ? 'sandbox' : 'demo',
    projectId: row.project_id === null ? null : String(row.project_id),
    kind: String(row.kind),
    idempotencyKey: String(row.idempotency_key),
    payload: JSON.parse(String(row.payload)),
    status: String(row.status) as OutboxJobStatus,
    attempts: Number(row.attempts),
    nextRunAt: String(row.next_run_at),
    lockedBy: row.locked_by === null ? null : String(row.locked_by),
    lockedAt: row.locked_at === null ? null : String(row.locked_at),
    lastError: row.last_error === null ? null : String(row.last_error),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function saveClauseTemplate(
  conn: DatabaseSync,
  input: { id?: string; mode: 'demo' | 'sandbox'; title: string; category: string; body: string; nowMs?: number },
): ClauseTemplateRecord {
  const nowIso: string = new Date(input.nowMs ?? Date.now()).toISOString();
  const id: string = input.id ?? randomUUID();
  conn
    .prepare(
      `INSERT OR REPLACE INTO clause_templates (id, mode, title, category, body, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, COALESCE((SELECT created_at FROM clause_templates WHERE id = ?), ?), ?)`,
    )
    .run(id, input.mode, input.title.trim(), input.category.trim(), input.body.trim(), id, nowIso, nowIso);
  const row = conn.prepare('SELECT * FROM clause_templates WHERE id = ?').get(id) as Record<string, unknown>;
  return {
    id: String(row.id),
    mode: row.mode === 'sandbox' ? 'sandbox' : 'demo',
    title: String(row.title),
    category: String(row.category),
    body: String(row.body),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function listClauseTemplates(
  conn: DatabaseSync,
  workspaceMode: 'demo' | 'sandbox',
): ClauseTemplateRecord[] {
  const rows = conn
    .prepare('SELECT * FROM clause_templates WHERE mode = ? ORDER BY category ASC, title ASC')
    .all(workspaceMode) as Record<string, unknown>[];
  return rows.map(row => ({
    id: String(row.id),
    mode: row.mode === 'sandbox' ? 'sandbox' : 'demo',
    title: String(row.title),
    category: String(row.category),
    body: String(row.body),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }));
}
