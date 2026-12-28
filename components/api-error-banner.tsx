'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, RefreshCw, X } from 'lucide-react';
import type { SafeErrorCode } from '@/lib/api-errors';

export type ApiErrorState = {
  message: string;
  errorCode?: SafeErrorCode;
  status?: number;
  retryAfter?: number;
  currentVersion?: number;
  detail?: string;
};

const SAFE_ERROR_CODES: ReadonlySet<SafeErrorCode> = new Set<SafeErrorCode>([
  'AUTH_REQUIRED',
  'FORBIDDEN_ORIGIN',
  'VERSION_CONFLICT',
  'LEASE_ACTIVE',
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'RATE_LIMITED',
  'PAYLOAD_TOO_LARGE',
  'REQUEST_TIMEOUT',
  'STORAGE_UNAVAILABLE',
  'BAD_REQUEST',
]);

export function isSafeErrorCode(value: unknown): value is SafeErrorCode {
  return typeof value === 'string' && SAFE_ERROR_CODES.has(value as SafeErrorCode);
}

export function inferErrorCodeFromStatus(status?: number): SafeErrorCode | undefined {
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'FORBIDDEN_ORIGIN';
  if (status === 404 || status === 410) return 'NOT_FOUND';
  if (status === 408) return 'REQUEST_TIMEOUT';
  if (status === 409) return 'VERSION_CONFLICT';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'STORAGE_UNAVAILABLE';
  if (status === 400) return 'BAD_REQUEST';
  return undefined;
}

