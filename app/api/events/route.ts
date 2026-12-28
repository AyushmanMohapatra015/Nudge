import { NextRequest } from 'next/server';
import { apiErrorResponse } from '@/lib/api-errors';
import { authorized } from '@/lib/auth';
import { clientLinkValid } from '@/lib/client-access';
import {
  formatSseEvent,
  subscribeWorkspaceEvents,
  type WorkspaceVersionEvent,
} from '@/lib/event-bus';
import { clientReadWindow, ownerReadWindow } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
import { mode, readExisting } from '@/lib/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const POLL_INTERVAL_MS: number = 5000;

/**
 * Read-only Server-Sent Events stream for workspace version bumps.
 * Accepts either an authenticated owner OR a validated client token (?token=...).
 * Strictly non-seeding and NEVER leaks private owner fields on client streams.
 */
export function GET(request: NextRequest) {
  const clientToken: string | null = request.nextUrl.searchParams.get('token');
  const isClientRequest: boolean = clientToken !== null && clientToken.length > 0;

  if (isClientRequest) {
    const retry: number = clientReadWindow.take();
    if (retry) {
      return apiErrorResponse('Too many client requests. Try again shortly.', 'RATE_LIMITED', 429, {
        retryAfter: retry,
      });
    }
  } else {
    if (!authorized(request)) {
      return apiErrorResponse('Sign in to the sandbox workspace.', 'AUTH_REQUIRED', 401);
    }
    const retry: number = ownerReadWindow.take();
    if (retry) {
      return apiErrorResponse('Too many workspace reads. Try again shortly.', 'RATE_LIMITED', 429, {
        retryAfter: retry,
      });
    }
  }

  try {
    const existing = readExisting();
    if (!existing) {
      return apiErrorResponse('Workspace is not initialized yet.', 'NOT_FOUND', 404);
    }

    if (isClientRequest && !clientLinkValid(existing, clientToken!)) {
      return apiErrorResponse('Client link is invalid or expired.', 'AUTH_REQUIRED', 401);
    }

    const activeMode: 'demo' | 'sandbox' = mode();
    const audience: 'owner' | 'client' = isClientRequest ? 'client' : 'owner';
    const encoder = new TextEncoder();

    let cleanup: (() => void) | undefined;
    let lastVersion: number = existing.version;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed: boolean = false;
        const safeEnqueue = (chunk: string): void => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            teardown();
          }
        };

        const emitSanitizedVersion = (version: number, projectId: string, updatedAt: string): void => {
          safeEnqueue(
            formatSseEvent('version', {
              audience,
              mode: activeMode,
              projectId,
              version,
              updatedAt,
            }),
          );
        };

        const unsubscribe: () => void = subscribeWorkspaceEvents((event: WorkspaceVersionEvent) => {
          if (event.mode !== activeMode) return;
          if (isClientRequest && event.projectId !== 'default') return;
          if (event.version > lastVersion) {
            lastVersion = event.version;
            emitSanitizedVersion(event.version, event.projectId, event.updatedAt);
          }
        });

        const pollTimer: ReturnType<typeof setInterval> = setInterval(() => {
          if (closed) return;
          try {
            const latest = readExisting();
            if (!latest) return;
            if (isClientRequest && !clientLinkValid(latest, clientToken!)) {
              teardown();
              return;
            }
            if (latest.version > lastVersion) {
              lastVersion = latest.version;
              emitSanitizedVersion(latest.version, 'default', new Date().toISOString());
            } else {
              safeEnqueue(': keepalive\n\n');
            }
          } catch {
            teardown();
          }
        }, POLL_INTERVAL_MS);

        const teardown = (): void => {
          if (closed) return;
          closed = true;
          clearInterval(pollTimer);
          unsubscribe();
          request.signal.removeEventListener('abort', teardown);
          try {
            controller.close();
          } catch {
            // Stream already closed.
          }
        };

        cleanup = teardown;
        request.signal.addEventListener('abort', teardown, { once: true });

        // Initial connected snapshot with strictly sanitized version metadata only.
        emitSanitizedVersion(existing.version, 'default', new Date().toISOString());
      },
      cancel() {
        if (cleanup) cleanup();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error: unknown) {
    logSafeDiagnostic('events.get', classifyError(error));
    return apiErrorResponse(
      'Event stream is unavailable. Refresh the workspace before trying again.',
      'STORAGE_UNAVAILABLE',
      503,
    );
  }
}
