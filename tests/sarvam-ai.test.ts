import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, aiCredentialsConfigured } from '../lib/ai';
import { analyzeWithSarvam, resolveSarvamOrigin, validateSarvamModel } from '../lib/sarvam-ai';
import { aiProviderLabel } from '../lib/ai-access';
import { sarvamScopeInstructions } from '../lib/scope-instructions';
import type { Agreement } from '../lib/domain';

const envNames = [
  'NUDGE_MODE',
  'NUDGE_AI_ENABLED',
  'NUDGE_AI_PROVIDER',
  'SARVAM_API_KEY',
  'SARVAM_MODEL',
  'SARVAM_API_BASE_URL',
];

const sampleAgreement: Agreement = {
  title: 'Example marketing website',
  clientName: 'Fictional client',
  clientEmail: 'fictional@example.com',
  amountCents: 250000,
  clauses: [
    { id: 'S1', text: 'Five responsive marketing pages are included.' },
    { id: 'S2', text: 'Built-in appointment booking is explicitly excluded.' },
  ],
};

const validAnalysis = {
  classification: 'additional' as const,
  summary: 'Appointment booking is explicitly excluded by the approved agreement.',
  references: ['S2'],
  questions: [],
  deliverables: ['Appointment booking with time slots'],
};

const completionResponse = (overrides: Record<string, unknown> = {}) => ({
  id: 'chatcmpl-sarvam-mock',
  choices: [
    {
      index: 0,
      finish_reason: 'stop',
      message: { role: 'assistant', content: JSON.stringify(validAnalysis), refusal: null },
      ...overrides,
    },
  ],
});

function configureSarvam() {
  const before = Object.fromEntries(envNames.map(n => [n, process.env[n]]));
  const originalFetch = globalThis.fetch;
  Object.assign(process.env, {
    NUDGE_MODE: 'sandbox',
    NUDGE_AI_ENABLED: 'true',
    NUDGE_AI_PROVIDER: 'sarvam',
    SARVAM_API_KEY: 'fictional-sarvam-api-key',
    SARVAM_MODEL: 'sarvam-m',
  });
  delete process.env.SARVAM_API_BASE_URL;
  return () => {
    globalThis.fetch = originalFetch;
    for (const n of envNames) {
      if (before[n] === undefined) delete process.env[n];
      else process.env[n] = before[n];
    }
  };
}

test('Sarvam adapter sends one bounded non-streaming minimized request and validates provenance', async () => {
  const restore = configureSarvam();
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.equal(String(input), 'https://api.sarvam.ai/v1/chat/completions');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('authorization'), 'Bearer fictional-sarvam-api-key');
    const body = JSON.parse(String(init?.body));
    assert.equal(body.model, 'sarvam-m');
    assert.equal(body.stream, false);
    assert.equal(body.max_tokens, 1400);
    assert.equal(body.temperature, 0);
    assert.equal(body.tools, undefined);
    assert.equal(body.tool_choice, undefined);
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[0].content, sarvamScopeInstructions);
    const sent = JSON.parse(body.messages[1].content);
    assert.deepEqual(sent.approvedAgreement, { title: sampleAgreement.title, clauses: sampleAgreement.clauses });
    assert.equal(body.messages[1].content.includes(sampleAgreement.clientEmail), false);
    assert.equal(body.messages[1].content.includes(sampleAgreement.clientName), false);
    return Response.json(completionResponse());
  };
  try {
    assert.equal(aiCredentialsConfigured(), true);
    assert.equal(aiProviderLabel(), 'Sarvam AI');
    assert.equal(resolveSarvamOrigin(), 'https://api.sarvam.ai');
    assert.equal(resolveSarvamOrigin('https://api.sarvam.ai/v1'), 'https://api.sarvam.ai');
    assert.equal(resolveSarvamOrigin('https://api.sarvam.ai/v1/chat/completions'), 'https://api.sarvam.ai');
    assert.equal(validateSarvamModel('sarvam-m'), 'sarvam-m');

    const result = await analyze('Add appointment booking with time slots.', sampleAgreement);
    assert.equal(result.source, 'sarvam');
    assert.equal(result.classification, 'additional');
    assert.deepEqual(result.references, ['S2']);
    assert.equal(calls, 1);

    // Paused gate blocks calls even with valid credentials.
    delete process.env.NUDGE_AI_ENABLED;
    await assert.rejects(analyzeWithSarvam('Add appointment booking.', sampleAgreement), /AI calls are paused/);
    assert.equal(calls, 1);
  } finally {
    restore();
  }
});

