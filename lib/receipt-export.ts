import { z } from 'zod';
import {
  acceptedTermsFingerprint,
  canonicalAcceptedTermsPayload,
  canonicalJson,
  clientAcceptanceReceipt,
  ownerAcceptanceReceipt,
  type CanonicalAcceptedAgreement,
  type CanonicalAcceptedExtra,
  type CanonicalAcceptedTermsPayload,
  type ClientAcceptanceReceipt,
  type OwnerAcceptanceReceipt,
  type OwnerDraftProvenance,
  type ReceiptFingerprint,
} from './acceptance-receipt';
import type { Workspace } from './domain';

export {
  acceptedTermsFingerprint,
  canonicalAcceptedTermsPayload,
  canonicalJson,
  clientAcceptanceReceipt,
  ownerAcceptanceReceipt,
  type CanonicalAcceptedAgreement,
  type CanonicalAcceptedExtra,
  type CanonicalAcceptedTermsPayload,
  type ClientAcceptanceReceipt,
  type OwnerAcceptanceReceipt,
  type OwnerDraftProvenance,
  type ReceiptFingerprint,
};

const FORMULA_START = /^[=+\-@\t\r]/;
const LEADING_WS_FORMULA_START = /^[\s\u0000-\u001f\uFEFF]*[=+\-@]/;

const USD_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const LEDGER_HEADERS = [
  'record_type',
  'record_id',
  'mode',
  'status',
  'scope_target',
  'title_or_deliverables',
  'client_name',
  'client_email',
  'amount_cents',
  'amount_usd',
  'outstanding_cents',
  'outstanding_usd',
  'owner_provenance',
  'approved_at',
  'accepted_at',
  'included_in_fingerprint',
  'fingerprint_sha256',
  'notes',
] as const;

const MUTABLE_PAYMENT_NOTE =
  'Mutable payment and invoice status are excluded from the content fingerprint; invoice or payment updates do not change accepted-terms matching.';

const canonicalClauseSchema = z.object({
  id: z.string().min(1).max(32),
  text: z.string().min(1).max(2000),
});

const canonicalAgreementSchema = z.object({
  title: z.string().min(1).max(200),
  clientName: z.string().min(1).max(200),
  clientEmail: z.string().min(1).max(254),
  amountCents: z.number().int().min(0),
  clauses: z.array(canonicalClauseSchema).max(64),
  acceptedAt: z.string().nullable(),
});

const clientExplanationSchema = z.object({
  message: z.string().max(4000),
  references: z.array(canonicalClauseSchema).max(64),
});

const canonicalExtraSchema = z.object({
  id: z.string().min(1).max(128),
  amountCents: z.number().int().min(0),
  deliverables: z.array(z.string().max(1000)).max(64),
  acceptedAt: z.string().nullable(),
  clientExplanation: clientExplanationSchema.nullable(),
});

