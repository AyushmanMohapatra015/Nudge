import { money, reminderGate, utcDate, type Invoice, type InvoiceStatus, type Policies, type Workspace } from './domain';
import { ownerAnalytics } from './owner-analytics';

const DAY_MS = 86_400_000;

export type ReminderBlockerCode =
  | 'pending_reminder'
  | 'not_receivable'
  | 'not_overdue'
  | 'protected_client'
  | 'reminder_limit_reached'
  | 'promise_paused'
  | 'cooldown_active';

export type CollectionsTone = 'gentle' | 'firm' | 'final';

export type ScopeTarget = 'base' | 'extra' | 'example';

export type InvoiceGateAnalysis = {
  invoiceId: string;
  status: InvoiceStatus;
  amountCents: number;
  outstandingCents: number;
  dueDate: string;
  scopeTarget: ScopeTarget;
  proposalId: string;
  overdueDays: number;
  remindersSent: number;
  reminderLimit: number;
  remainingReminders: number;
  eligibleToSendNow: boolean;
  blockerCodes: ReminderBlockerCode[];
  gateReasons: string[];
  cooldownEndsAt: string | null;
  promisePausedUntil: string | null;
  nextEligibleDate: string | null;
};

export type CollectionsFunnel = {
  acceptedAgreementCents: number;
  acceptedExtrasCents: number;
  approvedAwaitingAcceptanceCents: number;
  totalCommittedScopeCents: number;
  invoicedNonCancelledCents: number;
  collectedCents: number;
  receivableCents: number;
  overdueCents: number;
  uninvoicedCommittedCents: number;
};

export type UninvoicedAcceptedExtra = {
  proposalId: string;
  amountCents: number;
  deliverables: string[];
  acceptedAt: string | null;
};

export type CollectionsActionKind =
  | 'resolve_pending_reminder'
  | 'send_reminder_now'
  | 'send_draft_invoice'
  | 'invoice_accepted_scope'
  | 'await_cooldown_or_promise';

export type CollectionsNextAction = {
  kind: CollectionsActionKind;
  recordId: string;
  amountCents: number;
  priority: number;
  reason: string;
  earliestActionDate: string;
};

export type CollectionsSummary = {
  totalInvoices: number;
  receivableInvoiceCount: number;
  overdueInvoiceCount: number;
  eligibleReminderCount: number;
  pendingReminderCount: number;
  draftInvoiceCount: number;
  uninvoicedAcceptedExtraCount: number;
  nextActionCount: number;
};

export type CollectionsIntelligence = {
  version: number;
  mode: Workspace['mode'];
  asOf: string;
  currency: 'USD';
  funnel: CollectionsFunnel;
  invoices: InvoiceGateAnalysis[];
  uninvoicedAcceptedAgreementCents: number;
  uninvoicedAcceptedExtras: UninvoicedAcceptedExtra[];
  nextActions: CollectionsNextAction[];
  summary: CollectionsSummary;
};

export type CollectionsReminderPreview = {
  advisoryOnly: true;
  previewOnly: true;
  invoiceId: string;
  tone: CollectionsTone;
  eligibleToSendNow: boolean;
  blockerCodes: ReminderBlockerCode[];
  gateReasons: string[];
  nextEligibleDate: string | null;
  recipientEmail: string;
  subject: string;
  body: string;
  notice: string;
};

export class CollectionsNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CollectionsNotFoundError';
  }
}

const invalidData = () => new Error('Collections records require review before totals can be computed.');

function safeCents(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw invalidData();
  return value;
}

function sumCents(values: readonly number[]): number {
  return values.reduce((total, value) => safeCents(total + safeCents(value)), 0);
}

function parseCivilDate(value: string): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value ? parsed : null;
}

function dayAfter(dateStr: string): string | null {
  const parsed = parseCivilDate(dateStr);
  if (parsed === null) return null;
  return new Date(parsed + DAY_MS).toISOString().slice(0, 10);
}

function maxCivilDate(candidates: Array<string | null>): string | null {
  const valid = candidates.filter((d): d is string => d !== null && parseCivilDate(d) !== null);
  if (!valid.length) return null;
  return valid.sort().at(-1)!;
}

function sanitizeInlineText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '[link removed]')
    .replace(/\s+/g, ' ')
    .trim();
}

const HARD_BLOCKERS = new Set<ReminderBlockerCode>([
  'pending_reminder',
  'not_receivable',
  'protected_client',
  'reminder_limit_reached',
]);

