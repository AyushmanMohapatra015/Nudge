import { z } from 'zod';
import { currencyCodeSchema, formatMinorUnits } from './payment-rail';

export const POLITE_PUSHBACK_DISCLAIMER =
  'Draft only. Requires owner review and explicit approval before sending; Nudge never sends client messages automatically.' as const;

export const pushbackToneSchema = z.enum(['warm', 'direct', 'firm']);
export type PushbackTone = z.infer<typeof pushbackToneSchema>;

export type PushbackReference = {
  id: string;
  text: string;
};

export type RevisionStatus = {
  used: number;
  included: number;
};

const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
const controlOrSpacePattern = /[\u0000-\u001f\u007f\s]/;
const relativeClientPortalPattern = /^\/client\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/;
const encodedTraversalPattern = /(?:%2e%2e|%252e%252e|%5c|%255c)/i;

/**
 * Strictly validates a client portal URL.
 * Allows only relative `/client/...` paths (without traversal) or `http://` / `https://` URLs.
 * Rejects `javascript:`, `data:`, protocol-relative `//...`, and other unsafe schemes.
 */
export function validateClientPortalUrl(rawUrl: string): string {
  const trimmed: string = rawUrl.trim();
  if (!trimmed.length) {
    throw new Error('Client portal URL cannot be empty.');
  }
  if (controlOrSpacePattern.test(trimmed)) {
    throw new Error('Client portal URL contains forbidden whitespace or control characters.');
  }

  if (trimmed.startsWith('/')) {
    if (
      trimmed.startsWith('//') ||
      trimmed.includes('..') ||
      trimmed.includes('\\') ||
      encodedTraversalPattern.test(trimmed)
    ) {
      throw new Error('Client portal URL must be a safe relative /client/... path.');
    }
    if (!relativeClientPortalPattern.test(trimmed)) {
      throw new Error('Relative client portal URL must start with /client/.');
    }
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Client portal URL must be a valid http(s) URL or relative /client/... path.');
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Unsupported client portal URL protocol: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Client portal URL must not embed credentials.');
  }

  return trimmed;
}

export const politePushbackInputSchema = z
  .object({
    tone: pushbackToneSchema,
    clientName: z.string().trim().min(1, 'Client name is required.').max(120),
    projectTitle: z.string().trim().min(1, 'Project title is required.').max(160),
    deliverables: z.array(z.string().trim().min(1).max(250)).min(1, 'At least one deliverable is required.').max(12),
    amountMinor: z
      .number()
      .int('Quoted amount must be an integer in minor units.')
      .min(0, 'Quoted amount cannot be negative.')
      .refine(Number.isSafeInteger, 'Quoted amount must be a safe integer.'),
    currency: currencyCodeSchema,
    references: z
      .array(
        z
          .object({
            id: z.string().trim().min(1).max(32),
            text: z.string().trim().min(1).max(500),
          })
          .strict(),
      )
      .max(12),
    scheduleSlipWorkingDays: z.number().int().min(0).max(365).optional(),
    targetLaunchDateAfter: z.string().regex(isoDatePattern, 'targetLaunchDateAfter must be YYYY-MM-DD.').nullable().optional(),
    revisionStatus: z
      .object({
        used: z.number().int().min(0).max(100),
        included: z.number().int().min(0).max(100),
      })
      .strict()
      .nullable()
      .optional(),
    clientPortalUrl: z.string().nullable().optional(),
  })
  .strict();

export type PolitePushbackInput = z.infer<typeof politePushbackInputSchema>;

export type PolitePushbackDraft = {
  subject: string;
  body: string;
  tone: PushbackTone;
  includedFacts: {
    references: PushbackReference[];
    amountFormatted: string;
    scheduleSlipWorkingDays: number | null;
    revisionSummary: string | null;
  };
  requiresOwnerReview: true;
  autoSent: false;
  disclaimer: typeof POLITE_PUSHBACK_DISCLAIMER;
};

function extractFirstName(clientName: string): string {
  const parts: string[] = clientName.trim().split(/\s+/);
  return parts[0] ?? clientName.trim();
}

function formatWorkingDays(days: number): string {
  return days === 1 ? '1 working day' : `${days} working days`;
}

function buildRevisionSummary(status: RevisionStatus | null | undefined): string | null {
  if (!status) {
    return null;
  }
  const roundWord: string = status.included === 1 ? 'round' : 'rounds';
  if (status.used >= status.included) {
    return `All ${status.included} included revision ${roundWord} have been used (${status.used}/${status.included}), so additional revision work is quoted separately.`;
  }
  const remaining: number = status.included - status.used;
  const remainingWord: string = remaining === 1 ? 'round' : 'rounds';
  return `${status.used} of ${status.included} included revision ${roundWord} used (${remaining} ${remainingWord} remaining).`;
}