export function parseRetryAfter(headerValue: string | null, bodyValue: unknown): number | undefined {
  if (typeof bodyValue === 'number' && Number.isFinite(bodyValue) && bodyValue > 0) {
    return Math.ceil(bodyValue);
  }
  if (typeof headerValue === 'string' && /^\s*\d+\s*$/.test(headerValue)) {
    const parsed: number = Number.parseInt(headerValue.trim(), 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

export function formatApiErrorMessage(input: {
  errorCode?: SafeErrorCode;
  retryAfter?: number;
  currentVersion?: number;
  serverError?: string;
  fallbackMessage?: string;
}): string {
  const cleanServerError: string =
    typeof input.serverError === 'string' && input.serverError.trim().length > 0 && input.serverError.trim().length <= 320
      ? input.serverError.trim()
      : '';
  const fallback: string = input.fallbackMessage || 'The request could not be completed. Refresh and try again.';

  switch (input.errorCode) {
    case 'VERSION_CONFLICT': {
      const versionNote: string =
        typeof input.currentVersion === 'number' && Number.isSafeInteger(input.currentVersion)
          ? ` (latest version ${input.currentVersion})`
          : '';
      return `Updated in another tab or request${versionNote}. Refresh to keep both changes safe.`;
    }
    case 'RATE_LIMITED': {
      if (typeof input.retryAfter === 'number' && input.retryAfter > 0) {
        const unit: string = input.retryAfter === 1 ? 'second' : 'seconds';
        return `Too many requests right now. Wait ${input.retryAfter} ${unit} before trying again.`;
      }
      return 'Too many requests right now. Wait a moment before trying again.';
    }
    case 'LEASE_ACTIVE':
      return 'Another action is already running on this workspace. Wait for it to finish or review Interrupted action recovery before continuing.';
    case 'AUTH_REQUIRED':
      return cleanServerError || 'Your owner session ended. Sign in again to continue.';
    case 'FORBIDDEN_ORIGIN':
      return 'Cross-site request rejected. Reload Nudge from its active origin and try again.';
    case 'PAYLOAD_TOO_LARGE':
      return 'The submitted payload is too large for this action. Shorten the text or split the update before retrying.';
    case 'REQUEST_TIMEOUT':
      return 'The request timed out before confirmation. Refresh to check the latest saved records before retrying.';
    case 'STORAGE_UNAVAILABLE':
      return cleanServerError || 'Workspace storage is temporarily unavailable. Refresh to check the latest saved records before retrying.';
    case 'VALIDATION_ERROR':
      return cleanServerError || 'Some submitted fields could not be validated. Review your entries and try again.';
    case 'NOT_FOUND':
      return cleanServerError || 'The requested workspace record or link could not be found.';
    case 'BAD_REQUEST':
      return cleanServerError || fallback;
    default:
      return cleanServerError || fallback;
  }
}

export async function parseApiErrorResponse(
  response: Response,
  fallbackMessage: string,
  detail?: string,
): Promise<ApiErrorState> {
  const rawBody: unknown = await response.json().catch(() => null);
  const record: Record<string, unknown> =
    rawBody && typeof rawBody === 'object' ? (rawBody as Record<string, unknown>) : {};
  const errorCode: SafeErrorCode | undefined = isSafeErrorCode(record.errorCode)
    ? record.errorCode
    : inferErrorCodeFromStatus(response.status);
  const retryAfter: number | undefined = parseRetryAfter(
    response.headers.get('retry-after'),
    record.retryAfter,
  );
  const currentVersion: number | undefined =
    typeof record.currentVersion === 'number' && Number.isSafeInteger(record.currentVersion)
      ? record.currentVersion
      : undefined;
  const serverError: string | undefined = typeof record.error === 'string' ? record.error : undefined;

  return {
    message: formatApiErrorMessage({
      errorCode,
      retryAfter,
      currentVersion,
      serverError,
      fallbackMessage,
    }),
    errorCode,
    status: response.status,
    retryAfter,
    currentVersion,
    detail,
  };
}

export type ApiErrorBannerProps = {
  error: ApiErrorState | string;
  onRefresh?: () => void;
  refreshLabel?: string;
  refreshDisabled?: boolean;
  onDismiss?: () => void;
  recoveryHref?: string;
  className?: string;
};

export default function ApiErrorBanner({
  error,
  onRefresh,
  refreshLabel,
  refreshDisabled = false,
  onDismiss,
  recoveryHref,
  className = '',
}: ApiErrorBannerProps) {
  const state: ApiErrorState = typeof error === 'string' ? { message: error } : error;
  const initialRetryAfter: number =
    typeof state.retryAfter === 'number' && Number.isFinite(state.retryAfter) && state.retryAfter > 0
      ? Math.ceil(state.retryAfter)
      : 0;
  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialRetryAfter);

  useEffect(() => {
    setRemainingSeconds(initialRetryAfter);
    if (initialRetryAfter <= 0) return;
    const timer = setInterval(() => {
      setRemainingSeconds(prev => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [initialRetryAfter]);

  const effectiveRefreshLabel: string =
    refreshLabel || (state.errorCode === 'VERSION_CONFLICT' ? 'Refresh now' : 'Try again');

  return (
    <div
      className={`error-banner api-error-banner${className ? ` ${className}` : ''}`}
      role="alert"
      data-error-code={state.errorCode ?? 'UNKNOWN'}
    >
      <AlertCircle size={18} aria-hidden="true" />
      <div className="api-error-body">
        <p className="api-error-message">{state.message}</p>
        {state.detail && <p className="api-error-detail">{state.detail}</p>}
        {remainingSeconds > 0 && (
          <p className="api-error-detail" data-testid="api-error-countdown" aria-live="polite">
            Retry available in {remainingSeconds}s
          </p>
        )}
      </div>
      <div className="api-error-actions">
        {state.errorCode === 'LEASE_ACTIVE' && recoveryHref && (
          <a className="btn" href={recoveryHref}>
            Check recovery
          </a>
        )}
        {onRefresh && (
          <button
            type="button"
            className="btn"
            aria-disabled={refreshDisabled}
            disabled={refreshDisabled}
            onClick={onRefresh}
          >
            <RefreshCw size={14} aria-hidden="true" />
            {effectiveRefreshLabel}
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            className="api-error-dismiss"
            aria-label="Dismiss error"
            onClick={onDismiss}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}