export function analyzeInvoiceGate(
  invoice: Invoice,
  policies: Policies,
  promiseDate?: string,
  now: Date = new Date(),
): InvoiceGateAnalysis {
  if (!Number.isFinite(now.getTime())) throw invalidData();
  if (!Number.isSafeInteger(policies.reminderLimit) || policies.reminderLimit < 1) throw invalidData();
  if (!Number.isSafeInteger(policies.cooldownDays) || policies.cooldownDays < 1) throw invalidData();
  if (!Number.isSafeInteger(invoice.reminders) || invoice.reminders < 0) throw invalidData();

  const amountCents = safeCents(invoice.amountCents);
  const outstandingCents = safeCents(invoice.outstandingCents);
  if (outstandingCents > amountCents) throw invalidData();

  const today = utcDate(now);
  const todayMs = parseCivilDate(today);
  if (todayMs === null) throw invalidData();

  const dueMs = parseCivilDate(invoice.dueDate);
  const validPromiseDate = promiseDate && parseCivilDate(promiseDate) !== null ? promiseDate : undefined;

  const receivable = (invoice.status === 'UNPAID' || invoice.status === 'PARTIALLY_PAID') && outstandingCents > 0;
  const overdueDays = receivable && dueMs !== null ? Math.max(0, Math.floor((todayMs - dueMs) / DAY_MS)) : 0;

  let cooldownEndsAt: string | null = null;
  let cooldownDate: string | null = null;
  let cooldownActive = false;
  if (invoice.lastRemindedAt) {
    const lastMs = Date.parse(invoice.lastRemindedAt);
    if (Number.isFinite(lastMs)) {
      const endMs = lastMs + policies.cooldownDays * DAY_MS;
      cooldownEndsAt = new Date(endMs).toISOString();
      cooldownDate = cooldownEndsAt.slice(0, 10);
      cooldownActive = now.getTime() - lastMs < policies.cooldownDays * DAY_MS;
    }
  }

  const blockerCodes: ReminderBlockerCode[] = [];
  if (invoice.pendingReminder) blockerCodes.push('pending_reminder');
  if (!receivable) blockerCodes.push('not_receivable');
  if (dueMs === null || invoice.dueDate >= today) blockerCodes.push('not_overdue');
  if (policies.protectedClient) blockerCodes.push('protected_client');
  if (invoice.reminders >= policies.reminderLimit) blockerCodes.push('reminder_limit_reached');
  if (validPromiseDate && validPromiseDate >= today) blockerCodes.push('promise_paused');
  if (cooldownActive) blockerCodes.push('cooldown_active');

  const gateReasons = reminderGate(invoice, policies, validPromiseDate, now);
  const eligibleToSendNow = blockerCodes.length === 0 && gateReasons.length === 0;

  const hasHardBlocker = blockerCodes.some(code => HARD_BLOCKERS.has(code));
  const nextEligibleDate =
    hasHardBlocker || dueMs === null
      ? null
      : maxCivilDate([
          dayAfter(invoice.dueDate),
          validPromiseDate ? dayAfter(validPromiseDate) : null,
          cooldownDate,
        ]);

  const scopeTarget: ScopeTarget =
    invoice.proposalId === 'base' ? 'base' : invoice.proposalId === 'example' ? 'example' : 'extra';

  return {
    invoiceId: invoice.id,
    status: invoice.status,
    amountCents,
    outstandingCents,
    dueDate: invoice.dueDate,
    scopeTarget,
    proposalId: invoice.proposalId,
    overdueDays,
    remindersSent: invoice.reminders,
    reminderLimit: policies.reminderLimit,
    remainingReminders: Math.max(0, policies.reminderLimit - invoice.reminders),
    eligibleToSendNow,
    blockerCodes,
    gateReasons,
    cooldownEndsAt,
    promisePausedUntil: validPromiseDate && validPromiseDate >= today ? validPromiseDate : null,
    nextEligibleDate,
  };
}

