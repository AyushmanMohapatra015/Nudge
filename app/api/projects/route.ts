import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse, type SafeErrorCode } from '@/lib/api-errors';
import {
  authorized,
  createDemoSidCookieValue,
  DEMO_SID_COOKIE,
  demoSidLifetimeSeconds,
  isSecureRequest,
  sameOrigin,
  verifyDemoSidCookieValue,
} from '@/lib/auth';
import {
  archiveProject,
  createProject,
  getProject,
  listProjects,
} from '@/lib/projects';
import {
  boundedRequestText,
  ownerActionWindow,
  ownerReadWindow,
  RequestGuardError,
} from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import { db, mode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_PROJECT_BODY_BYTES: number = 65536;

const baseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const projectActionSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('create'),
      title: z.string().trim().min(3).max(120),
    })
    .strict(),
  z
    .object({
      action: z.literal('switch'),
      projectId: z.string().trim().min(1).max(128),
    })
    .strict(),
  z
    .object({
      action: z.literal('archive'),
      projectId: z.string().trim().min(1).max(128),
    })
    .strict(),
]);

function guardErrorCode(status: number): SafeErrorCode {
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 408) return 'REQUEST_TIMEOUT';
  return 'BAD_REQUEST';
}

function resolveDemoSid(request: NextRequest, activeMode: 'demo' | 'sandbox'): string | null {
  if (activeMode !== 'demo') return null;
  const rawCookie: string = request.cookies.get(DEMO_SID_COOKIE)?.value ?? '';
  return rawCookie ? verifyDemoSidCookieValue(rawCookie) : null;
}

/**
 * Non-seeding owner-authenticated project listing.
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

  const includeArchived: boolean = request.nextUrl.searchParams.get('includeArchived') === '1';
  const activeMode: 'demo' | 'sandbox' = mode();

  try {
    const demoSid: string | null = resolveDemoSid(request, activeMode);
    const projects = listProjects(db(), activeMode, { demoSid, includeArchived });
    return NextResponse.json(
      { mode: activeMode, projects, stateSource: 'local-records' as const },
      { status: 200, headers: baseHeaders },
    );
  } catch (error: unknown) {
    logSafeDiagnostic('projects.get', classifyError(error));
    return apiErrorResponse(
      'Projects are unavailable. Review the workspace before trying again.',
      'STORAGE_UNAVAILABLE',
      503,
    );
  }
}

/**
 * Owner-authenticated, same-origin project create/switch/archive endpoint.
 */
export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return apiErrorResponse('Sign in to the sandbox workspace.', 'AUTH_REQUIRED', 401);
  }
  if (!sameOrigin(request)) {
    return apiErrorResponse('Cross-site request rejected.', 'FORBIDDEN_ORIGIN', 403);
  }
  const retry: number = ownerActionWindow.take();
  if (retry) {
    return apiErrorResponse('Too many workspace actions. Try again shortly.', 'RATE_LIMITED', 429, {
      retryAfter: retry,
    });
  }

  let rawText: string;
  try {
    rawText = await boundedRequestText(request, MAX_PROJECT_BODY_BYTES);
  } catch (error: unknown) {
    if (error instanceof RequestGuardError) {
      return apiErrorResponse(error.message, guardErrorCode(error.status), error.status);
    }
    return apiErrorResponse('Invalid project request.', 'BAD_REQUEST', 400);
  }

  let input: unknown;
  try {
    input = JSON.parse(rawText);
  } catch {
    return apiErrorResponse('Invalid project request. Supply valid JSON.', 'BAD_REQUEST', 400);
  }

  const parsed = projectActionSchema.safeParse(input);
  if (!parsed.success) {
    return apiErrorResponse('Invalid project request. Review the submitted fields.', 'VALIDATION_ERROR', 400);
  }

  const activeMode: 'demo' | 'sandbox' = mode();
  let demoSid: string | null = resolveDemoSid(request, activeMode);
  let newDemoCookieValue: string | null = null;

  try {
    if (parsed.data.action === 'create') {
      if (activeMode === 'demo' && demoSid === null) {
        newDemoCookieValue = createDemoSidCookieValue();
        demoSid = verifyDemoSidCookieValue(newDemoCookieValue);
      }
      const created = createProject(db(), {
        mode: activeMode,
        title: parsed.data.title,
        demoSid,
      });
      const response = NextResponse.json(
        {
          ok: true,
          project: {
            id: created.id,
            mode: created.mode,
            slug: created.slug,
            title: created.title,
            version: created.version,
            archivedAt: created.archivedAt,
            createdAt: created.createdAt,
            updatedAt: created.updatedAt,
            isLegacyDefault: created.isLegacyDefault,
          },
        },
        { status: 201, headers: baseHeaders },
      );
      if (newDemoCookieValue) {
        response.cookies.set(DEMO_SID_COOKIE, newDemoCookieValue, {
          httpOnly: true,
          secure: isSecureRequest(request),
          sameSite: 'strict',
          path: '/',
          maxAge: demoSidLifetimeSeconds,
        });
      }
      return response;
    }

    if (parsed.data.action === 'switch') {
      const target = getProject(db(), parsed.data.projectId, activeMode, demoSid);
      if (!target || target.archivedAt !== null) {
        return apiErrorResponse('Project not found.', 'NOT_FOUND', 404);
      }
      return NextResponse.json(
        {
          ok: true,
          activeProjectId: target.id,
          project: {
            id: target.id,
            mode: target.mode,
            slug: target.slug,
            title: target.title,
            version: target.version,
            archivedAt: target.archivedAt,
            createdAt: target.createdAt,
            updatedAt: target.updatedAt,
            isLegacyDefault: target.isLegacyDefault,
          },
        },
        { status: 200, headers: baseHeaders },
      );
    }

    if (parsed.data.projectId === 'default') {
      return apiErrorResponse('The primary default workspace cannot be archived.', 'VALIDATION_ERROR', 400);
    }
    const archived = archiveProject(db(), parsed.data.projectId, activeMode, demoSid);
    if (!archived) {
      return apiErrorResponse('Project not found or already archived.', 'NOT_FOUND', 404);
    }
    return NextResponse.json({ ok: true, project: archived }, { status: 200, headers: baseHeaders });
  } catch (error: unknown) {
    logSafeDiagnostic('projects.post', classifyError(error));
    return apiErrorResponse(
      'Project operation is unavailable. Review the workspace before trying again.',
      'STORAGE_UNAVAILABLE',
      503,
    );
  }
}
