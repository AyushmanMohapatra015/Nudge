import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { db, mode } from './store';
export const sessionLifetimeSeconds = 8 * 60 * 60;
export const DEMO_SID_COOKIE = 'nudge_demo_sid';
export const demoSidLifetimeSeconds = 7 * 24 * 60 * 60;
const ephemeralDemoSecret: string = randomBytes(32).toString('hex');
function signingSecret() {
  const secret = process.env.NUDGE_ADMIN_TOKEN;
  if (!secret || secret.length < 24 || secret.length > 1024) throw new Error('Set NUDGE_ADMIN_TOKEN to a random value of 24 to 1024 characters before using sandbox mode.');
  return secret;
}
function demoSidSecret(): string {
  const envSecret = process.env.NUDGE_ADMIN_TOKEN;
  return envSecret && envSecret.length >= 24 && envSecret.length <= 1024 ? envSecret : ephemeralDemoSecret;
}
function signSession(payload: string) { return createHmac('sha256', signingSecret()).update(`nudge-owner-session:${payload}`).digest('hex'); }
function signDemoSid(payload: string): string { return createHmac('sha256', demoSidSecret()).update(`nudge-demo-sid:${payload}`).digest('hex'); }
export function sessionToken(now = Date.now()) {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid session issuance time.');
  const payload = `v2.${now}.${randomBytes(16).toString('hex')}`;
  return `${payload}.${signSession(payload)}`;
}
export function extractSessionId(token: string): string | null {
  const match = /^v2\.(0|[1-9]\d{0,15})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
  return match ? match[2] : null;
}
export function validSession(token: string, now = Date.now()) {
  try {
    if (token.length > 160 || !Number.isSafeInteger(now) || now < 0) return false;
    const match = /^v2\.(0|[1-9]\d{0,15})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
    if (!match) return false;
    const issuedAt = Number(match[1]), age = now - issuedAt;
    if (!Number.isSafeInteger(issuedAt) || age < 0 || age >= sessionLifetimeSeconds * 1000) return false;
    return equal(match[3], signSession(`v2.${match[1]}.${match[2]}`));
  } catch { return false; }
}
export function createServerSession(options: { label?: string; projectId?: string | null; now?: number } = {}): { id: string; token: string; expiresAt: string } {
  const now: number = options.now ?? Date.now();
  const token: string = sessionToken(now);
  const id: string = extractSessionId(token)!;
  const createdAt: string = new Date(now).toISOString();
  const expiresAt: string = new Date(now + sessionLifetimeSeconds * 1000).toISOString();
  db()
    .prepare(
      'INSERT INTO sessions (id, mode, project_id, created_at, expires_at, revoked_at, last_seen_at, label) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
    )
    .run(id, mode(), options.projectId ?? null, createdAt, expiresAt, createdAt, options.label ?? null);
  return { id, token, expiresAt };
}
export function revokeServerSession(sessionIdOrToken: string, now = Date.now()): boolean {
  const id: string = extractSessionId(sessionIdOrToken) ?? sessionIdOrToken;
  const revokedAt: string = new Date(now).toISOString();
  const result = db()
    .prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .run(revokedAt, id);
  return Number(result.changes) > 0;
}
// Checks server-side revocation in SQLite when a matching session row exists;
// preserves stateless HMAC fallback for legacy tokens without a sessions row.
export function isServerSessionActive(token: string, now = Date.now()): boolean {
  if (!validSession(token, now)) return false;
  const id: string | null = extractSessionId(token);
  if (!id) return false;
  try {
    const row = db()
      .prepare('SELECT revoked_at, expires_at FROM sessions WHERE id = ?')
      .get(id) as { revoked_at: string | null; expires_at: string } | undefined;
    if (!row) return true;
    if (row.revoked_at !== null) return false;
    const expiryMs: number = Date.parse(row.expires_at);
    return Number.isFinite(expiryMs) && expiryMs > now;
  } catch {
    return true;
  }
}
export function createDemoSidCookieValue(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid demo session issuance time.');
  const sid: string = randomBytes(16).toString('hex');
  const payload: string = `d1.${now}.${sid}`;
  return `${payload}.${signDemoSid(payload)}`;
}
export function verifyDemoSidCookieValue(value: string, now = Date.now()): string | null {
  try {
    if (!value || value.length > 160 || !Number.isSafeInteger(now) || now < 0) return null;
    const match = /^d1\.(0|[1-9]\d{0,15})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(value);
    if (!match) return null;
    const issuedAt: number = Number(match[1]);
    const age: number = now - issuedAt;
    if (!Number.isSafeInteger(issuedAt) || age < 0 || age >= demoSidLifetimeSeconds * 1000) return null;
    return equal(match[3], signDemoSid(`d1.${match[1]}.${match[2]}`)) ? match[2] : null;
  } catch {
    return null;
  }
}
export function equal(a: string, b: string) { const left = Buffer.from(a), right = Buffer.from(b); return left.length === right.length && timingSafeEqual(left, right); }
export function authorized(request: NextRequest) {
  if (mode() === 'demo') return true;
  try { return isServerSessionActive(request.cookies.get('nudge_session')?.value || ''); } catch { return false; }
}
export function sameOrigin(request: NextRequest) {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  // Next may normalize nextUrl to localhost while the browser uses 127.0.0.1.
  // Compare the browser's origin to the actual HTTP Host, including its port.
  let matches = !origin;
  if (origin) { try { const parsed = new URL(origin); matches = ['http:', 'https:'].includes(parsed.protocol) && parsed.host === request.headers.get('host'); } catch { return false; } }
  return matches && (!fetchSite || ['same-origin', 'none'].includes(fetchSite));
}
// Only trust x-forwarded-proto for setting cookie Secure flags behind a reverse proxy; never for origin/CSRF checks.
export function isSecureRequest(request: NextRequest): boolean {
  const forwarded = request.headers.get('x-forwarded-proto');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim().toLowerCase();
    if (first === 'https') return true;
    if (first === 'http') return false;
  }
  return request.nextUrl.protocol === 'https:';
}
