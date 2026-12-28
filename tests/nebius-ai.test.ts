import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { analyze, aiCredentialsConfigured } from '../lib/ai';
import { analyzeWithNebius, nebiusScopeJsonSchema } from '../lib/nebius-ai';
import { aiProviderLabel } from '../lib/ai-access';
import { nebiusScopeInstructions } from '../lib/scope-instructions';
import { scopeAgreement } from '../evaluation/scope-cases';
import { GET, POST } from '../app/api/workspace/route';
import { read, mutate, seed } from '../lib/store';
import { sessionToken } from '../lib/auth';

const envNames = [
  'NUDGE_MODE',
  'NUDGE_DB_PATH',
  'NUDGE_AI_ENABLED',
  'NUDGE_AI_PROVIDER',
  'NUDGE_ADMIN_TOKEN',
  'NEBIUS_API_KEY',
  'NEBIUS_MODEL',
  'NEBIUS_API_BASE_URL',
  'NEBIUS_RESPONSE_FORMAT',
];

const validAnalysis = {
  classification: 'additional' as const,
  summary: 'Appointment booking is explicitly excluded by the approved agreement.',
  references: ['S5'],
  questions: [],
  deliverables: ['Appointment booking with time slots'],
};

const completionResponse = (overrides: Record<string, unknown> = {}) => ({
  id: 'chatcmpl-mock',
  choices: [
    {
      index: 0,
      finish_reason: 'stop',
      message: { role: 'assistant', content: JSON.stringify(validAnalysis), refusal: null },
      ...overrides,
    },
  ],
});

function configureNebius() {
  const before = Object.fromEntries(envNames.map(n => [n, process.env[n]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    NUDGE_MODE: 'sandbox',
    NUDGE_DB_PATH: `./data/nebius-${randomUUID()}.sqlite`,
    NUDGE_AI_ENABLED: 'true',
    NUDGE_AI_PROVIDER: 'nebius',
    NUDGE_ADMIN_TOKEN: 'fictional-nebius-owner-secret-long-enough',
    NEBIUS_API_KEY: 'fictional-nebius-token-factory-key',
    NEBIUS_MODEL: 'fictional-org/fictional-instruct-model',
  });
  delete process.env.NEBIUS_API_BASE_URL;
  delete process.env.NEBIUS_RESPONSE_FORMAT;
  return () => {
    globalThis.fetch = originalFetch;
    for (const n of envNames) {
      if (before[n] === undefined) delete process.env[n];
      else process.env[n] = before[n];
    }
  };
}

test('Nebius adapter sends one bounded non-streaming minimized Chat Completions request and validates provenance', async () => {
  const restore = configureNebius();
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://api.tokenfactory.nebius.com/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer fictional-nebius-token-factory-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(new RegExp(nebiusScopeJsonSchema.properties.references.items.pattern).test('S5'), true);
    assert.equal(new RegExp(nebiusScopeJsonSchema.properties.references.items.pattern).test('S99invalid'), false);
    assert.equal(body.model, 'fictional-org/fictional-instruct-model');
    assert.equal(body.stream, false);
    assert.equal(body.max_tokens, 1400);
    assert.equal(body.temperature, 0);
    assert.equal(body.tools, undefined);
    assert.equal(body.tool_choice, undefined);
    assert.deepEqual(body.response_format, {
      type: 'json_schema',
      json_schema: { name: 'scope_analysis', strict: true, schema: nebiusScopeJsonSchema },
    });
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[0].content, nebiusScopeInstructions);
    const sent = JSON.parse(body.messages[1].content);
    assert.deepEqual(sent.approvedAgreement, { title: scopeAgreement.title, clauses: scopeAgreement.clauses });
    assert.equal(body.messages[1].content.includes(scopeAgreement.clientEmail), false);
    assert.equal(body.messages[1].content.includes(scopeAgreement.clientName), false);
    return Response.json(completionResponse());
  };
  try {
    assert.equal(aiCredentialsConfigured(), true);
    assert.equal(aiProviderLabel(), 'Nebius Token Factory');
    const result = await analyze('Add appointment booking with time slots.', scopeAgreement);
    assert.equal(result.source, 'nebius');
    assert.equal(result.classification, 'additional');
    assert.deepEqual(result.references, ['S5']);
    assert.equal(calls, 1);

    // Paused gate blocks calls even with valid credentials.
    delete process.env.NUDGE_AI_ENABLED;
    await assert.rejects(analyzeWithNebius('Add appointment booking.', scopeAgreement), /AI calls are paused/);
    assert.equal(calls, 1);
  } finally {
    restore();
  }
});

