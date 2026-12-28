import { NextRequest, NextResponse } from 'next/server';
import type { Workspace } from '@/lib/domain';
import { clientAcceptanceReceipt } from '@/lib/acceptance-receipt';
import { apiErrorResponse } from '@/lib/api-errors';
import { clientLinkValid } from '@/lib/client-access';
import { clientReadWindow } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import { db, mode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

const baseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function existingWorkspace(): Workspace | null {
  const row = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get(mode()) as { body: string } | undefined;
  return row ? (JSON.parse(row.body) as Workspace) : null;
}

function logClientReceiptDiagnostic(error: unknown): void {
  logSafeDiagnostic('client.receipt', classifyError(error));
}

export async function GET(_request: NextRequest, context: Context) {
  const retry = clientReadWindow.take();
  if (retry) {
    return apiErrorResponse('Too many client requests. Try again shortly.', 'RATE_LIMITED', 429, { retryAfter: retry });
  }
  try {
    const workspace = existingWorkspace();
    if (!workspace || !clientLinkValid(workspace, (await context.params).token)) {
      return apiErrorResponse('Client link not found.', 'NOT_FOUND', 404);
    }
    const body = `${JSON.stringify(clientAcceptanceReceipt(workspace), null, 2)}\n`;
    return new NextResponse(body, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="nudge-acceptance-receipt.json"',
      },
    });
  } catch (error) {
    logClientReceiptDiagnostic(error);
    return apiErrorResponse('Client acceptance receipt is unavailable. Try again shortly.', 'STORAGE_UNAVAILABLE', 503);
  }
}
