import type { DatabaseSync } from 'node:sqlite';
import type { Workspace } from './domain';

export type SearchEntityType = 'project' | 'clause' | 'proposal' | 'invoice' | 'audit';

export type SearchDocument = {
  entityType: SearchEntityType;
  entityId: string;
  projectId: string;
  mode: 'demo' | 'sandbox';
  title: string;
  body: string;
};

export type SearchResultItem = {
  entityType: SearchEntityType;
  entityId: string;
  projectId: string;
  mode: 'demo' | 'sandbox';
  title: string;
  snippet: string;
  rank: number;
};

export type SearchOptions = {
  mode: 'demo' | 'sandbox';
  projectId?: string;
  entityType?: SearchEntityType;
  limit?: number;
};

const MAX_QUERY_CHARS: number = 120;
const MAX_QUERY_TOKENS: number = 12;
const TOKEN_RE = /[A-Za-z0-9_-]{1,40}/g;

/**
 * Converts arbitrary untrusted user input into a safe FTS5 MATCH expression.
 * Strips FTS5 operators/punctuation and wraps each token in double quotes with prefix matching
 * so syntax errors or query injection cannot trigger SQLite errors.
 */
export function sanitizeFts5Query(rawQuery: string): string {
  const bounded: string = rawQuery.slice(0, MAX_QUERY_CHARS).trim();
  if (!bounded) return '';

  const tokens: string[] = [];
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null = TOKEN_RE.exec(bounded);
  while (match !== null && tokens.length < MAX_QUERY_TOKENS) {
    const clean: string = match[0].replaceAll('"', '').trim();
    if (clean.length > 0) {
      tokens.push(`"${clean}"*`);
    }
    match = TOKEN_RE.exec(bounded);
  }
  return tokens.join(' ');
}

export function indexSearchDocument(conn: DatabaseSync, doc: SearchDocument): void {
  conn
    .prepare(
      'DELETE FROM search_index WHERE entity_type = ? AND entity_id = ? AND project_id = ? AND mode = ?',
    )
    .run(doc.entityType, doc.entityId, doc.projectId, doc.mode);
  conn
    .prepare(
      'INSERT INTO search_index (entity_type, entity_id, project_id, mode, title, body) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run(doc.entityType, doc.entityId, doc.projectId, doc.mode, doc.title, doc.body);
}

export function removeSearchDocument(
  conn: DatabaseSync,
  entityType: SearchEntityType,
  entityId: string,
  projectId: string,
  workspaceMode: 'demo' | 'sandbox',
): void {
  conn
    .prepare(
      'DELETE FROM search_index WHERE entity_type = ? AND entity_id = ? AND project_id = ? AND mode = ?',
    )
    .run(entityType, entityId, projectId, workspaceMode);
}

export function clearProjectSearchIndex(
  conn: DatabaseSync,
  projectId: string,
  workspaceMode: 'demo' | 'sandbox',
): void {
  conn
    .prepare('DELETE FROM search_index WHERE project_id = ? AND mode = ?')
    .run(projectId, workspaceMode);
}

/**
 * Synchronizes a workspace's searchable entities into the native FTS5 table
 * at the application layer (no SQLite triggers).
 */
export function syncWorkspaceSearchIndex(
  conn: DatabaseSync,
  workspace: Workspace,
  projectId: string = 'default',
): void {
  const workspaceMode: 'demo' | 'sandbox' = workspace.mode;
  clearProjectSearchIndex(conn, projectId, workspaceMode);

  const insert = conn.prepare(
    'INSERT INTO search_index (entity_type, entity_id, project_id, mode, title, body) VALUES (?, ?, ?, ?, ?, ?)',
  );

  insert.run(
    'project',
    projectId,
    projectId,
    workspaceMode,
    workspace.agreement.title,
    `${workspace.agreement.clientName} ${workspace.agreement.clientEmail} ${workspace.agreementStatus}`,
  );

  for (const clause of workspace.agreement.clauses) {
    insert.run('clause', clause.id, projectId, workspaceMode, `${clause.id}: ${workspace.agreement.title}`, clause.text);
  }

  for (const proposal of workspace.proposals) {
    const bodyParts: string[] = [proposal.request, ...proposal.deliverables, proposal.status];
    if (proposal.scopeReview) bodyParts.push(proposal.scopeReview.rationale);
    insert.run('proposal', proposal.id, projectId, workspaceMode, `Proposal ${proposal.id}`, bodyParts.join(' '));
  }

  for (const invoice of workspace.invoices) {
    insert.run(
      'invoice',
      invoice.id,
      projectId,
      workspaceMode,
      `Invoice ${invoice.id}`,
      `${invoice.status} due ${invoice.dueDate} proposal ${invoice.proposalId}`,
    );
  }

  const recentAudit = workspace.audit.slice(0, 50);
  for (const entry of recentAudit) {
    insert.run('audit', entry.id, projectId, workspaceMode, entry.title, `${entry.actor}: ${entry.detail}`);
  }
}

export function searchWorkspace(
  conn: DatabaseSync,
  rawQuery: string,
  options: SearchOptions,
): SearchResultItem[] {
  const safeQuery: string = sanitizeFts5Query(rawQuery);
  if (!safeQuery) return [];

  const limit: number = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 20)));
  const conditions: string[] = ['search_index MATCH ?', 'mode = ?'];
  const params: Array<string | number> = [safeQuery, options.mode];

  if (options.projectId) {
    conditions.push('project_id = ?');
    params.push(options.projectId);
  }
  if (options.entityType) {
    conditions.push('entity_type = ?');
    params.push(options.entityType);
  }
  params.push(limit);

  const sql: string = `
    SELECT
      entity_type,
      entity_id,
      project_id,
      mode,
      title,
      snippet(search_index, 5, '[', ']', '...', 18) AS snippet,
      bm25(search_index) AS rank
    FROM search_index
    WHERE ${conditions.join(' AND ')}
    ORDER BY rank ASC
    LIMIT ?
  `;

  const rows = conn.prepare(sql).all(...params) as Array<{
    entity_type: SearchEntityType;
    entity_id: string;
    project_id: string;
    mode: 'demo' | 'sandbox';
    title: string;
    snippet: string;
    rank: number;
  }>;

  return rows.map(row => ({
    entityType: row.entity_type,
    entityId: row.entity_id,
    projectId: row.project_id,
    mode: row.mode,
    title: row.title,
    snippet: row.snippet,
    rank: Number(row.rank),
  }));
}