test('Nebius rejects untrusted origins, invalid models, HTTP/network errors, bad outcomes, and leaks no secrets', async () => {
  const restore = configureNebius();
  const privateText = 'private-client@example.com fictional-nebius-token-factory-key secret-body';
  let calls = 0;
  let responder: () => Response = () => Response.json(completionResponse());
  globalThis.fetch = async () => {
    calls++;
    return responder();
  };
  try {
    // Disallowed origins rejected before any fetch.
    for (const badOrigin of [
      'http://api.tokenfactory.nebius.com',
      'https://api.tokenfactory.nebius.com:8443',
      'https://api.tokenfactory.nebius.com/custom',
      'https://api.tokenfactory.nebius.com?key=1',
      'https://user@api.tokenfactory.nebius.com',
      'https://api.studio.nebius.ai',
      'https://api.tokenfactory.unverified.nebius.com',
      'https://attacker.example.com',
      'https://127.0.0.1',
    ]) {
      process.env.NEBIUS_API_BASE_URL = badOrigin;
      await assert.rejects(analyzeWithNebius('Add appointment booking.', scopeAgreement), /Token Factory origin/);
    }
    delete process.env.NEBIUS_API_BASE_URL;

    // Invalid model IDs rejected before any fetch.
    for (const badModel of ['', 'bad model name', '../escape', 'https://evil.example/m', 'org/model/']) {
      process.env.NEBIUS_MODEL = badModel;
      await assert.rejects(analyzeWithNebius('Add appointment booking.', scopeAgreement), /NEBIUS_MODEL/);
    }
    process.env.NEBIUS_MODEL = 'fictional-org/fictional-instruct-model';
    assert.equal(calls, 0);

    // HTTP errors hide provider body and never retry.
    for (const status of [401, 429, 503]) {
      const before: number = calls;
      responder = () => Response.json({ error: { message: privateText } }, { status });
      await assert.rejects(
        analyzeWithNebius('Add appointment booking.', scopeAgreement),
        err => err instanceof Error && err.message.includes(`(${status})`) && !err.message.includes(privateText),
      );
      assert.equal(calls, before + 1);
    }

    // Network/timeout failure hides transport details and never retries.
    {
      const before: number = calls;
      responder = () => {
        throw Error(privateText);
      };
      await assert.rejects(
        analyzeWithNebius('Add appointment booking.', scopeAgreement),
        err => err instanceof Error && /No automatic retry/.test(err.message) && !err.message.includes(privateText),
      );
      assert.equal(calls, before + 1);
    }

    // Malformed JSON, missing/multiple choices, truncation, refusal, tool_calls, bad schema/references, oversized body.
    const badResponses: Array<() => Response> = [
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify(validAnalysis), tool_calls: {} } })),
      () => Response.json(completionResponse({ message: { role: 'tool', content: JSON.stringify(validAnalysis) } })),
      () => new Response(`{"broken":"${privateText}"`, { status: 200 }),
      () => Response.json({ choices: [] }),
      () => Response.json({ choices: [completionResponse().choices[0], completionResponse().choices[0]] }),
      () => Response.json(completionResponse({ finish_reason: 'length' })),
      () => Response.json(completionResponse({ finish_reason: 'tool_calls' })),
      () => Response.json(completionResponse({ finish_reason: 'content_filter' })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: null, refusal: privateText } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: '' } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify(validAnalysis), tool_calls: [{ id: '1', type: 'function' }] } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify({ ...validAnalysis, priceCents: 30000 }) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify({ ...validAnalysis, references: ['S99'] }) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify({ ...validAnalysis, references: ['S5', 'S5'] }) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: 'x'.repeat(140000) } })),
    ];
    for (const makeResp of badResponses) {
      const before: number = calls;
      responder = makeResp;
      await assert.rejects(
        analyzeWithNebius('Add appointment booking.', scopeAgreement),
        err => err instanceof Error && /Nebius returned/.test(err.message) && !err.message.includes(privateText),
      );
      assert.equal(calls, before + 1);
    }
  } finally {
    restore();
  }
});