export function collectionsIntelligence(workspace: Workspace, now: Date = new Date()): CollectionsIntelligence {
  // Reuse ownerAnalytics to enforce version/mode/ID uniqueness and cent validation invariants.
  const analytics = ownerAnalytics(workspace, now);
  const today = utcDate(now);

  const realInvoices = workspace.invoices.filter(invoice => invoice.proposalId !== 'example');
  const invoices = realInvoices.map(invoice =>
    analyzeInvoiceGate(invoice, workspace.policies, workspace.promiseDate, now),
  );

  const acceptedAgreementCents =
    workspace.agreementStatus === 'accepted' ? safeCents(workspace.agreement.amountCents) : 0;
  const acceptedExtrasCents = sumCents(
    workspace.proposals.filter(p => p.status === 'accepted').map(p => p.amountCents),
  );
  const approvedAwaitingAcceptanceCents = sumCents(
    workspace.proposals.filter(p => p.status === 'approved').map(p => p.amountCents),
  );
  const totalCommittedScopeCents = safeCents(acceptedAgreementCents + acceptedExtrasCents);

  const nonCancelledInvoices = realInvoices.filter(invoice => invoice.status !== 'CANCELLED');
  const invoicedNonCancelledCents = sumCents(nonCancelledInvoices.map(invoice => invoice.amountCents));
  const collectedCents = sumCents(
    realInvoices
      .filter(invoice => invoice.status === 'PAID' || invoice.status === 'PARTIALLY_PAID')
      .map(invoice => safeCents(invoice.amountCents - invoice.outstandingCents)),
  );
  const receivableCents = sumCents(
    realInvoices
      .filter(invoice => (invoice.status === 'UNPAID' || invoice.status === 'PARTIALLY_PAID') && invoice.outstandingCents > 0)
      .map(invoice => invoice.outstandingCents),
  );
  const overdueCents = sumCents(
    invoices
      .filter(inv => (inv.status === 'UNPAID' || inv.status === 'PARTIALLY_PAID') && inv.outstandingCents > 0 && inv.overdueDays > 0)
      .map(inv => inv.outstandingCents),
  );

  const invoicedProposalIds = new Set(nonCancelledInvoices.map(invoice => invoice.proposalId));
  const uninvoicedAcceptedAgreementCents =
    workspace.agreementStatus === 'accepted' && !invoicedProposalIds.has('base')
      ? safeCents(workspace.agreement.amountCents)
      : 0;

  const uninvoicedAcceptedExtras: UninvoicedAcceptedExtra[] = workspace.proposals
    .filter(p => p.status === 'accepted' && !invoicedProposalIds.has(p.id))
    .map(p => ({
      proposalId: p.id,
      amountCents: safeCents(p.amountCents),
      deliverables: [...p.deliverables],
      acceptedAt: p.acceptedAt ?? null,
    }));

  const uninvoicedCommittedCents = safeCents(
    uninvoicedAcceptedAgreementCents + sumCents(uninvoicedAcceptedExtras.map(extra => extra.amountCents)),
  );

  const nextActions: CollectionsNextAction[] = [];
  for (const inv of invoices) {
    if (inv.blockerCodes.includes('pending_reminder')) {
      nextActions.push({
        kind: 'resolve_pending_reminder',
        recordId: inv.invoiceId,
        amountCents: inv.outstandingCents,
        priority: 1,
        reason: 'Resolve uncertain prior reminder delivery before any further follow-up.',
        earliestActionDate: today,
      });
    } else if (inv.eligibleToSendNow) {
      nextActions.push({
        kind: 'send_reminder_now',
        recordId: inv.invoiceId,
        amountCents: inv.outstandingCents,
        priority: 2,
        reason: `Invoice is ${inv.overdueDays} day(s) overdue and passes all reminder policy gates.`,
        earliestActionDate: today,
      });
    } else if (inv.status === 'DRAFT') {
      nextActions.push({
        kind: 'send_draft_invoice',
        recordId: inv.invoiceId,
        amountCents: inv.amountCents,
        priority: 3,
        reason: 'Draft invoice has not been sent to the client yet.',
        earliestActionDate: today,
      });
    } else if (inv.nextEligibleDate !== null) {
      nextActions.push({
        kind: 'await_cooldown_or_promise',
        recordId: inv.invoiceId,
        amountCents: inv.outstandingCents,
        priority: 5,
        reason: inv.gateReasons[0] || 'Waiting for due date, cooldown, or payment promise window.',
        earliestActionDate: inv.nextEligibleDate,
      });
    }
  }

  if (uninvoicedAcceptedAgreementCents > 0) {
    nextActions.push({
      kind: 'invoice_accepted_scope',
      recordId: 'base',
      amountCents: uninvoicedAcceptedAgreementCents,
      priority: 4,
      reason: 'Accepted original agreement has no active invoice yet.',
      earliestActionDate: today,
    });
  }
  for (const extra of uninvoicedAcceptedExtras) {
    nextActions.push({
      kind: 'invoice_accepted_scope',
      recordId: extra.proposalId,
      amountCents: extra.amountCents,
      priority: 4,
      reason: 'Client-accepted additional work has no active invoice yet.',
      earliestActionDate: today,
    });
  }

  nextActions.sort(
    (a, b) => a.priority - b.priority || b.amountCents - a.amountCents || a.recordId.localeCompare(b.recordId),
  );

  return {
    version: analytics.version,
    mode: analytics.mode,
    asOf: analytics.asOf,
    currency: 'USD',
    funnel: {
      acceptedAgreementCents,
      acceptedExtrasCents,
      approvedAwaitingAcceptanceCents,
      totalCommittedScopeCents,
      invoicedNonCancelledCents,
      collectedCents,
      receivableCents,
      overdueCents,
      uninvoicedCommittedCents,
    },
    invoices,
    uninvoicedAcceptedAgreementCents,
    uninvoicedAcceptedExtras,
    nextActions,
    summary: {
      totalInvoices: invoices.length,
      receivableInvoiceCount: invoices.filter(
        inv => (inv.status === 'UNPAID' || inv.status === 'PARTIALLY_PAID') && inv.outstandingCents > 0,
      ).length,
      overdueInvoiceCount: invoices.filter(inv => inv.overdueDays > 0).length,
      eligibleReminderCount: invoices.filter(inv => inv.eligibleToSendNow).length,
      pendingReminderCount: invoices.filter(inv => inv.blockerCodes.includes('pending_reminder')).length,
      draftInvoiceCount: invoices.filter(inv => inv.status === 'DRAFT').length,
      uninvoicedAcceptedExtraCount: uninvoicedAcceptedExtras.length,
      nextActionCount: nextActions.length,
    },
  };
}

