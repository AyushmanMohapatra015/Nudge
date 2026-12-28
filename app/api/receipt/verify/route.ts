import { NextRequest, NextResponse } from 'next/server';
import { authorized, sameOrigin } from '@/lib/auth';
import type { Workspace } from '@/lib/domain';
import { submittedReceiptSchema, verifySubmittedReceipt } from '@/lib/receipt-export';
import { boundedRequestText, ownerActionWindow, RequestGuardError } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import { db, mode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_RECEIPT_VERIFY_BYTES = 262144;
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function existingWorkspace(): Workspace | null {
  const row = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get(mode()) as { body: string } | undefined;
  return row ? (JSON.parse(row.body) as Workspace) : null;
}

function logVerifyDiagnostic(error: unknown): void {
  logSafeDiagnostic('receipt.verify', classifyError(error));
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
    const text = await boundedRequestText(request, MAX_RECEIPT_VERIFY_BYTES);
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: 'Invalid receipt payload. Supply valid JSON.' }, { status: 400, headers });
    }
    const parsed = submittedReceiptSchema.safeParse(input);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid receipt payload. Review the submitted receipt fields.' },
        { status: 400, headers },
      );
    }
    const state = existingWorkspace();
    if (!state) {
      return NextResponse.json(
        { error: 'Open the workspace before verifying a receipt.' },
        { status: 404, headers },
      );
    }
    return NextResponse.json(verifySubmittedReceipt(state, parsed.data), { status: 200, headers });
  } catch (error) {
    if (error instanceof RequestGuardError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers });
    }
    logVerifyDiagnostic(error);
    return NextResponse.json(
      { error: 'Receipt verification is unavailable. Review the workspace before trying again.' },
      { status: 503, headers },
    );
  }
}