function buildScheduleLine(
  tone: PushbackTone,
  slipDays: number | undefined,
  targetLaunchDateAfter: string | null | undefined,
): string | null {
  if (slipDays === undefined) {
    return null;
  }
  if (slipDays === 0) {
    if (tone === 'warm') {
      return 'Timeline impact: Good news — this addition fits within our current schedule buffer (0 working days of launch slip).';
    }
    if (tone === 'direct') {
      return 'Timeline impact: 0 working days — fits inside the current schedule buffer with no launch-date slip.';
    }
    return 'Timeline impact: 0 working days (absorbed within the current schedule buffer; launch date remains unchanged).';
  }

  const dayText: string = formatWorkingDays(slipDays);
  const dateClause: string = targetLaunchDateAfter ? `, moving the target launch date to ${targetLaunchDateAfter}` : '';

  if (tone === 'warm') {
    return `Timeline impact: Adding this work shifts the schedule by ${dayText}${dateClause}.`;
  }
  if (tone === 'direct') {
    return `Timeline impact: +${dayText}${dateClause}.`;
  }
  return `Timeline impact: Approving this addition adds ${dayText}${dateClause}.`;
}

/**
 * Pure, deterministic, zero-AI composer for calm, owner-reviewed client scope pushback messages.
 * Always returns `requiresOwnerReview: true` and `autoSent: false`.
 */
export function composePolitePushback(input: PolitePushbackInput): PolitePushbackDraft {
  const parsed: PolitePushbackInput = politePushbackInputSchema.parse(input);
  const amountFormatted: string = formatMinorUnits(parsed.amountMinor, parsed.currency);
  const validatedPortalUrl: string | null =
    parsed.clientPortalUrl !== undefined && parsed.clientPortalUrl !== null
      ? validateClientPortalUrl(parsed.clientPortalUrl)
      : null;

  const firstName: string = extractFirstName(parsed.clientName);
  const revisionSummary: string | null = buildRevisionSummary(parsed.revisionStatus);
  const scheduleLine: string | null = buildScheduleLine(
    parsed.tone,
    parsed.scheduleSlipWorkingDays,
    parsed.targetLaunchDateAfter,
  );

  const greeting: string =
    parsed.tone === 'firm' ? `Hello ${parsed.clientName},` : `Hi ${firstName},`;

  let subject: string = '';
  let opening: string = '';
  let quoteLine: string = '';
  let closing: string = '';

  if (parsed.tone === 'warm') {
    subject = `Quick scope note & quote for ${parsed.projectTitle}`;
    opening = `Thanks for sharing these ideas for ${parsed.projectTitle}. I would be glad to help with them, and I want to keep our original agreement clear before we add extra work.`;
    quoteLine = `To include the requested addition below, the additional fee would be ${amountFormatted}:`;
    closing = validatedPortalUrl
      ? `You can review and approve the details here: ${validatedPortalUrl}\n\nOnce you confirm, I will get this scheduled right away.`
      : 'If you would like to go ahead, just reply to confirm and I will get this scheduled right away.';
  } else if (parsed.tone === 'direct') {
    subject = `Scope addition quote: ${parsed.projectTitle} (${amountFormatted})`;
    opening = `The requested additions for ${parsed.projectTitle} fall outside our agreed scope.`;
    quoteLine = `Additional scope quote (${amountFormatted}):`;
    closing = validatedPortalUrl
      ? `Review and approve here: ${validatedPortalUrl}`
      : 'Please reply to confirm if you would like to proceed with this addition.';
  } else {
    subject = `Out-of-scope change notice — ${parsed.projectTitle} (${amountFormatted})`;
    opening = `This request for ${parsed.projectTitle} is outside our approved agreement and cannot be absorbed into the fixed project fee.`;
    quoteLine = `We can deliver the following out-of-scope items for ${amountFormatted} upon written approval:`;
    closing = validatedPortalUrl
      ? `Work on these additions will not begin until approved in the client portal: ${validatedPortalUrl}`
      : 'Work on these additions will not begin until you confirm approval in writing.';
  }

  const deliverableLines: string[] = parsed.deliverables.map(item => `- ${item}`);
  const sections: string[] = [greeting, opening];

  if (parsed.references.length > 0) {
    const refHeader: string =
      parsed.tone === 'warm'
        ? 'For reference from our agreement:'
        : parsed.tone === 'direct'
          ? 'Agreement references:'
          : 'Relevant agreement clauses:';
    const refLines: string[] = parsed.references.map(ref => `- [${ref.id}] ${ref.text}`);
    sections.push([refHeader, ...refLines].join('\n'));
  }

  sections.push([quoteLine, ...deliverableLines].join('\n'));

  const detailLines: string[] = [];
  if (scheduleLine !== null) {
    detailLines.push(scheduleLine);
  }
  if (revisionSummary !== null) {
    detailLines.push(`Revisions: ${revisionSummary}`);
  }
  if (detailLines.length > 0) {
    sections.push(detailLines.join('\n'));
  }

  sections.push(closing);

  return {
    subject,
    body: sections.join('\n\n'),
    tone: parsed.tone,
    includedFacts: {
      references: parsed.references.map(ref => ({ id: ref.id, text: ref.text })),
      amountFormatted,
      scheduleSlipWorkingDays: parsed.scheduleSlipWorkingDays ?? null,
      revisionSummary,
    },
    requiresOwnerReview: true,
    autoSent: false,
    disclaimer: POLITE_PUSHBACK_DISCLAIMER,
  };
}
