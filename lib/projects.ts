import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Workspace } from './domain';
import { emitWorkspaceEvent } from './event-bus';
import { clearProjectSearchIndex, syncWorkspaceSearchIndex } from './search-index';
import { seed } from './store';

export const DEMO_SID_TTL_MS: number = 7 * 24 * 60 * 60 * 1000;

export type ProjectSummary = {
  id: string;
  mode: 'demo' | 'sandbox';
  slug: string;
  title: string;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isLegacyDefault: boolean;
};

export type ProjectRecord = ProjectSummary & {
  demoSid: string | null;
  workspace: Workspace;
};

export function slugifyProjectTitle(title: string): string {
  const base: string = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base || 'project';
}

function mapProjectSummary(row: Record<string, unknown>): ProjectSummary {
  return {
    id: String(row.id),
    mode: row.mode === 'sandbox' ? 'sandbox' : 'demo',
    slug: String(row.slug),
    title: String(row.title),
    version: Number(row.version),
    archivedAt: row.archived_at === null ? null : String(row.archived_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    isLegacyDefault: false,
  };
}

/**
 * Non-seeding project listing.
 * In demo mode with a demoSid, lists only projects isolated to that demoSid.
 * Otherwise lists owner projects and seamlessly includes the legacy primary workspace if present.
 */
export function listProjects(
  conn: DatabaseSync,
  workspaceMode: 'demo' | 'sandbox',
  options: { demoSid?: string | null; includeArchived?: boolean } = {},
): ProjectSummary[] {
  const includeArchived: boolean = options.includeArchived ?? false;
  const demoSid: string | null = workspaceMode === 'demo' ? (options.demoSid ?? null) : null;

  const archivedClause: string = includeArchived ? '' : ' AND archived_at IS NULL';
  const rows = (
    demoSid !== null
      ? conn
          .prepare(
            `SELECT id, mode, slug, title, version, archived_at, created_at, updated_at
             FROM projects
             WHERE mode = ? AND demo_sid = ?${archivedClause}
             ORDER BY updated_at DESC`,
          )
          .all(workspaceMode, demoSid)
      : conn
          .prepare(
            `SELECT id, mode, slug, title, version, archived_at, created_at, updated_at
             FROM projects
             WHERE mode = ? AND demo_sid IS NULL${archivedClause}
             ORDER BY updated_at DESC`,
          )
          .all(workspaceMode)
  ) as Record<string, unknown>[];

  const summaries: ProjectSummary[] = rows.map(mapProjectSummary);

  if (demoSid === null) {
    const legacyRow = conn
      .prepare('SELECT body FROM workspaces WHERE mode = ?')
      .get(workspaceMode) as { body: string } | undefined;
    if (legacyRow) {
      const legacy = JSON.parse(legacyRow.body) as Workspace;
      const latestAuditTime: string = legacy.audit[0]?.time ?? new Date(0).toISOString();
      summaries.unshift({
        id: 'default',
        mode: workspaceMode,
        slug: 'default',
        title: legacy.agreement.title,
        version: legacy.version,
        archivedAt: null,
        createdAt: latestAuditTime,
        updatedAt: latestAuditTime,
        isLegacyDefault: true,
      });
    }
  }

  return summaries;
}

export function createProject(
  conn: DatabaseSync,
  input: {
    mode: 'demo' | 'sandbox';
    title: string;
    demoSid?: string | null;
    workspace?: Workspace;
    nowMs?: number;
  },
): ProjectRecord {
  const cleanTitle: string = input.title.trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 120) {
    throw new Error('Project title must be 3 to 120 characters.');
  }

  const demoSid: string | null = input.mode === 'demo' ? (input.demoSid ?? null) : null;
  const nowIso: string = new Date(input.nowMs ?? Date.now()).toISOString();
  const id: string = randomUUID();
  const baseSlug: string = slugifyProjectTitle(cleanTitle);
  const slug: string = `${baseSlug}-${id.slice(0, 6)}`;

  const workspace: Workspace = input.workspace
    ? structuredClone(input.workspace)
    : {
        ...seed(),
        mode: input.mode,
        agreement: {
          ...seed().agreement,
          title: cleanTitle,
        },
      };

  conn.exec('BEGIN IMMEDIATE');
  try {
    conn
      .prepare(
        `INSERT INTO projects (id, mode, demo_sid, slug, title, body, version, archived_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
      )
      .run(id, input.mode, demoSid, slug, cleanTitle, JSON.stringify(workspace), workspace.version, nowIso, nowIso);
    syncWorkspaceSearchIndex(conn, workspace, id);
    conn.exec('COMMIT');
  } catch (error: unknown) {
    conn.exec('ROLLBACK');
    throw error;
  }

  emitWorkspaceEvent({
    mode: input.mode,
    projectId: id,
    version: workspace.version,
    updatedAt: nowIso,
  });

  return {
    id,
    mode: input.mode,
    demoSid,
    slug,
    title: cleanTitle,
    version: workspace.version,
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    isLegacyDefault: false,
    workspace,
  };
}

export function getProject(
  conn: DatabaseSync,
  id: string,
  workspaceMode: 'demo' | 'sandbox',
  demoSid?: string | null,
): ProjectRecord | null {
  const effectiveDemoSid: string | null = workspaceMode === 'demo' ? (demoSid ?? null) : null;

  if (id === 'default' && effectiveDemoSid === null) {
    const legacyRow = conn
      .prepare('SELECT body FROM workspaces WHERE mode = ?')
      .get(workspaceMode) as { body: string } | undefined;
    if (!legacyRow) return null;
    const workspace = JSON.parse(legacyRow.body) as Workspace;
    const latestAuditTime: string = workspace.audit[0]?.time ?? new Date(0).toISOString();
    return {
      id: 'default',
      mode: workspaceMode,
      demoSid: null,
      slug: 'default',
      title: workspace.agreement.title,
      version: workspace.version,
      archivedAt: null,
      createdAt: latestAuditTime,
      updatedAt: latestAuditTime,
      isLegacyDefault: true,
      workspace,
    };
  }

  const row = (
    effectiveDemoSid !== null
      ? conn
          .prepare('SELECT * FROM projects WHERE id = ? AND mode = ? AND demo_sid = ?')
          .get(id, workspaceMode, effectiveDemoSid)
      : conn
          .prepare('SELECT * FROM projects WHERE id = ? AND mode = ? AND demo_sid IS NULL')
          .get(id, workspaceMode)
  ) as Record<string, unknown> | undefined;

  if (!row) return null;
  return {
    ...mapProjectSummary(row),
    demoSid: row.demo_sid === null ? null : String(row.demo_sid),
    workspace: JSON.parse(String(row.body)) as Workspace,
  };
}

export function archiveProject(
  conn: DatabaseSync,
  id: string,
  workspaceMode: 'demo' | 'sandbox',
  demoSid?: string | null,
  nowMs?: number,
): ProjectSummary | null {
  if (id === 'default') {
    throw new Error('The primary default workspace cannot be archived.');
  }
  const effectiveDemoSid: string | null = workspaceMode === 'demo' ? (demoSid ?? null) : null;
  const nowIso: string = new Date(nowMs ?? Date.now()).toISOString();

  const result =
    effectiveDemoSid !== null
      ? conn
          .prepare(
            'UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ? AND mode = ? AND demo_sid = ? AND archived_at IS NULL',
          )
          .run(nowIso, nowIso, id, workspaceMode, effectiveDemoSid)
      : conn
          .prepare(
            'UPDATE projects SET archived_at = ?, updated_at = ? WHERE id = ? AND mode = ? AND demo_sid IS NULL AND archived_at IS NULL',
          )
          .run(nowIso, nowIso, id, workspaceMode);

  if (Number(result.changes) === 0) return null;
  const row = conn.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown>;
  return mapProjectSummary(row);
}

/**
 * Deletes expired demo-visitor isolated projects and removes their FTS5 entries.
 */
export function cleanupExpiredDemoProjects(
  conn: DatabaseSync,
  maxAgeMs: number = DEMO_SID_TTL_MS,
  nowMs: number = Date.now(),
): number {
  const cutoffIso: string = new Date(nowMs - maxAgeMs).toISOString();
  const expired = conn
    .prepare("SELECT id FROM projects WHERE mode = 'demo' AND demo_sid IS NOT NULL AND updated_at < ?")
    .all(cutoffIso) as Array<{ id: string }>;

  if (expired.length === 0) return 0;

  conn.exec('BEGIN IMMEDIATE');
  try {
    for (const row of expired) {
      clearProjectSearchIndex(conn, row.id, 'demo');
      conn.prepare('DELETE FROM projects WHERE id = ?').run(row.id);
    }
    conn.exec('COMMIT');
  } catch (error: unknown) {
    conn.exec('ROLLBACK');
    throw error;
  }

  return expired.length;
}
