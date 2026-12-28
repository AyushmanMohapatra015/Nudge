import { NextRequest, NextResponse } from 'next/server';
import { clientAcceptanceReceipt } from '@/lib/acceptance-receipt';
import { clientLinkValid } from '@/lib/client-access';
import { clientReadWindow } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import { read } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

const baseHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function logClientReceiptDiagnostic(error: unknown): void {
  logSafeDiagnostic('client.receipt', classifyError(error));
}

export async function GET(_request: NextRequest, context: Context) {
  const retry = clientReadWindow.take();
  if (retry) {
    return NextResponse.json(
      { error: 'Too many client requests. Try again shortly.' },
      { status: 429, headers: { ...baseHeaders, 'Retry-After': String(retry) } },
    );
  }
  try {
    const workspace = read();
    if (!clientLinkValid(workspace, (await context.params).token)) {
      return NextResponse.json({ error: 'Client link not found.' }, { status: 404, headers: baseHeaders });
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
    return NextResponse.json(
      { error: 'Client acceptance receipt is unavailable. Try again shortly.' },
      { status: 503, headers: baseHeaders },
    );
  }
}
