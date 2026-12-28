import { agreementSchema, analysisSchema, validateReferences, type Agreement, type Analysis } from './domain';
import { requireRealAiAccess } from './ai-access';
import { scopeAiPayload } from './ai-payload';
import { sarvamScopeInstructions } from './scope-instructions';

const DEFAULT_SARVAM_ORIGIN = 'https://api.sarvam.ai';
const MAX_RESPONSE_BYTES = 131072;
const MAX_CONTENT_CHARS = 16000;
const REQUEST_TIMEOUT_MS = 45000;

export function resolveSarvamOrigin(raw?: string): string {
  if (!raw || !raw.trim()) return DEFAULT_SARVAM_ORIGIN;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw Error('SARVAM_API_BASE_URL must be an official HTTPS Sarvam AI origin.');
  }
  const host = url.hostname.toLowerCase();
  const allowedHost = host === 'api.sarvam.ai';
  const allowedPath =
    url.pathname === '/' ||
    url.pathname === '/v1' ||
    url.pathname === '/v1/' ||
    url.pathname === '/v1/chat/completions';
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
    throw Error('SARVAM_API_BASE_URL must be an official HTTPS Sarvam AI origin without query, credentials, or custom path.');
  }
  return url.origin;
}

export function validateSarvamModel(model?: string): string {
  const value = model?.trim() || '';
  if (
    !value ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/.test(value) ||
    value.includes('..')
  ) {
    throw Error('Configure a valid Sarvam AI model ID in SARVAM_MODEL.');
  }
  return value;
}

export async function analyzeWithSarvam(request: string, agreement: Agreement): Promise<Analysis> {
  requireRealAiAccess();
  const key = process.env.SARVAM_API_KEY;
  if (!key || /\s/.test(key)) {
    throw Error('Configure a Sarvam AI API key in SARVAM_API_KEY locally. No simulated AI is substituted.');
  }
  const model = validateSarvamModel(process.env.SARVAM_MODEL);
  const origin = resolveSarvamOrigin(process.env.SARVAM_API_BASE_URL);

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
      { role: 'system', content: sarvamScopeInstructions },
      { role: 'user', content: JSON.stringify(scopeAiPayload(request, agreement)) },
    ],
  };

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
    throw Error('Sarvam request failed or timed out. No automatic retry or simulation was substituted.');
  }

  if (!response.ok) {
    throw Error(`Sarvam request failed (${response.status}). Check Sarvam API key, model entitlement and allowance before retrying.`);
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
    return { ...validated, source: 'sarvam' };
  } catch {
    throw Error('Sarvam returned incomplete, refused, tool-using or invalid scope analysis. Review manually; no automatic retry.');
  }
}
