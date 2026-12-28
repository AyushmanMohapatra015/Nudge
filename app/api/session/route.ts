import { NextRequest, NextResponse } from 'next/server';
import { equal, isSecureRequest, sameOrigin, sessionToken, sessionLifetimeSeconds } from '@/lib/auth';
import { apiErrorResponse, type SafeErrorCode } from '@/lib/api-errors';
import { boundedRequestText, ownerLoginWindow, RequestGuardError } from '@/lib/request-guards';
export const runtime = 'nodejs';
function requestGuardCode(status: number): SafeErrorCode {
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 408) return 'REQUEST_TIMEOUT';
  return 'BAD_REQUEST';
}
export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return apiErrorResponse('Cross-site request rejected.', 'FORBIDDEN_ORIGIN', 403);
  const retry = ownerLoginWindow.take();
  if (retry) return apiErrorResponse('Too many login attempts. Try again shortly.', 'RATE_LIMITED', 429, { retryAfter: retry });
  try {
    const data = JSON.parse(await boundedRequestText(request, 4096));
    if (!data || typeof data.token !== 'string' || data.token.length > 1024 || !equal(data.token, process.env.NUDGE_ADMIN_TOKEN || '') || !process.env.NUDGE_ADMIN_TOKEN) return apiErrorResponse('Invalid workspace token.', 'AUTH_REQUIRED', 401);
    const result = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } }); result.cookies.set('nudge_session', sessionToken(), { httpOnly: true, secure: isSecureRequest(request), sameSite: 'strict', path: '/', maxAge: sessionLifetimeSeconds }); return result;
  } catch (e) {
    if (e instanceof RequestGuardError) return apiErrorResponse(e.message, requestGuardCode(e.status), e.status);
    return apiErrorResponse('Check the workspace token configuration.', 'BAD_REQUEST', 400);
  }
}
export async function DELETE(request: NextRequest) {
  if (!sameOrigin(request)) return apiErrorResponse('Cross-site request rejected.', 'FORBIDDEN_ORIGIN', 403);
  const result = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  result.cookies.set('nudge_session', '', { httpOnly: true, secure: isSecureRequest(request), sameSite: 'strict', path: '/', maxAge: 0 });
  return result;
}