export function previewCollectionsReminder(
  workspace: Workspace,
  invoiceId: string,
  tone: CollectionsTone = 'gentle',
  now: Date = new Date(),
): CollectionsReminderPreview {
  const invoice = workspace.invoices.find(item => item.id === invoiceId && item.proposalId !== 'example');
  if (!invoice) {
    throw new CollectionsNotFoundError('Invoice not found in this workspace.');
  }

  const gate = analyzeInvoiceGate(invoice, workspace.policies, workspace.promiseDate, now);
  const safeInvoiceId = sanitizeInlineText(invoice.id);
  const safeClientName = sanitizeInlineText(workspace.agreement.clientName) || 'there';
  const safeTitle = sanitizeInlineText(workspace.agreement.title) || 'your project';

  let scopeDescription = safeTitle;
  if (invoice.proposalId !== 'base') {
    const proposal = workspace.proposals.find(p => p.id === invoice.proposalId);
    if (proposal && proposal.deliverables.length > 0) {
      const cleaned = proposal.deliverables.map(sanitizeInlineText).filter(Boolean).join('; ');
      if (cleaned) scopeDescription = cleaned;
    }
  }

  const balanceLabel = money(gate.outstandingCents);
  const dueLabel = sanitizeInlineText(gate.dueDate);
  const overdueFragment =
    gate.overdueDays > 0 ? ` (${gate.overdueDays} day${gate.overdueDays === 1 ? '' : 's'} past due)` : '';

  let subject: string;
  let body: string;

  if (tone === 'gentle') {
    subject = `Friendly payment check-in for invoice ${safeInvoiceId} (${balanceLabel})`;
    body = `Hi ${safeClientName}, just checking in on invoice ${safeInvoiceId} for ${scopeDescription}. The remaining balance is ${balanceLabel} USD, originally due ${dueLabel}${overdueFragment}. Please let me know if you need anything from my side or when we can expect payment.`;
  } else if (tone === 'firm') {
    subject = `Payment follow-up: invoice ${safeInvoiceId} (${balanceLabel} USD)`;
    body = `Hi ${safeClientName}, following up on invoice ${safeInvoiceId} for ${scopeDescription}. A balance of ${balanceLabel} USD remains open from the ${dueLabel} due date${overdueFragment}. Please arrange payment or reply with a confirmed payment date.`;
  } else {
    subject = `Final payment reminder: invoice ${safeInvoiceId} (${balanceLabel} USD)`;
    body = `Hi ${safeClientName}, this is a final reminder regarding invoice ${safeInvoiceId} for ${scopeDescription}. The outstanding balance of ${balanceLabel} USD was due on ${dueLabel}${overdueFragment}. Please settle this balance promptly or confirm a firm payment date so we can keep work on track.`;
  }

  return {
    advisoryOnly: true,
    previewOnly: true,
    invoiceId: invoice.id,
    tone,
    eligibleToSendNow: gate.eligibleToSendNow,
    blockerCodes: gate.blockerCodes,
    gateReasons: gate.gateReasons,
    nextEligibleDate: gate.nextEligibleDate,
    recipientEmail: sanitizeInlineText(invoice.recipientEmail || workspace.agreement.clientEmail),
    subject,
    body,
    notice:
      'Preview only. No reminder was sent or saved. Sending still requires explicit owner approval via the draftReminder -> sendReminder workflow.',
  };
}
