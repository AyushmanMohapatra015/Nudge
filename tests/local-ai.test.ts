import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agreement } from '../lib/domain';
import {
  LOCAL_AI_DEFAULT_MODEL,
  analyzeWithLocalAi,
  localAiErrorCategory,
  resolveLocalAiConfig,
} from '../lib/local-ai';

function sampleAgreement(): Agreement {
  return {
    title: 'Fictional Studio Website',
    clientName: 'Fictional Client Name',
    clientEmail: 'private-client@fictional-client.example',
    amountCents: 200000,
    clauses: [
      { id: 'S1', text: 'Deliver 3 responsive marketing pages within 10 business days.' },
      { id: 'S2', text: 'Online booking and calendar scheduling are excluded and billed separately.' },
    ],
  };
}

test('SSRF guard blocks cloud, metadata, LAN, embedded credentials, non-http(s), and spoofed hosts with zero fetch calls', async () => {
  const blockedUrls: string[] = [
    'https://api.openai.com',
    'http://169.254.169.254',
    'http://169.254.169.254/latest/meta-data',
    'http://user:pass@127.0.0.1:11434',
    'http://192.168.1.5:11434',
    'http://10.0.0.8:11434',
    'http://0.0.0.0:11434',
    'http://localhost.evil.example:11434',
    'file:///etc/passwd',
    'http://127.0.0.1:11434?redirect=https://evil.example',
    'http://127.0.0.1:11434/unexpected/path',
  ];

  let fetchCalls: number = 0;
  const mockFetch: typeof fetch = async () => {
    fetchCalls++;
    throw new Error('Fetch should never be called for blocked URLs');
  };

  for (const url of blockedUrls) {
    assert.throws(
      () => resolveLocalAiConfig({ NUDGE_LOCAL_AI_URL: url }),
      (err: unknown) => localAiErrorCategory(err) === 'ssrf_blocked',
      `Expected SSRF block for ${url}`,
    );

    await assert.rejects(
      analyzeWithLocalAi('Please add booking.', sampleAgreement(), {
        baseUrl: url,
        fetchImpl: mockFetch,
      }),
      (err: unknown) => localAiErrorCategory(err) === 'ssrf_blocked',
    );
  }

  assert.equal(fetchCalls, 0);
});

test('accepts valid loopback URLs (127.0.0.1, localhost, [::1]), validates references, and never reads cloud API keys', async () => {
  const loopbackUrls: string[] = [
    'http://127.0.0.1:11434',
    'http://localhost:1234/v1',
    'http://[::1]:11434/v1/chat/completions',
  ];

  const validModelOutput = {
    classification: 'additional',
    summary: 'The request asks for online booking, which clause S2 explicitly excludes from the fixed scope.',
    references: ['S2'],
    questions: ['Would you like a separate quote for the booking module?'],
    deliverables: ['Online booking and calendar scheduling module'],
  };

  const originalGlobalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('Global fetch must not be called when fetchImpl is provided');
  };

  try {
    for (const url of loopbackUrls) {
      let fetchCalls: number = 0;
      let capturedBody: string = '';
      let capturedHeaders: HeadersInit | undefined;

      const mockFetch: typeof fetch = async (input, init) => {
        fetchCalls++;
        assert.ok(String(input).endsWith('/v1/chat/completions'));
        assert.equal(init?.method, 'POST');
        assert.equal(init?.redirect, 'error');
        assert.equal(init?.cache, 'no-store');
        assert.ok(init?.signal instanceof AbortSignal);
        capturedHeaders = init?.headers;
        capturedBody = String(init?.body ?? '');
        return Response.json({
          choices: [
            {
              finish_reason: 'stop',
              message: { role: 'assistant', content: JSON.stringify(validModelOutput) },
            },
          ],
        });
      };

      const result = await analyzeWithLocalAi('Please add an online booking page.', sampleAgreement(), {
        env: {
          NUDGE_LOCAL_AI_URL: url,
          ANTHROPIC_API_KEY: 'fictional-anthropic-secret',
          NEBIUS_API_KEY: 'fictional-nebius-secret',
          SARVAM_API_KEY: 'fictional-sarvam-secret',
          ELASTIC_API_KEY: 'fictional-elastic-secret',
        },
        fetchImpl: mockFetch,
      });

      assert.equal(fetchCalls, 1);
      assert.equal(result.provider, 'local');
      assert.equal(result.model, LOCAL_AI_DEFAULT_MODEL);
      assert.equal(result.advisoryOnly, true);
      assert.equal(result.analysis.source, 'local');
      assert.equal(result.analysis.classification, 'additional');
      assert.deepEqual(result.analysis.references, ['S2']);

      // Verify allowlisted payload omits private client metadata and cloud secrets.
      assert.equal(capturedBody.includes('private-client@fictional-client.example'), false);
      assert.equal(capturedBody.includes('Fictional Client Name'), false);
      assert.equal(capturedBody.includes('fictional-anthropic-secret'), false);
      assert.equal(capturedBody.includes('fictional-nebius-secret'), false);
      assert.equal(capturedBody.includes('fictional-sarvam-secret'), false);
      assert.equal(capturedBody.includes('fictional-elastic-secret'), false);
      assert.equal(JSON.stringify(capturedHeaders ?? {}).toLowerCase().includes('authorization'), false);
    }
  } finally {
    globalThis.fetch = originalGlobalFetch;
  }
});

