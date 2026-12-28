import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { analyzeScopeHints, SCOPE_HINT_DISCLAIMER } from '../lib/scope-hints';
import type { Agreement } from '../lib/domain';
import { POST } from '../app/api/workspace/route';
import { db, read, mutate, seed } from '../lib/store';
import { sessionToken } from '../lib/auth';

const sampleAgreement: Agreement = {
  title: 'Marketing website',
  clientName: 'Fictional client',
  clientEmail: 'fictional@example.com',
  amountCents: 250000,
  clauses: [
    { id: 'S1', text: 'Five responsive marketing pages and a contact form are included.' },
    { id: 'S2', text: 'Built-in appointment booking and payment checkout are excluded.' },
    { id: 'S3', text: 'Up to two minor revision rounds are included before launch.' },
  ],
};

test('analyzeScopeHints identifies excluded-cue clause match as additional with transparent provenance', () => {
  const result = analyzeScopeHints('Please build an appointment booking system with checkout.', sampleAgreement);
  assert.equal(result.advisoryOnly, true);
  assert.equal(result.disclaimer, SCOPE_HINT_DISCLAIMER);
  assert.equal(result.suggestedClassification, 'additional');
  assert.equal(result.hasConflictingSignals, false);
  assert.equal(result.confidence, 'high');
  assert.deepEqual(result.matchedClauses.map(c => c.id), ['S2']);
  assert.equal(result.matchedClauses[0].cue, 'excluded');
  assert.ok(result.matchedClauses[0].matchedTerms.includes('booking'));
});

test('analyzeScopeHints identifies included-cue clause match as included', () => {
  const result = analyzeScopeHints('Update the responsive marketing pages and contact form layout.', sampleAgreement);
  assert.equal(result.advisoryOnly, true);
  assert.equal(result.suggestedClassification, 'included');
  assert.equal(result.hasConflictingSignals, false);
  assert.equal(result.confidence, 'high');
  assert.deepEqual(result.matchedClauses.map(c => c.id), ['S1']);
  assert.equal(result.matchedClauses[0].cue, 'included');
});

test('analyzeScopeHints forces ambiguous when signals conflict across clauses or when zero clauses match', () => {
  const conflict = analyzeScopeHints('Update the contact form and add appointment booking.', sampleAgreement);
  assert.equal(conflict.hasConflictingSignals, true);
  assert.equal(conflict.suggestedClassification, 'ambiguous');
  assert.equal(conflict.confidence, 'low');
  assert.deepEqual(conflict.matchedClauses.map(c => c.id), ['S1', 'S2']);

  const none = analyzeScopeHints('Provide Spanish legal compliance translation for terms.', sampleAgreement);
  assert.equal(none.hasConflictingSignals, false);
  assert.equal(none.suggestedClassification, 'ambiguous');
  assert.equal(none.confidence, 'low');
  assert.deepEqual(none.matchedClauses, []);
});

test('POST /api/workspace previewScopeHints enforces auth/origin, never mutates state, and works with NUDGE_AI_ENABLED=false', async () => {
  const saved = {
    mode: process.env.NUDGE_MODE,
    path: process.env.NUDGE_DB_PATH,
    admin: process.env.NUDGE_ADMIN_TOKEN,
    ai: process.env.NUDGE_AI_ENABLED,
  };
  const oldFetch = globalThis.fetch;
  let fetches: number = 0;
  process.env.NUDGE_MODE = 'sandbox';
  process.env.NUDGE_DB_PATH = `./data/scope-hints-${randomUUID()}.sqlite`;
  process.env.NUDGE_ADMIN_TOKEN = 'fictional-scope-hints-owner-secret-token';
  process.env.NUDGE_AI_ENABLED = 'false';
  globalThis.fetch = async () => { fetches++; throw Error('Network forbidden'); };

  const cookie = sessionToken();
  const origin = 'http://localhost:3000';
  const post = (body: unknown, token: string | undefined = cookie, reqOrigin = origin) =>
    POST(new NextRequest(`${origin}/api/workspace`, {
      method: 'POST',
      headers: {
        host: 'localhost:3000',
        origin: reqOrigin,
        'content-type': 'application/json',
        ...(token ? { cookie: `nudge_session=${token}` } : {}),
      },
      body: JSON.stringify(body),
    }));

  try {
    mutate(s => {
      Object.assign(s, seed());
      s.agreement = sampleAgreement;
      s.agreementStatus = 'accepted';
    });
    const beforeBody = String(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox')!.body);
    const beforeVersion = read().version;

    // Auth & origin checks
    assert.equal((await post({ type: 'previewScopeHints', request: 'Please add appointment booking.' }, '')).status, 401);
    assert.equal((await post({ type: 'previewScopeHints', request: 'Please add appointment booking.' }, cookie, 'https://evil.example')).status, 403);

    // Valid read-only previewScopeHints request
    const res = await post({ type: 'previewScopeHints', request: 'Please add appointment booking with checkout.' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const data = await res.json();
    assert.equal(data.version, beforeVersion);
    assert.equal(data.hints.advisoryOnly, true);
    assert.equal(data.hints.suggestedClassification, 'additional');
    assert.deepEqual(data.hints.matchedClauses.map((c: { id: string }) => c.id), ['S2']);

    // Zero mutations & zero network/AI calls
    assert.equal(String(db().prepare('SELECT body FROM workspaces WHERE mode = ?').get('sandbox')!.body), beforeBody);
    assert.equal(read().proposals.length, 0);
    assert.equal(fetches, 0);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [k, v] of Object.entries({ NUDGE_MODE: saved.mode, NUDGE_DB_PATH: saved.path, NUDGE_ADMIN_TOKEN: saved.admin, NUDGE_AI_ENABLED: saved.ai })) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