export const submittedReceiptSchema = z.object({
  schemaVersion: z.literal(1),
  mode: z.enum(['demo', 'sandbox']).optional(),
  currency: z.literal('USD'),
  status: z.enum(['pending-agreement', 'accepted']).optional(),
  fingerprint: z.object({
    algorithm: z.literal('sha256'),
    scope: z.literal('accepted-terms-and-extras-only'),
    value: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  agreedScope: canonicalAgreementSchema.nullable(),
  acceptedExtras: z.array(canonicalExtraSchema).max(500),
  totals: z.object({
    originalAgreementCents: z.number().int().min(0),
    acceptedExtrasCents: z.number().int().min(0),
    totalAcceptedCents: z.number().int().min(0),
  }),
});

export type SubmittedReceipt = z.infer<typeof submittedReceiptSchema>;

export type ReceiptMismatchArea =
  | 'fingerprint'
  | 'agreement'
  | 'acceptedExtrasCount'
  | 'acceptedExtras'
  | 'totalAcceptedCents';

export type ReceiptVerificationReport = {
  matches: boolean;
  storedFingerprint: string;
  submittedFingerprint: string;
  agreementMatch: boolean;
  acceptedExtrasCountMatch: boolean;
  totalAcceptedCentsMatch: boolean;
  mismatchedAreas: ReceiptMismatchArea[];
  mutablePaymentNote: string;
  disclaimer: string;
};

/** Neutralizes spreadsheet formula triggers at column start, including after leading whitespace. */
export function sanitizeCsvText(value: string): string {
  if (FORMULA_START.test(value) || LEADING_WS_FORMULA_START.test(value)) {
    return `'${value}`;
  }
  return value;
}

/** Formats a single cell according to RFC-4180 with formula-injection protection. */
export function formatCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const raw = typeof value === 'number' ? String(Math.trunc(value)) : value;
  const safe = sanitizeCsvText(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function formatUsdFromCents(cents: number): string {
  return USD_FORMATTER.format(cents / 100);
}

/**
 * Builds an RFC-4180 CSV ledger covering owner-accepted agreement, change-history items,
 * and invoice status rows with exact integer-cent columns, explicit USD display strings,
 * formula-injection sanitization, and explicit owner provenance.
 */
export function receiptCsvLedger(workspace: Workspace): string {
  const receipt = ownerAcceptanceReceipt(workspace);
  const rows: (string | number)[][] = [];

  if (receipt.agreedScope) {
    rows.push([
      'agreement',
      'agreement',
      receipt.mode,
      'accepted',
      'agreement',
      receipt.agreedScope.title,
      receipt.agreedScope.clientName,
      receipt.agreedScope.clientEmail,
      receipt.agreedScope.amountCents,
      formatUsdFromCents(receipt.agreedScope.amountCents),
      '',
      '',
      'manual',
      '',
      receipt.agreedScope.acceptedAt ?? '',
      'true',
      receipt.fingerprint.value,
      `${receipt.agreedScope.clauses.length} clauses; ${receipt.fingerprint.disclaimer}`,
    ]);
  } else {
    rows.push([
      'agreement',
      'agreement',
      receipt.mode,
      workspace.agreementStatus,
      'agreement',
      workspace.agreement.title,
      workspace.agreement.clientName,
      workspace.agreement.clientEmail,
      workspace.agreement.amountCents,
      formatUsdFromCents(workspace.agreement.amountCents),
      '',
      '',
      'manual',
      '',
      '',
      'false',
      receipt.fingerprint.value,
      'Pending client acceptance; excluded from accepted-terms fingerprint.',
    ]);
  }

  for (const entry of receipt.changeHistory) {
    rows.push([
      'change_history',
      entry.id,
      receipt.mode,
      entry.status,
      'extra',
      entry.deliverables.join('; '),
      workspace.agreement.clientName,
      workspace.agreement.clientEmail,
      entry.amountCents,
      formatUsdFromCents(entry.amountCents),
      '',
      '',
      entry.draftProvenance,
      entry.approvedAt ?? '',
      entry.status === 'accepted' ? (entry.acceptedAt ?? '') : '',
      entry.status === 'accepted' ? 'true' : 'false',
      receipt.fingerprint.value,
      entry.clientExplanation?.message ?? '',
    ]);
  }

  for (const invoice of receipt.paymentStatus.invoices) {
    rows.push([
      'invoice',
      invoice.id,
      receipt.mode,
      invoice.status,
      invoice.scopeTarget,
      invoice.proposalId ? `Proposal ${invoice.proposalId}` : 'Base agreement',
      workspace.agreement.clientName,
      workspace.agreement.clientEmail,
      invoice.amountCents,
      formatUsdFromCents(invoice.amountCents),
      invoice.outstandingCents,
      formatUsdFromCents(invoice.outstandingCents),
      '',
      '',
      '',
      'false',
      receipt.fingerprint.value,
      receipt.paymentStatus.note,
    ]);
  }

  const lines = [
    LEDGER_HEADERS.map(header => formatCsvCell(header)).join(','),
    ...rows.map(row => row.map(cell => formatCsvCell(cell)).join(',')),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

function normalizeSubmittedAgreement(
  agreement: SubmittedReceipt['agreedScope'],
): CanonicalAcceptedAgreement | null {
  if (!agreement) return null;
  return {
    title: agreement.title,
    clientName: agreement.clientName,
    clientEmail: agreement.clientEmail,
    amountCents: agreement.amountCents,
    clauses: agreement.clauses.map(clause => ({ id: clause.id, text: clause.text })),
    acceptedAt: agreement.acceptedAt,
  };
}

function normalizeSubmittedExtras(
  extras: SubmittedReceipt['acceptedExtras'],
): CanonicalAcceptedExtra[] {
  return extras
    .map(extra => ({
      id: extra.id,
      amountCents: extra.amountCents,
      deliverables: [...extra.deliverables],
      acceptedAt: extra.acceptedAt,
      clientExplanation: extra.clientExplanation
        ? {
            message: extra.clientExplanation.message,
            references: extra.clientExplanation.references
              .map(ref => ({ id: ref.id, text: ref.text }))
              .sort((a, b) => a.id.localeCompare(b.id)),
          }
        : null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Read-only, non-mutating comparison between a submitted receipt copy and the live workspace.
 * Matching fingerprints compare canonical copies of accepted terms only and do not authenticate
 * historical state on their own or constitute a verified legal signature.
 */
export function verifySubmittedReceipt(
  workspace: Workspace,
  candidate: unknown,
): ReceiptVerificationReport {
  const parsed = submittedReceiptSchema.parse(candidate);
  const liveFingerprint = acceptedTermsFingerprint(workspace);
  const livePayload = canonicalAcceptedTermsPayload(workspace);

  const submittedAgreement = normalizeSubmittedAgreement(parsed.agreedScope);
  const submittedExtras = normalizeSubmittedExtras(parsed.acceptedExtras);

  const fingerprintMatch = parsed.fingerprint.value === liveFingerprint.value;
  const agreementMatch = canonicalJson(livePayload.agreement) === canonicalJson(submittedAgreement);
  const acceptedExtrasCountMatch = livePayload.acceptedExtras.length === submittedExtras.length;
  const acceptedExtrasContentMatch =
    canonicalJson(livePayload.acceptedExtras) === canonicalJson(submittedExtras);

  const expectedOriginalCents = livePayload.agreement ? livePayload.agreement.amountCents : 0;
  const expectedExtrasCents = livePayload.totalAcceptedCents - expectedOriginalCents;
  const totalAcceptedCentsMatch =
    parsed.totals.totalAcceptedCents === livePayload.totalAcceptedCents &&
    parsed.totals.originalAgreementCents === expectedOriginalCents &&
    parsed.totals.acceptedExtrasCents === expectedExtrasCents;

  const mismatchedAreas: ReceiptMismatchArea[] = [];
  if (!fingerprintMatch) mismatchedAreas.push('fingerprint');
  if (!agreementMatch) mismatchedAreas.push('agreement');
  if (!acceptedExtrasCountMatch) mismatchedAreas.push('acceptedExtrasCount');
  if (!acceptedExtrasContentMatch) mismatchedAreas.push('acceptedExtras');
  if (!totalAcceptedCentsMatch) mismatchedAreas.push('totalAcceptedCents');

  return {
    matches: mismatchedAreas.length === 0,
    storedFingerprint: liveFingerprint.value,
    submittedFingerprint: parsed.fingerprint.value,
    agreementMatch,
    acceptedExtrasCountMatch,
    totalAcceptedCentsMatch,
    mismatchedAreas,
    mutablePaymentNote: MUTABLE_PAYMENT_NOTE,
    disclaimer: liveFingerprint.disclaimer,
  };
}