test('rejects invalid clause references from local model with zero retries', async () => {
  let fetchCalls: number = 0;
  const mockFetch: typeof fetch = async () => {
    fetchCalls++;
    return Response.json({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: JSON.stringify({
              classification: 'additional',
              summary: 'Booking is excluded according to a fabricated clause reference.',
              references: ['S99'],
              questions: ['Should we quote booking separately?'],
              deliverables: ['Booking page'],
            }),
          },
        },
      ],
    });
  };

  await assert.rejects(
    analyzeWithLocalAi('Please add booking.', sampleAgreement(), { fetchImpl: mockFetch }),
    (err: unknown) => localAiErrorCategory(err) === 'invalid_references',
  );
  assert.equal(fetchCalls, 1);
});

test('rejects malformed JSON, extra schema keys, non-stop finish_reason, and tool_calls', async () => {
  const badResponses: Array<() => Response> = [
    () => new Response('{not valid json'),
    () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{bad-inner-json' } }] }),
    () =>
      Response.json({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({
                classification: 'additional',
                summary: 'Extra unauthorized key present in model JSON output.',
                references: ['S2'],
                questions: [],
                deliverables: ['Booking page'],
                sendInvoice: true,
              }),
            },
          },
        ],
      }),
    () =>
      Response.json({
        choices: [
          {
            finish_reason: 'length',
            message: {
              content: JSON.stringify({
                classification: 'additional',
                summary: 'Truncated response must be rejected even if JSON happens to parse.',
                references: ['S2'],
                questions: [],
                deliverables: ['Booking page'],
              }),
            },
          },
        ],
      }),
    () =>
      Response.json({
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: '{}',
              tool_calls: [{ id: 'fictional-call-1', type: 'function' }],
            },
          },
        ],
      }),
  ];

  for (const makeResponse of badResponses) {
    let fetchCalls: number = 0;
    const mockFetch: typeof fetch = async () => {
      fetchCalls++;
      return makeResponse();
    };

    await assert.rejects(
      analyzeWithLocalAi('Please add booking.', sampleAgreement(), { fetchImpl: mockFetch }),
      (err: unknown) => localAiErrorCategory(err) === 'invalid_response',
    );
    assert.equal(fetchCalls, 1);
  }
});

test('classifies AbortError / TimeoutError cleanly as timeout and enforces timeout bounds', async () => {
  assert.throws(
    () => resolveLocalAiConfig({ NUDGE_LOCAL_AI_TIMEOUT_MS: '500' }),
    (err: unknown) => localAiErrorCategory(err) === 'config',
  );
  assert.throws(
    () => resolveLocalAiConfig({ NUDGE_LOCAL_AI_TIMEOUT_MS: '90000' }),
    (err: unknown) => localAiErrorCategory(err) === 'config',
  );

  let fetchCalls: number = 0;
  const timeoutFetch: typeof fetch = async () => {
    fetchCalls++;
    const err = new Error('The operation was aborted due to timeout');
    err.name = 'TimeoutError';
    throw err;
  };

  await assert.rejects(
    analyzeWithLocalAi('Please add booking.', sampleAgreement(), {
      timeoutMs: 1000,
      fetchImpl: timeoutFetch,
    }),
    (err: unknown) => localAiErrorCategory(err) === 'timeout',
  );
  assert.equal(fetchCalls, 1);
});