test('Nebius owner route drafts a zero-price proposal with honest attribution and hides credentials', async () => {
  const restore = configureNebius();
  globalThis.fetch = async () => Response.json(completionResponse());
  const req = (body?: unknown) =>
    new NextRequest('http://localhost:3000/api/workspace', {
      method: body ? 'POST' : 'GET',
      headers: {
        origin: 'http://localhost:3000',
        host: 'localhost:3000',
        cookie: `nudge_session=${sessionToken()}`,
        'content-type': 'application/json',
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  try {
    mutate(s => {
      Object.assign(s, seed());
      s.agreement = scopeAgreement;
      s.agreementStatus = 'accepted';
    });
    const view = await (await GET(req())).json();
    assert.equal(view.connections.ai, true);
    assert.equal(view.aiProviderLabel, 'Nebius Token Factory');
    assert.equal(JSON.stringify(view).includes('fictional-nebius-token-factory-key'), false);

    const res = await POST(req({ type: 'analyze', request: 'Please add appointment booking with time slots.' }));
    assert.equal(res.status, 200);
    const saved = read();
    assert.equal(saved.proposals[0].analysis?.source, 'nebius');
    assert.equal(saved.proposals[0].amountCents, 0);
    assert.equal(saved.proposals[0].status, 'draft');
    assert.equal(saved.invoices.length, 0);
    assert.ok(saved.audit.some(a => a.actor === 'Nebius AI'));
  } finally {
    restore();
  }
});


test('Nebius format choices are explicit, validated, and never trigger automatic fallback', async () => {
  const restore = configureNebius();
  let calls = 0;
  globalThis.fetch = async (_input, init) => {
    calls++;
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.response_format, process.env.NEBIUS_RESPONSE_FORMAT === 'none' ? undefined : { type: 'json_object' });
    return Response.json(completionResponse());
  };
  try {
    for (const format of ['json_object', 'none']) {
      process.env.NEBIUS_RESPONSE_FORMAT = format;
      assert.equal((await analyzeWithNebius('Please add appointment booking.', scopeAgreement)).source, 'nebius');
    }
    assert.equal(calls, 2);
    process.env.NEBIUS_RESPONSE_FORMAT = 'automatic';
    await assert.rejects(analyzeWithNebius('Please add appointment booking.', scopeAgreement), /NEBIUS_RESPONSE_FORMAT/);
    assert.equal(calls, 2);
  } finally { restore(); }
});

test('Nebius config checker defaults to zero network and holds live checks while AI is paused', () => {
  const env = { ...process.env, NUDGE_AI_PROVIDER: 'nebius', NUDGE_AI_ENABLED: 'false',
    NEBIUS_API_KEY: 'fictional-offline-key', NEBIUS_MODEL: 'fictional/model', NEBIUS_API_BASE_URL: '', NEBIUS_RESPONSE_FORMAT: 'json_schema' };
  const run = (args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
    `process.argv = ["node", "check-nebius-config.mjs", ...${JSON.stringify(args)}]; globalThis.fetch = async () => { throw Error('NETWORK_FORBIDDEN'); }; await import('./scripts/check-nebius-config.mjs');`], { env, encoding: 'utf8' });
  const offline = run([]);
  assert.equal(offline.status, 0, offline.stderr);
  assert.match(offline.stdout, /No network call made/);
  assert.equal(offline.stdout.includes(env.NEBIUS_API_KEY), false);
  const held = run(['--live-smoke']);
  assert.equal(held.status, 1);
  assert.match(held.stderr, /Live check requires/);
  assert.equal(held.stderr.includes('NETWORK_FORBIDDEN'), false);
});
