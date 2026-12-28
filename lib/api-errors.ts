import { NextResponse } from 'next/server';

export type SafeErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN_ORIGIN'
  | 'VERSION_CONFLICT'
  | 'LEASE_ACTIVE'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'PAYLOAD_TOO_LARGE'
  | 'REQUEST_TIMEOUT'
  | 'STORAGE_UNAVAILABLE'
  | 'BAD_REQUEST';

export type ApiErrorOptions = {
  retryAfter?: number;
  currentVersion?: number;
  headers?: Record<string, string>;
};

export function apiErrorResponse(
  error: string,
  errorCode: SafeErrorCode,
  status: number,
  options?: ApiErrorOptions,
): NextResponse {
  const body: {
    error: string;
    errorCode: SafeErrorCode;
    retryAfter?: number;
    currentVersion?: number;
  } = {
    error,
    errorCode,
    ...(options?.retryAfter !== undefined ? { retryAfter: options.retryAfter } : {}),
    ...(options?.currentVersion !== undefined ? { currentVersion: options.currentVersion } : {}),
  };
  const headers: Record<string, string> = {
    ...options?.headers,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...(options?.retryAfter !== undefined ? { 'Retry-After': String(options.retryAfter) } : {}),
  };
  return NextResponse.json(body, { status, headers });
}
