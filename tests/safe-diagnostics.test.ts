import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyError, logSafeDiagnostic, type SafeRouteId, type SafeErrorCategory } from '../lib/safe-diagnostics';
import { RequestGuardError } from '../lib/request-guards';

test('classifyError maps errors strictly to fixed categories without reading messages', () => {
  assert.equal(classifyError(new SyntaxError('secret-token-value')), 'json_parse_error');
  assert.equal(classifyError(new RequestGuardError('too large', 413)), 'request_guard_error');
  const sqliteErr = Object.assign(new Error('SQLITE private diagnostic'), { code: 'ERR_SQLITE_ERROR' });
  assert.equal(classifyError(sqliteErr), 'storage_error');
  const sqliteLegacy = Object.assign(new Error('private row'), { code: 'SQLITE_CONSTRAINT' });
  assert.equal(classifyError(sqliteLegacy), 'storage_error');
  assert.equal(classifyError(new Error('https://example.com/?token=secret')), 'unexpected_error');
  assert.equal(classifyError('raw string error'), 'unexpected_error');
});

test('logSafeDiagnostic emits only allowlisted event, route, and category JSON', () => {
  const originalConsoleError = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => { logged.push(args); };
  try {
    logSafeDiagnostic('workspace.post', 'storage_error');
    logSafeDiagnostic('evil.route' as SafeRouteId, 'storage_error');
    logSafeDiagnostic('workspace.get', 'raw_secret' as SafeErrorCategory);
    assert.equal(logged.length, 1);
    assert.equal(logged[0].length, 1);
    assert.deepEqual(JSON.parse(String(logged[0][0])), {
      event: 'nudge_api_error',
      route: 'workspace.post',
      category: 'storage_error',
    });
  } finally {
    console.error = originalConsoleError;
  }
});
