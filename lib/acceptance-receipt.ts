import { createHash } from 'node:crypto';
import {
  isManualProposal,
  type Analysis,
  type ClientExplanation,
  type InvoiceStatus,
  type Proposal,
  type Workspace,
} from './domain';

export type OwnerDraftProvenance = 'manual' | Analysis['source'];

export type CanonicalAcceptedAgreement = {
  title: string;
  clientName: string;
  clientEmail: string;
  amountCents: number;
  clauses: { id: string; text: string }[];
  acceptedAt: string | null;
};

export type CanonicalAcceptedExtra = {
  id: string;
  amountCents: number;
  deliverables: string[];
  acceptedAt: string | null;
  clientExplanation: ClientExplanation | null;
};

export type CanonicalAcceptedTermsPayload = {
  schemaVersion: 1;
  currency: 'USD';
  agreement: CanonicalAcceptedAgreement | null;
  acceptedExtras: CanonicalAcceptedExtra[];
  totalAcceptedCents: number;
};

export type ReceiptFingerprint = {
  algorithm: 'sha256';
  scope: 'accepted-terms-and-extras-only';
  value: string;
  excludedFromFingerprint: readonly [
    'paymentStatus',
    'invoices',
    'unacceptedChanges',
    'readTimestamps',
    'ownerPrivateFields',
  ];
  disclaimer: string;
};

export type ClientChangeHistoryEntry = {
  id: string;
  status: 'approved' | 'accepted' | 'declined';
  amountCents: number;
  deliverables: string[];
  approvedAt: string | null;
  acceptedAt: string | null;
  clientExplanation: ClientExplanation | null;
};

export type OwnerChangeHistoryEntry = {
  id: string;
  status: Proposal['status'];
  amountCents: number;
  deliverables: string[];
  approvedAt: string | null;
  acceptedAt: string | null;
  clientExplanation: ClientExplanation | null;
  draftProvenance: OwnerDraftProvenance;
};

export type OwnerAcceptedExtra = CanonicalAcceptedExtra & {
  draftProvenance: OwnerDraftProvenance;
};

export type ReceiptInvoiceStatus = {
  id: string;
  scopeTarget: 'agreement' | 'extra';
  proposalId: string | null;
  status: InvoiceStatus;
  amountCents: number;
  outstandingCents: number;
  payUrl: string | null;
};

export type ReceiptPaymentStatus = {
  note: string;
  invoices: ReceiptInvoiceStatus[];
  summary: {
    invoiceCount: number;
    invoicedCents: number;
    outstandingCents: number;
    paidCount: number;
    unpaidCount: number;
  };
};

type BaseAcceptanceReceipt = {
  schemaVersion: 1;
  mode: Workspace['mode'];
  currency: 'USD';
  status: 'pending-agreement' | 'accepted';
  acceptanceNotice: string;
  fingerprint: ReceiptFingerprint;
  agreedScope: CanonicalAcceptedAgreement | null;
  totals: {
    originalAgreementCents: number;
    acceptedExtrasCents: number;
    totalAcceptedCents: number;
  };
  paymentStatus: ReceiptPaymentStatus;
};

export type ClientAcceptanceReceipt = BaseAcceptanceReceipt & {
  acceptedExtras: CanonicalAcceptedExtra[];
  changeHistory: ClientChangeHistoryEntry[];
};

export type OwnerAcceptanceReceipt = BaseAcceptanceReceipt & {
  acceptedExtras: OwnerAcceptedExtra[];
  changeHistory: OwnerChangeHistoryEntry[];
};

const ACCEPTANCE_NOTICE =
  'Bearer-link acceptance records the action of the person holding the private link, not verified identity or a verified legal signature.';

const FINGERPRINT_DISCLAIMER =
  'Compares canonical copies of accepted scope terms and accepted extras only. Derived from current stored records; does not authenticate historical state on its own or constitute a verified legal signature.';

const PAYMENT_STATUS_NOTE =
  'Mutable payment and invoice status. Separate from accepted scope terms and excluded from the content fingerprint.';

const EXCLUDED_FROM_FINGERPRINT = [
  'paymentStatus',
  'invoices',
  'unacceptedChanges',
  'readTimestamps',
  'ownerPrivateFields',
] as const;

