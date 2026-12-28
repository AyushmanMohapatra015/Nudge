import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/api-errors';
import { authorized, sameOrigin } from '@/lib/auth';
import { BRIEF_HEURISTIC_MAX_CHARS, extractBriefHeuristic } from '@/lib/brief-heuristics';
import { boundedRequestText, ownerActionWindow, RequestGuardError } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';

const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const bodySchema = z.object({
  notes: z.string().min(1, 'Paste a client brief or email before extracting.').max(BRIEF_HEURISTIC_MAX_CHARS),
}).strict();

export async function POST(request: NextRequest) {
  if (!sameOrigin(request)) return apiErrorResponse('Cross-site request rejected.', 'FORBIDDEN_ORIGIN', 403);
  if (!authorized(request)) return apiErrorResponse('Sign in to the sandbox workspace.', 'AUTH_REQUIRED', 401);
  const retry = ownerActionWindow.take();
  if (retry) return apiErrorResponse('Too many requests. Try again shortly.', 'RATE_LIMITED', 429, { retryAfter: retry });

  try {
    const text = await boundedRequestText(request, 64_000);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new RequestGuardError('Invalid JSON payload.', 400);
    }
    const { notes } = bodySchema.parse(parsed);
    const result = extractBriefHeuristic(notes);
    return NextResponse.json(result, { headers: responseHeaders });
  } catch (error) {
    if (error instanceof RequestGuardError) {
      return apiErrorResponse(error.message, error.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', error.status);
    }
    if (error instanceof z.ZodError) {
      return apiErrorResponse(error.issues[0]?.message || 'Invalid brief payload.', 'VALIDATION_ERROR', 400);
    }
    logSafeDiagnostic('zero-ai-assist.post', classifyError(error));
    return apiErrorResponse('Could not extract brief fields locally.', 'BAD_REQUEST', 400);
  }
}