test('Sarvam rejects untrusted origins, invalid models, HTTP/network errors, bad outcomes, and leaks no secrets', async () => {
  const restore = configureSarvam();
  const privateText = 'private-client@example.com fictional-sarvam-api-key secret-body';
  let calls: number = 0;
  let responder: () => Response = () => Response.json(completionResponse());
  globalThis.fetch = async () => {
    calls++;
    return responder();
  };
  try {
    for (const badOrigin of [
      'http://api.sarvam.ai',
      'https://api.sarvam.ai:8443',
      'https://api.sarvam.ai/custom',
      'https://api.sarvam.ai?key=1',
      'https://api.sarvam.ai#frag',
      'https://user@api.sarvam.ai',
      'https://evil.sarvam.ai',
      'https://attacker.example.com',
      'https://127.0.0.1',
    ]) {
      process.env.SARVAM_API_BASE_URL = badOrigin;
      await assert.rejects(analyzeWithSarvam('Add appointment booking.', sampleAgreement), /Sarvam AI origin/);
    }
    delete process.env.SARVAM_API_BASE_URL;

    for (const badModel of ['', 'bad model', '../escape', 'https://evil.example/m', 'org/model']) {
      process.env.SARVAM_MODEL = badModel;
      await assert.rejects(analyzeWithSarvam('Add appointment booking.', sampleAgreement), /SARVAM_MODEL/);
    }
    process.env.SARVAM_MODEL = 'sarvam-m';
    assert.equal(calls, 0);

    // HTTP errors hide provider body and never retry or fall back.
    for (const status of [401, 429, 503]) {
      const before: number = calls;
      responder = () => Response.json({ error: { message: privateText } }, { status });
      await assert.rejects(
        analyzeWithSarvam('Add appointment booking.', sampleAgreement),
        err => err instanceof Error && err.message.includes(`(${status})`) && !err.message.includes(privateText),
      );
      assert.equal(calls, before + 1);
    }

    // Network/timeout failure hides transport details and never retries or falls back.
    {
      const before = calls;
      responder = () => {
        throw Error(privateText);
      };
      await assert.rejects(
        analyzeWithSarvam('Add appointment booking.', sampleAgreement),
        err => err instanceof Error && /No automatic retry/.test(err.message) && !err.message.includes(privateText),
      );
      assert.equal(calls, before + 1);
    }

    // Malformed JSON, missing/multiple choices, truncation, refusal, tool_calls, bad schema/references, oversized body.
    const badResponses: Array<() => Response> = [
      () => new Response(`{"broken":"${privateText}"`, { status: 200 }),
      () => Response.json({ choices: [] }),
      () => Response.json({ choices: [completionResponse().choices[0], completionResponse().choices[0]] }),
      () => Response.json(completionResponse({ finish_reason: 'length' })),
      () => Response.json(completionResponse({ finish_reason: 'tool_calls' })),
      () => Response.json(completionResponse({ message: { role: 'tool', content: JSON.stringify(validAnalysis) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: null, refusal: privateText } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: '' } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify(validAnalysis), tool_calls: [{ id: '1', type: 'function' }] } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify({ ...validAnalysis, priceCents: 30000 }) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify({ ...validAnalysis, references: ['S99'] }) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: JSON.stringify({ ...validAnalysis, references: ['S2', 'S2'] }) } })),
      () => Response.json(completionResponse({ message: { role: 'assistant', content: 'x'.repeat(140000) } })),
    ];
    for (const makeResp of badResponses) {
      const before: number = calls;
      responder = makeResp;
      await assert.rejects(
        analyzeWithSarvam('Add appointment booking.', sampleAgreement),
        err => err instanceof Error && /Sarvam returned/.test(err.message) && !err.message.includes(privateText),
      );
      assert.equal(calls, before + 1);
    }
  } finally {
    restore();
  }
});
