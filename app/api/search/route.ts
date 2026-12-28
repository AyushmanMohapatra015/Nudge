import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/api-errors';
import { authorized } from '@/lib/auth';
import { ownerReadWindow } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import {
  sanitizeFts5Query,
  searchWorkspace,
  type SearchEntityType,
} from '@/lib/search-index';
import { db, mode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const VALID_ENTITY_TYPES = new Set<SearchEntityType>([
  'project',
  'clause',
  'proposal',
  'invoice',
  'audit',
]);

/**
 * Owner-authenticated, non-seeding, parameterized FTS5 search endpoint.
 */
export function GET(request: NextRequest) {
  if (!authorized(request)) {
    return apiErrorResponse('Sign in to the sandbox workspace.', 'AUTH_REQUIRED', 401);
  }
  const retry: number = ownerReadWindow.take();
  if (retry) {
    return apiErrorResponse('Too many workspace reads. Try again shortly.', 'RATE_LIMITED', 429, {
      retryAfter: retry,
    });
  }

  const rawQuery: string = request.nextUrl.searchParams.get('q') ?? '';
  const projectIdParam: string | null = request.nextUrl.searchParams.get('projectId');
  const entityTypeParam: string | null = request.nextUrl.searchParams.get('type');
  const limitParam: string | null = request.nextUrl.searchParams.get('limit');

  if (entityTypeParam !== null && !VALID_ENTITY_TYPES.has(entityTypeParam as SearchEntityType)) {
    return apiErrorResponse(
      'Invalid search entity type. Use project, clause, proposal, invoice, or audit.',
      'VALIDATION_ERROR',
      400,
    );
  }

  let limit: number = 20;
  if (limitParam !== null && limitParam !== '') {
    const parsedLimit: number = Number(limitParam);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
      return apiErrorResponse('Search limit must be an integer between 1 and 50.', 'VALIDATION_ERROR', 400);
    }
    limit = parsedLimit;
  }

  try {
    const sanitizedQuery: string = sanitizeFts5Query(rawQuery);
    if (!sanitizedQuery) {
      return NextResponse.json(
        { query: rawQuery, sanitizedQuery: '', results: [], mode: mode(), stateSource: 'local-records' as const },
        { status: 200, headers },
      );
    }

    const results = searchWorkspace(db(), rawQuery, {
      mode: mode(),
      projectId: projectIdParam && projectIdParam.trim() ? projectIdParam.trim() : undefined,
      entityType: entityTypeParam ? (entityTypeParam as SearchEntityType) : undefined,
      limit,
    });

    return NextResponse.json(
      { query: rawQuery, sanitizedQuery, results, mode: mode(), stateSource: 'local-records' as const },
      { status: 200, headers },
    );
  } catch (error: unknown) {
    logSafeDiagnostic('search.get', classifyError(error));
    return apiErrorResponse(
      'Workspace search is unavailable. Review the workspace before trying again.',
      'STORAGE_UNAVAILABLE',
      503,
    );
  }
}