/** Deterministic JSON serialization with lexicographically sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',') + ']';
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return '{' + entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalJson(entryValue)}`).join(',') + '}';
}

export function ownerDraftProvenance(proposal: Pick<Proposal, 'origin' | 'analysis'>): OwnerDraftProvenance {
  if (isManualProposal(proposal)) return 'manual';
  return proposal.analysis?.source ?? 'simulation';
}

function normalizeExplanation(explanation?: ClientExplanation): ClientExplanation | null {
  if (!explanation) return null;
  return {
    message: explanation.message,
    references: explanation.references
      .map(ref => ({ id: ref.id, text: ref.text }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
}

/**
 * Canonical payload of accepted scope terms and accepted extras only.
 * Strictly excludes mutable payment/invoice status, unaccepted proposals,
 * read timestamps, and private owner fields.
 */
export function canonicalAcceptedTermsPayload(workspace: Workspace): CanonicalAcceptedTermsPayload {
  const agreement: CanonicalAcceptedAgreement | null =
    workspace.agreementStatus === 'accepted'
      ? {
          title: workspace.agreement.title,
          clientName: workspace.agreement.clientName,
          clientEmail: workspace.agreement.clientEmail,
          amountCents: workspace.agreement.amountCents,
          clauses: workspace.agreement.clauses.map(clause => ({ id: clause.id, text: clause.text })),
          acceptedAt: workspace.agreementAcceptedAt ?? null,
        }
      : null;

  const acceptedExtras: CanonicalAcceptedExtra[] = workspace.proposals
    .filter(proposal => proposal.status === 'accepted')
    .map(proposal => ({
      id: proposal.id,
      amountCents: proposal.amountCents,
      deliverables: [...proposal.deliverables],
      acceptedAt: proposal.acceptedAt ?? null,
      clientExplanation: normalizeExplanation(proposal.clientExplanation),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const originalAgreementCents = agreement ? agreement.amountCents : 0;
  const acceptedExtrasCents = acceptedExtras.reduce((sum, item) => sum + item.amountCents, 0);

  return {
    schemaVersion: 1,
    currency: 'USD',
    agreement,
    acceptedExtras,
    totalAcceptedCents: originalAgreementCents + acceptedExtrasCents,
  };
}

export function acceptedTermsFingerprint(workspace: Workspace): ReceiptFingerprint {
  const payload = canonicalAcceptedTermsPayload(workspace);
  const value = createHash('sha256').update(canonicalJson(payload), 'utf8').digest('hex');
  return {
    algorithm: 'sha256',
    scope: 'accepted-terms-and-extras-only',
    value,
    excludedFromFingerprint: EXCLUDED_FROM_FINGERPRINT,
    disclaimer: FINGERPRINT_DISCLAIMER,
  };
}

function buildPaymentStatus(workspace: Workspace, includeDraftInvoices: boolean): ReceiptPaymentStatus {
  const visibleProposalIds = new Set(
    workspace.proposals.filter(proposal => includeDraftInvoices || proposal.status !== 'draft').map(proposal => proposal.id),
  );
  const invoices: ReceiptInvoiceStatus[] = workspace.invoices
    .filter(invoice => invoice.proposalId !== 'example' && (includeDraftInvoices || invoice.status !== 'DRAFT'))
    .map(invoice => ({
      id: invoice.id,
      scopeTarget: invoice.proposalId === 'base' ? 'agreement' : 'extra',
      proposalId: invoice.proposalId === 'base' ? null : (visibleProposalIds.has(invoice.proposalId) ? invoice.proposalId : null),
      status: invoice.status,
      amountCents: invoice.amountCents,
      outstandingCents: invoice.outstandingCents,
      payUrl: invoice.payUrl ?? null,
    }));

  const invoicedCents = invoices
    .filter(invoice => invoice.status !== 'CANCELLED')
    .reduce((sum, invoice) => sum + invoice.amountCents, 0);
  const outstandingCents = invoices
    .filter(invoice => invoice.status === 'UNPAID' || invoice.status === 'PARTIALLY_PAID')
    .reduce((sum, invoice) => sum + invoice.outstandingCents, 0);
  const paidCount = invoices.filter(invoice => invoice.status === 'PAID').length;
  const unpaidCount = invoices.filter(invoice => invoice.status === 'UNPAID' || invoice.status === 'PARTIALLY_PAID').length;

  return {
    note: PAYMENT_STATUS_NOTE,
    invoices,
    summary: {
      invoiceCount: invoices.length,
      invoicedCents,
      outstandingCents,
      paidCount,
      unpaidCount,
    },
  };
}

/** Explicit public projection for `/api/client/[token]`. Omits all owner-private fields and drafts. */
export function clientAcceptanceReceipt(workspace: Workspace): ClientAcceptanceReceipt {
  const canonical = canonicalAcceptedTermsPayload(workspace);
  const originalAgreementCents = canonical.agreement ? canonical.agreement.amountCents : 0;
  const acceptedExtrasCents = canonical.totalAcceptedCents - originalAgreementCents;

  const changeHistory: ClientChangeHistoryEntry[] = [];
  for (const proposal of workspace.proposals) {
    if (proposal.status === 'draft') continue;
    changeHistory.push({
      id: proposal.id,
      status: proposal.status,
      amountCents: proposal.amountCents,
      deliverables: [...proposal.deliverables],
      approvedAt: proposal.approvedAt ?? null,
      acceptedAt: proposal.status === 'accepted' ? (proposal.acceptedAt ?? null) : null,
      clientExplanation: normalizeExplanation(proposal.clientExplanation),
    });
  }

  return {
    schemaVersion: 1,
    mode: workspace.mode,
    currency: 'USD',
    status: workspace.agreementStatus === 'accepted' ? 'accepted' : 'pending-agreement',
    acceptanceNotice: ACCEPTANCE_NOTICE,
    fingerprint: acceptedTermsFingerprint(workspace),
    agreedScope: canonical.agreement,
    acceptedExtras: canonical.acceptedExtras,
    totals: {
      originalAgreementCents,
      acceptedExtrasCents,
      totalAcceptedCents: canonical.totalAcceptedCents,
    },
    changeHistory,
    paymentStatus: buildPaymentStatus(workspace, false),
  };
}

/** Owner projection for `/api/workspace`. Shares the exact same content fingerprint as the client receipt. */
export function ownerAcceptanceReceipt(workspace: Workspace): OwnerAcceptanceReceipt {
  const canonical = canonicalAcceptedTermsPayload(workspace);
  const originalAgreementCents = canonical.agreement ? canonical.agreement.amountCents : 0;
  const acceptedExtrasCents = canonical.totalAcceptedCents - originalAgreementCents;
  const proposalById = new Map(workspace.proposals.map(proposal => [proposal.id, proposal]));

  const acceptedExtras: OwnerAcceptedExtra[] = canonical.acceptedExtras.map(extra => {
    const source = proposalById.get(extra.id);
    return {
      ...extra,
      draftProvenance: source ? ownerDraftProvenance(source) : 'simulation',
    };
  });

  const changeHistory: OwnerChangeHistoryEntry[] = workspace.proposals.map(proposal => ({
    id: proposal.id,
    status: proposal.status,
    amountCents: proposal.amountCents,
    deliverables: [...proposal.deliverables],
    approvedAt: proposal.approvedAt ?? null,
    acceptedAt: proposal.status === 'accepted' ? (proposal.acceptedAt ?? null) : null,
    clientExplanation: normalizeExplanation(proposal.clientExplanation),
    draftProvenance: ownerDraftProvenance(proposal),
  }));

  return {
    schemaVersion: 1,
    mode: workspace.mode,
    currency: 'USD',
    status: workspace.agreementStatus === 'accepted' ? 'accepted' : 'pending-agreement',
    acceptanceNotice: ACCEPTANCE_NOTICE,
    fingerprint: acceptedTermsFingerprint(workspace),
    agreedScope: canonical.agreement,
    acceptedExtras,
    totals: {
      originalAgreementCents,
      acceptedExtrasCents,
      totalAcceptedCents: canonical.totalAcceptedCents,
    },
    changeHistory,
    paymentStatus: buildPaymentStatus(workspace, true),
  };
}
