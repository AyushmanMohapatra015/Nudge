import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authorized, sameOrigin } from '@/lib/auth';
import type { Workspace } from '@/lib/domain';
import {
  collectionsIntelligence,
  CollectionsNotFoundError,
  previewCollectionsReminder,
} from '@/lib/collections-intelligence';
import {
  boundedRequestText,
  ownerActionWindow,
  ownerReadWindow,
  RequestGuardError,
} from '@/lib/request-guards';
import { classifyError } from '@/lib/safe-diagnostics';
import { db, mode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const previewRequestSchema = z
  .object({
    type: z.literal('previewReminderNote'),
    invoiceId: z.string().min(1).max(128),
    tone: z.enum(['gentle', 'firm', 'final']).default('gentle'),
  })
  .strict();

function existingWorkspace(): Workspace | null {
  const row = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get(mode()) as
    | { body: string }
    | undefined;
  return row ? (JSON.parse(row.body) as Workspace) : null;
}

function logCollectionsError(route: 'collections.get' | 'collections.post', error: unknown): void {
  console.error(JSON.stringify({ event: 'nudge_api_error', route, category: classifyError(error) }));
}

export function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Sign in to the sandbox workspace.' }, { status: 401, headers });
  }
  const retry = ownerReadWindow.take();
  if (retry) {
    return NextResponse.json(
      { error: 'Too many workspace reads. Try again shortly.' },
      { status: 429, headers: { ...headers, 'Retry-After': String(retry) } },
    );
  }
  try {
    const workspace = existingWorkspace();
    if (!workspace) {
      return NextResponse.json(
        { error: 'Open the workspace before viewing collections intelligence.' },
        { status: 404, headers },
      );
    }
    return NextResponse.json(
      { ...collectionsIntelligence(workspace), stateSource: 'local-records' as const },
      { status: 200, headers },
    );
  } catch (error) {
    logCollectionsError('collections.get', error);
    return NextResponse.json(
      { error: 'Collections intelligence is unavailable. Review the workspace before trying again.' },
      { status: 503, headers },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Sign in to the sandbox workspace.' }, { status: 401, headers });
  }
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: 'Cross-site request rejected.' }, { status: 403, headers });
  }
  const retry = ownerActionWindow.take();
  if (retry) {
    return NextResponse.json(
      { error: 'Too many workspace actions. Try again shortly.' },
      { status: 429, headers: { ...headers, 'Retry-After': String(retry) } },
    );
  }
  try {
    let rawText: string;
    try {
      rawText = await boundedRequestText(request, 65536);
    } catch (error) {
      if (error instanceof RequestGuardError) {
        return NextResponse.json({ error: error.message }, { status: error.status, headers });
      }
      return NextResponse.json({ error: 'Invalid collections preview request.' }, { status: 400, headers });
    }

    let body: unknown;
    try {
      body = JSON.parse(rawText);
    } catch {
      return NextResponse.json(
        { error: 'Invalid collections preview request. Supply valid JSON.' },
        { status: 400, headers },
      );
    }

    const parsed = previewRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid collections preview request. Review the submitted fields.' },
        { status: 400, headers },
      );
    }

    if (!authorized(request)) {
      return NextResponse.json({ error: 'Sign in to the sandbox workspace.' }, { status: 401, headers });
    }

    const workspace = existingWorkspace();
    if (!workspace) {
      return NextResponse.json(
        { error: 'Open the workspace before previewing a reminder.' },
        { status: 404, headers },
      );
    }

    const preview = previewCollectionsReminder(workspace, parsed.data.invoiceId, parsed.data.tone);
    return NextResponse.json(
      {
        version: workspace.version,
        mode: workspace.mode,
        stateSource: 'local-records' as const,
        ...preview,
      },
      { status: 200, headers },
    );
  } catch (error) {
    if (error instanceof CollectionsNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404, headers });
    }
    logCollectionsError('collections.post', error);
    return NextResponse.json(
      { error: 'Collections reminder preview is unavailable. Review the workspace before trying again.' },
      { status: 503, headers },
    );
  }
}
