import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ownerAcceptanceReceipt } from '@/lib/acceptance-receipt';
import {
  acceptanceChainEntrySchema,
  buildAcceptanceDossier,
  diffAcceptanceReceipts,
  renderPrintableAcceptanceHtml,
  verifyAcceptanceChain,
} from '@/lib/acceptance-dossier';
import { authorized, sameOrigin } from '@/lib/auth';
import type { Workspace } from '@/lib/domain';
import { submittedReceiptSchema } from '@/lib/receipt-export';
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

const MAX_DOSSIER_POST_BYTES = 262144;
const HTML_CSP = "default-src 'none'; style-src 'unsafe-inline'";

const baseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

const dossierPostSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('diff'),
      baseReceipt: submittedReceiptSchema,
      targetReceipt: submittedReceiptSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('verifyChain'),
      entries: z.array(acceptanceChainEntrySchema).max(1000),
      compareToLive: z.boolean().optional(),
    })
    .strict(),
]);

function existingWorkspace(): Workspace | null {
  const row = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get(mode()) as
    | { body: string }
    | undefined;
  return row ? (JSON.parse(row.body) as Workspace) : null;
}

function logDossierDiagnostic(
  route: 'receipt.dossier.get' | 'receipt.dossier.post',
  error: unknown,
): void {
  console.error(
    JSON.stringify({ event: 'nudge_api_error', route, category: classifyError(error) }),
  );
}

export function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: 'Sign in to the sandbox workspace.' },
      { status: 401, headers: baseHeaders },
    );
  }
  const retry = ownerReadWindow.take();
  if (retry) {
    return NextResponse.json(
      { error: 'Too many workspace reads. Try again shortly.' },
      { status: 429, headers: { ...baseHeaders, 'Retry-After': String(retry) } },
    );
  }

  const audience = request.nextUrl.searchParams.get('audience') ?? 'owner';
  const format = request.nextUrl.searchParams.get('format') ?? 'json';
  const download = request.nextUrl.searchParams.get('download');

  if (audience !== 'owner' && audience !== 'client') {
    return NextResponse.json(
      { error: 'Invalid audience. Specify audience=owner or audience=client.' },
      { status: 400, headers: baseHeaders },
    );
  }
  if (format !== 'json' && format !== 'html') {
    return NextResponse.json(
      { error: 'Invalid format. Specify format=json or format=html.' },
      { status: 400, headers: baseHeaders },
    );
  }

  try {
    const workspace = existingWorkspace();
    if (!workspace) {
      return NextResponse.json(
        { error: 'Open the workspace before generating an acceptance dossier.' },
        { status: 404, headers: baseHeaders },
      );
    }

    const dossier = buildAcceptanceDossier(workspace, audience);
    if (format === 'json') {
      return NextResponse.json(dossier, { status: 200, headers: baseHeaders });
    }

    const html = renderPrintableAcceptanceHtml(dossier);
    const safeMode = workspace.mode === 'sandbox' ? 'sandbox' : 'demo';
    return new NextResponse(html, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': HTML_CSP,
        ...(download === '1'
          ? { 'Content-Disposition': `attachment; filename="nudge-dossier-${safeMode}.html"` }
          : {}),
      },
    });
  } catch (error) {
    logDossierDiagnostic('receipt.dossier.get', error);
    return NextResponse.json(
      { error: 'Acceptance dossier is unavailable. Review the workspace before trying again.' },
      { status: 503, headers: baseHeaders },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json(
      { error: 'Sign in to the sandbox workspace.' },
      { status: 401, headers: baseHeaders },
    );
  }
  if (!sameOrigin(request)) {
    return NextResponse.json(
      { error: 'Cross-site request rejected.' },
      { status: 403, headers: baseHeaders },
    );
  }
  const retry = ownerActionWindow.take();
  if (retry) {
    return NextResponse.json(
      { error: 'Too many workspace actions. Try again shortly.' },
      { status: 429, headers: { ...baseHeaders, 'Retry-After': String(retry) } },
    );
  }

  try {
    const text = await boundedRequestText(request, MAX_DOSSIER_POST_BYTES);
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      return NextResponse.json(
        { error: 'Invalid dossier request. Supply valid JSON.' },
        { status: 400, headers: baseHeaders },
      );
    }

    const parsed = dossierPostSchema.safeParse(input);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid dossier request. Review the submitted fields.' },
        { status: 400, headers: baseHeaders },
      );
    }

    if (parsed.data.type === 'diff') {
      if (parsed.data.targetReceipt) {
        return NextResponse.json(
          diffAcceptanceReceipts(parsed.data.baseReceipt, parsed.data.targetReceipt),
          { status: 200, headers: baseHeaders },
        );
      }
      const state = existingWorkspace();
      if (!state) {
        return NextResponse.json(
          { error: 'Open the workspace before comparing against live records.' },
          { status: 404, headers: baseHeaders },
        );
      }
      return NextResponse.json(
        diffAcceptanceReceipts(parsed.data.baseReceipt, ownerAcceptanceReceipt(state)),
        { status: 200, headers: baseHeaders },
      );
    }

    if (parsed.data.compareToLive) {
      const state = existingWorkspace();
      if (!state) {
        return NextResponse.json(
          { error: 'Open the workspace before comparing a chain against live records.' },
          { status: 404, headers: baseHeaders },
        );
      }
      return NextResponse.json(verifyAcceptanceChain(parsed.data.entries, state), {
        status: 200,
        headers: baseHeaders,
      });
    }

    return NextResponse.json(verifyAcceptanceChain(parsed.data.entries), {
      status: 200,
      headers: baseHeaders,
    });
  } catch (error) {
    if (error instanceof RequestGuardError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.status, headers: baseHeaders },
      );
    }
    logDossierDiagnostic('receipt.dossier.post', error);
    return NextResponse.json(
      { error: 'Dossier operation is unavailable. Review the workspace before trying again.' },
      { status: 503, headers: baseHeaders },
    );
  }
}
