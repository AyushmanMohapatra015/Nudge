import { agreementSchema, analysisSchema, validateReferences, type Agreement, type Analysis } from './domain';
import { requireRealAiAccess } from './ai-access';
import { scopeAiPayload } from './ai-payload';
import { nebiusScopeInstructions } from './scope-instructions';

const DEFAULT_NEBIUS_ORIGIN = 'https://api.tokenfactory.nebius.com';
const MAX_RESPONSE_BYTES = 131072;
const MAX_CONTENT_CHARS = 16000;
const REQUEST_TIMEOUT_MS = 45000;

export const nebiusScopeJsonSchema = {
  type: 'object',
  properties: {
    classification: { type: 'string', enum: ['included', 'additional', 'ambiguous'] },
    summary: { type: 'string', minLength: 10, maxLength: 800 },
    references: { type: 'array', items: { type: 'string', pattern: '^S[0-9]+$' }, maxItems: 12 },
    questions: { type: 'array', items: { type: 'string', minLength: 3, maxLength: 250 }, maxItems: 5 },
    deliverables: { type: 'array', items: { type: 'string', minLength: 3, maxLength: 250 }, minItems: 1, maxItems: 8 },
  },
  required: ['classification', 'summary', 'references', 'questions', 'deliverables'],
  additionalProperties: false,
} as const;

export function resolveNebiusOrigin(raw?: string): string {
  if (!raw || !raw.trim()) return DEFAULT_NEBIUS_ORIGIN;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw Error('NEBIUS_API_BASE_URL must be an official HTTPS Nebius Token Factory origin.');
  }
  const host = url.hostname.toLowerCase();
  const allowedHost = host === 'api.tokenfactory.nebius.com';
  const allowedPath = url.pathname === '/' || url.pathname === '/v1' || url.pathname === '/v1/';
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port ||
    !allowedHost ||
    !allowedPath
  ) {
    throw Error('NEBIUS_API_BASE_URL must be an official HTTPS Nebius Token Factory origin without query, credentials, or custom path.');
  }
  return url.origin;
}

export function validateNebiusModel(model?: string): string {
  const value = model?.trim() || '';
  if (
    !value ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{1,127}$/.test(value) ||
    value.includes('..') ||
    value.endsWith('/') ||
    value.includes('//')
  ) {
    throw Error('Configure a valid Nebius Token Factory model ID in NEBIUS_MODEL.');
  }
  return value;
}

export function resolveNebiusResponseFormat(raw?: string): 'json_schema' | 'json_object' | 'none' {
  const value = (raw || 'json_schema').trim();
  if (value === 'json_schema' || value === 'json_object' || value === 'none') return value;
  throw Error('NEBIUS_RESPONSE_FORMAT must be json_schema, json_object, or none.');
}

export async function analyzeWithNebius(request: string, agreement: Agreement): Promise<Analysis> {
  requireRealAiAccess();
  const key = process.env.NEBIUS_API_KEY;
  if (!key || /\s/.test(key)) {
    throw Error('Configure a Nebius Token Factory API key in NEBIUS_API_KEY locally. No simulated AI is substituted.');
  }
  const model = validateNebiusModel(process.env.NEBIUS_MODEL);
  const origin = resolveNebiusOrigin(process.env.NEBIUS_API_BASE_URL);
  const format = resolveNebiusResponseFormat(process.env.NEBIUS_RESPONSE_FORMAT);

  agreementSchema.parse(agreement);
  if (request.trim().length < 10 || request.length > 5000) {
    throw Error('Scope request must be between 10 and 5000 characters.');
  }

  const body: Record<string, unknown> = {
    model,
    stream: false,
    max_tokens: 1400,
    temperature: 0,
    messages: [
      { role: 'system', content: nebiusScopeInstructions },
      { role: 'user', content: JSON.stringify(scopeAiPayload(request, agreement)) },
    ],
  };
  if (format === 'json_schema') {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'scope_analysis', strict: true, schema: nebiusScopeJsonSchema },
    };
  } else if (format === 'json_object') {
    body.response_format = { type: 'json_object' };
  }

  let response: Response;
  try {
    response = await fetch(`${origin}/v1/chat/completions`, {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw Error('Nebius request failed or timed out. No automatic retry or simulation was substituted.');
  }

  if (!response.ok) {
    throw Error(`Nebius request failed (${response.status}). Check Token Factory key, model entitlement and allowance before retrying.`);
  }

  try {
    if (!response.body) throw Error('Missing response.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw Error('Oversized response.');
      }
      text += decoder.decode(part.value, { stream: true });
    }
    text += decoder.decode();
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || !Array.isArray(data.choices) || data.choices.length !== 1) {
      throw Error('Expected exactly one completion choice.');
    }
    const choice = data.choices[0];
    if (!choice || typeof choice !== 'object' || choice.finish_reason !== 'stop') {
      throw Error('Non-terminal or truncated completion.');
    }
    const message = choice.message;
    if (
      !message ||
      typeof message !== 'object' ||
      message.role !== 'assistant' ||
      message.refusal ||
      (message.tool_calls !== undefined && (!Array.isArray(message.tool_calls) || message.tool_calls.length > 0)) ||
      message.function_call ||
      typeof message.content !== 'string'
    ) {
      throw Error('Refused, tool-using, or non-text completion.');
    }
    const content = message.content.trim();
    if (!content || content.length > MAX_CONTENT_CHARS) {
      throw Error('Empty or oversized completion content.');
    }
    const parsed = analysisSchema.strict().parse(JSON.parse(content));
    const validated = validateReferences(parsed, agreement);
    return { ...validated, source: 'nebius' };
  } catch {
    throw Error('Nebius returned incomplete, refused, tool-using or invalid scope analysis. Review manually; no automatic retry.');
  }
}
