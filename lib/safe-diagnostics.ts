export type SafeRouteId =
  | 'workspace.get'
  | 'workspace.post'
  | 'client.get'
  | 'client.post'
  | 'analytics.get'
  | 'delivery-plan.get'
  | 'delivery-plan.post'
  | 'paypal.webhook'
  | 'receipt.export'
  | 'receipt.verify'
  | 'client.receipt'
  | 'collections.get'
  | 'collections.post'
  | 'receipt.dossier.get'
  | 'receipt.dossier.post'
  | 'search.get'
  | 'events.get'
  | 'projects.get'
  | 'projects.post'
  | 'zero-ai-assist.post';

export type SafeErrorCategory =
  | 'storage_error'
  | 'json_parse_error'
  | 'request_guard_error'
  | 'validation_error'
  | 'lock_cleanup_error'
  | 'unexpected_error';

const ALLOWED_ROUTES = new Set<SafeRouteId>([
  'workspace.get',
  'workspace.post',
  'client.get',
  'client.post',
  'analytics.get',
  'delivery-plan.get',
  'delivery-plan.post',
  'paypal.webhook',
  'receipt.export',
  'receipt.verify',
  'client.receipt',
  'collections.get',
  'collections.post',
  'receipt.dossier.get',
  'receipt.dossier.post',
  'search.get',
  'events.get',
  'projects.get',
  'projects.post',
  'zero-ai-assist.post',
]);

const ALLOWED_CATEGORIES = new Set<SafeErrorCategory>([
  'storage_error',
  'json_parse_error',
  'request_guard_error',
  'validation_error',
  'lock_cleanup_error',
  'unexpected_error',
]);

export function classifyError(error: unknown): SafeErrorCategory {
  if (error instanceof SyntaxError) return 'json_parse_error';
  if (error && typeof error === 'object') {
    const name = 'constructor' in error && error.constructor ? error.constructor.name : '';
    if (name === 'RequestGuardError') return 'request_guard_error';
    if (name === 'ZodError') return 'validation_error';
    const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
    if (code.startsWith('SQLITE_') || code === 'ERR_SQLITE_ERROR') return 'storage_error';
  }
  return 'unexpected_error';
}

export function logSafeDiagnostic(route: SafeRouteId, category: SafeErrorCategory): void {
  if (!ALLOWED_ROUTES.has(route) || !ALLOWED_CATEGORIES.has(category)) return;
  console.error(JSON.stringify({ event: 'nudge_api_error', route, category }));
}
