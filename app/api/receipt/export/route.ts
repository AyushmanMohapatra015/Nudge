import { NextRequest, NextResponse } from 'next/server';
import { authorized } from '@/lib/auth';
import type { Workspace } from '@/lib/domain';
import { ownerAcceptanceReceipt, receiptCsvLedger } from '@/lib/receipt-export';
import { ownerReadWindow } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import { db, mode } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const baseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function existingWorkspace(): Workspace | null {
  const row = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get(mode()) as { body: string } | undefined;
  return row ? (JSON.parse(row.body) as Workspace) : null;
}

function logExportDiagnostic(error: unknown): void {
  logSafeDiagnostic('receipt.export', classifyError(error));
}

export function GET(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Sign in to the sandbox workspace.' }, { status: 401, headers: baseHeaders });
  }
  const retry = ownerReadWindow.take();
  if (retry) {
    return NextResponse.json(
      { error: 'Too many workspace reads. Try again shortly.' },
      { status: 429, headers: { ...baseHeaders, 'Retry-After': String(retry) } },
    );
  }
  const format = request.nextUrl.searchParams.get('format');
  if (format !== 'json' && format !== 'csv') {
    return NextResponse.json(
      { error: 'Unsupported export format. Specify format=json or format=csv.' },
      { status: 400, headers: baseHeaders },
    );
  }
  try {
    const workspace = existingWorkspace();
    if (!workspace) {
      return NextResponse.json(
        { error: 'Open the workspace before exporting a receipt.' },
        { status: 404, headers: baseHeaders },
      );
    }
    const safeMode = workspace.mode === 'sandbox' ? 'sandbox' : 'demo';
    if (format === 'json') {
      const body = `${JSON.stringify(ownerAcceptanceReceipt(workspace), null, 2)}\n`;
      return new NextResponse(body, {
        status: 200,
        headers: {
          ...baseHeaders,
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="nudge-receipt-${safeMode}.json"`,
        },
      });
    }
    const csv = receiptCsvLedger(workspace);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="nudge-ledger-${safeMode}.csv"`,
      },
    });
  } catch (error) {
    logExportDiagnostic(error);
    return NextResponse.json(
      { error: 'Receipt export is unavailable. Review the workspace before trying again.' },
      { status: 503, headers: baseHeaders },
    );
  }
}
