import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  acceptedTermsFingerprint,
  canonicalAcceptedTermsPayload,
  canonicalJson,
  clientAcceptanceReceipt,
  ownerAcceptanceReceipt,
  type CanonicalAcceptedAgreement,
  type CanonicalAcceptedExtra,
  type OwnerChangeHistoryEntry,
  type OwnerDraftProvenance,
  type ReceiptFingerprint,
  type ReceiptPaymentStatus,
} from './acceptance-receipt';
import type { ClientExplanation, Workspace } from './domain';
import {
  formatUsdFromCents,
  submittedReceiptSchema,
  type SubmittedReceipt,
} from './receipt-export';

export type DossierAudience = 'owner' | 'client';

export type DossierTimelineEntry = {
  entryType: 'agreement' | 'change_order';
  id: string;
  status: string;
  amountCents: number;
  amountUsd: string;
  runningAcceptedTotalCents: number;
  runningAcceptedTotalUsd: string;
  includedInFingerprint: boolean;
  title?: string;
  clauses?: { id: string; text: string }[];
  deliverables?: string[];
  timestamp: string | null;
  clientExplanation: ClientExplanation | null;
  draftProvenance?: OwnerDraftProvenance;
};

export type AcceptanceDossier = {
  schemaVersion: 1;
  audience: DossierAudience;
  documentTitle: 'Client Acceptance Record' | 'Owner Audit Dossier';
  mode: Workspace['mode'];
  currency: 'USD';
  status: 'pending-agreement' | 'accepted';
  acceptanceNotice: string;
  disclaimer: string;
  fingerprint: ReceiptFingerprint;
  agreedScope: CanonicalAcceptedAgreement | null;
  totals: {
    originalAgreementCents: number;
    originalAgreementUsd: string;
    acceptedExtrasCents: number;
    acceptedExtrasUsd: string;
    totalAcceptedCents: number;
    totalAcceptedUsd: string;
  };
  timeline: DossierTimelineEntry[];
  paymentStatus: ReceiptPaymentStatus;
};

export type AgreementFieldChange = {
  field: 'agreedScope' | 'title' | 'clientName' | 'clientEmail' | 'amountCents' | 'clauses' | 'acceptedAt';
  before: unknown;
  after: unknown;
};

export type ModifiedExtraDiff = {
  id: string;
  before: CanonicalAcceptedExtra;
  after: CanonicalAcceptedExtra;
  deltaCents: number;
};

export type ReceiptDiffReport = {
  hasChanges: boolean;
  fingerprintMatch: boolean;
  baseFingerprint: string;
  targetFingerprint: string;
  agreementChanged: boolean;
  agreementFieldChanges: AgreementFieldChange[];
  addedExtras: CanonicalAcceptedExtra[];
  removedExtras: CanonicalAcceptedExtra[];
  modifiedExtras: ModifiedExtraDiff[];
  baseTotalAcceptedCents: number;
  targetTotalAcceptedCents: number;
  netDeltaCents: number;
  netDeltaUsd: string;
  disclaimer: string;
};

export const GENESIS_PREVIOUS_HASH = '0'.repeat(64);
const SHA256_HEX = /^[a-f0-9]{64}$/;

const isoDatetimeSchema = z
  .string()
  .min(10)
  .max(64)
  .refine(
    value => {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
    },
    'Timestamp must be a canonical UTC ISO-8601 datetime string.',
  );

export const acceptanceChainEntrySchema = z
  .object({
    seq: z.number().int().min(1),
    recordedAt: isoDatetimeSchema,
    previousHash: z.string().regex(SHA256_HEX),
    payloadHash: z.string().regex(SHA256_HEX),
    totalAcceptedCents: z.number().int().min(0),
    chainHash: z.string().regex(SHA256_HEX),
  })
  .strict();

export type AcceptanceChainEntry = z.infer<typeof acceptanceChainEntrySchema>;

export type AcceptanceChainVerification = {
  valid: boolean;
  entryCount: number;
  brokenAtSeq: number | null;
  reason: string | null;
  latestPayloadHash: string | null;
  matchesLiveWorkspace: boolean | null;
  disclaimer: string;
};

const DOSSIER_DIFF_DISCLAIMER =
  'Compares canonical copies of accepted scope terms and accepted extras only. Does not authenticate historical state on its own or constitute a verified legal signature.';

const CHAIN_VERIFICATION_DISCLAIMER =
  'Verifies internal SHA-256 hash-chain continuity across submitted snapshot entries. Confirms tamper-evidence within the provided chain only; does not independently authenticate external timestamps or constitute a verified legal signature.';

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatSignedUsdDelta(deltaCents: number): string {
  if (deltaCents === 0) return formatUsdFromCents(0);
  const abs = formatUsdFromCents(Math.abs(deltaCents));
  return deltaCents > 0 ? `+${abs}` : `-${abs}`;
}

function parseSortableTimestamp(timestamp: string | null): number | null {
  if (!timestamp) return null;
  const parsed = Date.parse(timestamp);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Builds a chronological cumulative acceptance dossier for either the owner or client.
 * When audience === 'client', sources exclusively from clientAcceptanceReceipt(workspace)
 * so zero owner-private fields or drafts can ever leak.
 */
export function buildAcceptanceDossier(
  workspace: Workspace,
  audience: DossierAudience,
): AcceptanceDossier {
  const receipt =
    audience === 'client'
      ? clientAcceptanceReceipt(workspace)
      : ownerAcceptanceReceipt(workspace);

  type RawTimelineItem = Omit<DossierTimelineEntry, 'runningAcceptedTotalCents' | 'runningAcceptedTotalUsd'>;
  const rawItems: RawTimelineItem[] = [];

  if (receipt.agreedScope) {
    const agreementItem: RawTimelineItem = {
      entryType: 'agreement',
      id: 'agreement',
      status: 'accepted',
      amountCents: receipt.agreedScope.amountCents,
      amountUsd: formatUsdFromCents(receipt.agreedScope.amountCents),
      includedInFingerprint: true,
      title: receipt.agreedScope.title,
      clauses: receipt.agreedScope.clauses.map(clause => ({ id: clause.id, text: clause.text })),
      timestamp: receipt.agreedScope.acceptedAt,
      clientExplanation: null,
      ...(audience === 'owner' ? { draftProvenance: 'manual' as const } : {}),
    };
    rawItems.push(agreementItem);
  }

  for (const entry of receipt.changeHistory) {
    const ownerEntry = audience === 'owner' ? (entry as OwnerChangeHistoryEntry) : null;
    const changeItem: RawTimelineItem = {
      entryType: 'change_order',
      id: entry.id,
      status: entry.status,
      amountCents: entry.amountCents,
      amountUsd: formatUsdFromCents(entry.amountCents),
      includedInFingerprint: entry.status === 'accepted',
      deliverables: [...entry.deliverables],
      timestamp: entry.acceptedAt ?? entry.approvedAt ?? null,
      clientExplanation: entry.clientExplanation
        ? {
            message: entry.clientExplanation.message,
            references: entry.clientExplanation.references.map(ref => ({ id: ref.id, text: ref.text })),
          }
        : null,
      ...(ownerEntry ? { draftProvenance: ownerEntry.draftProvenance } : {}),
    };
    rawItems.push(changeItem);
  }

  rawItems.sort((a, b) => {
    const ta = parseSortableTimestamp(a.timestamp);
    const tb = parseSortableTimestamp(b.timestamp);
    if (ta !== null && tb !== null && ta !== tb) return ta - tb;
    if (ta !== null && tb === null) return -1;
    if (ta === null && tb !== null) return 1;
    if (a.entryType !== b.entryType) return a.entryType === 'agreement' ? -1 : 1;
    return a.id.localeCompare(b.id);
  });

  let runningAcceptedTotalCents: number = 0;
  const timeline: DossierTimelineEntry[] = rawItems.map(item => {
    if (item.includedInFingerprint) {
      runningAcceptedTotalCents += item.amountCents;
    }
    return {
      ...item,
      runningAcceptedTotalCents,
      runningAcceptedTotalUsd: formatUsdFromCents(runningAcceptedTotalCents),
    };
  });

  return {
    schemaVersion: 1,
    audience,
    documentTitle: audience === 'client' ? 'Client Acceptance Record' : 'Owner Audit Dossier',
    mode: receipt.mode,
    currency: receipt.currency,
    status: receipt.status,
    acceptanceNotice: receipt.acceptanceNotice,
    disclaimer: receipt.fingerprint.disclaimer,
    fingerprint: receipt.fingerprint,
    agreedScope: receipt.agreedScope,
    totals: {
      originalAgreementCents: receipt.totals.originalAgreementCents,
      originalAgreementUsd: formatUsdFromCents(receipt.totals.originalAgreementCents),
      acceptedExtrasCents: receipt.totals.acceptedExtrasCents,
      acceptedExtrasUsd: formatUsdFromCents(receipt.totals.acceptedExtrasCents),
      totalAcceptedCents: receipt.totals.totalAcceptedCents,
      totalAcceptedUsd: formatUsdFromCents(receipt.totals.totalAcceptedCents),
    },
    timeline,
    paymentStatus: receipt.paymentStatus,
  };
}

/**
 * Renders a self-contained, XSS-safe, print-ready HTML document with zero scripts or external assets.
 */
export function renderPrintableAcceptanceHtml(dossier: AcceptanceDossier): string {
  const isOwner = dossier.audience === 'owner';
  const titleSuffix = dossier.agreedScope ? ` — ${dossier.agreedScope.title}` : '';
  const pageTitle = escapeHtml(`${dossier.documentTitle}${titleSuffix}`);

  const agreementHtml = dossier.agreedScope
    ? `<section class="section">
  <h2>Accepted Project Agreement</h2>
  <dl class="meta-grid">
    <div><dt>Project</dt><dd>${escapeHtml(dossier.agreedScope.title)}</dd></div>
    <div><dt>Client</dt><dd>${escapeHtml(dossier.agreedScope.clientName)} (${escapeHtml(dossier.agreedScope.clientEmail)})</dd></div>
    <div><dt>Agreed Amount</dt><dd>${escapeHtml(formatUsdFromCents(dossier.agreedScope.amountCents))} (${dossier.agreedScope.amountCents} cents)</dd></div>
    <div><dt>Accepted At</dt><dd>${escapeHtml(dossier.agreedScope.acceptedAt ?? 'Not recorded')}</dd></div>
  </dl>
  <table>
    <thead><tr><th>Clause</th><th>Scope Term</th></tr></thead>
    <tbody>
      ${dossier.agreedScope.clauses
        .map(
          clause =>
            `<tr><td class="mono">${escapeHtml(clause.id)}</td><td>${escapeHtml(clause.text)}</td></tr>`,
        )
        .join('\n      ')}
    </tbody>
  </table>
</section>`
    : `<section class="section">
  <h2>Accepted Project Agreement</h2>
  <p class="muted">Agreement is currently pending client acceptance and is excluded from the accepted-terms fingerprint.</p>
</section>`;

  const timelineRows = dossier.timeline.length
    ? dossier.timeline
        .map(entry => {
          const summaryText =
            entry.entryType === 'agreement'
              ? entry.title ?? 'Original agreement'
              : (entry.deliverables ?? []).join('; ');
          const explanationBlock = entry.clientExplanation
            ? `<div class="subnote">${escapeHtml(entry.clientExplanation.message)}</div>`
            : '';
          const provenanceCell = isOwner
            ? `<td class="mono">${escapeHtml(entry.draftProvenance ?? '')}</td>`
            : '';
          return `<tr>
        <td class="mono">${escapeHtml(entry.entryType)}</td>
        <td class="mono">${escapeHtml(entry.id)}</td>
        <td><span class="badge">${escapeHtml(entry.status)}</span></td>
        <td>${escapeHtml(summaryText)}${explanationBlock}</td>
        ${provenanceCell}
        <td class="num">${escapeHtml(entry.amountUsd)}<div class="subnote">${entry.amountCents} c</div></td>
        <td class="num">${escapeHtml(entry.runningAcceptedTotalUsd)}<div class="subnote">${entry.runningAcceptedTotalCents} c</div></td>
        <td class="mono">${escapeHtml(entry.timestamp ?? '—')}</td>
      </tr>`;
        })
        .join('\n      ')
    : `<tr><td colspan="${isOwner ? 8 : 7}" class="muted">No accepted terms or change-order history recorded yet.</td></tr>`;

  const invoiceRows = dossier.paymentStatus.invoices.length
    ? dossier.paymentStatus.invoices
        .map(
          inv => `<tr>
        <td class="mono">${escapeHtml(inv.id)}</td>
        <td class="mono">${escapeHtml(inv.scopeTarget)}</td>
        <td><span class="badge">${escapeHtml(inv.status)}</span></td>
        <td class="num">${escapeHtml(formatUsdFromCents(inv.amountCents))} (${inv.amountCents} c)</td>
        <td class="num">${escapeHtml(formatUsdFromCents(inv.outstandingCents))} (${inv.outstandingCents} c)</td>
      </tr>`,
        )
        .join('\n      ')
    : '<tr><td colspan="5" class="muted">No invoices recorded for this audience view.</td></tr>';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${pageTitle}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #111827; background: #ffffff; line-height: 1.5; font-size: 14px; }
    .container { max-width: 960px; margin: 0 auto; }
    header { border-bottom: 2px solid #111827; padding-bottom: 16px; margin-bottom: 24px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap; }
    h1 { margin: 0 0 6px; font-size: 24px; letter-spacing: -0.02em; }
    h2 { margin: 0 0 12px; font-size: 16px; text-transform: uppercase; letter-spacing: 0.04em; color: #374151; }
    .eyebrow { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #4b5563; margin: 0 0 4px; }
    .pill-row { display: flex; gap: 8px; flex-wrap: wrap; }
    .badge { display: inline-block; padding: 2px 8px; border: 1px solid #d1d5db; border-radius: 999px; font-size: 12px; font-weight: 600; background: #f9fafb; color: #111827; }
    .section { margin-bottom: 24px; page-break-inside: avoid; }
    .callout { border: 1px solid #d1d5db; background: #f9fafb; border-radius: 8px; padding: 14px 16px; margin-bottom: 20px; }
    .hash { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; word-break: break-all; background: #ffffff; border: 1px solid #e5e7eb; padding: 8px 10px; border-radius: 6px; margin: 8px 0; }
    .totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; margin-bottom: 20px; }
    .total-card { border: 1px solid #d1d5db; border-radius: 8px; padding: 12px 14px; }
    .total-card .label { font-size: 12px; color: #4b5563; margin-bottom: 4px; }
    .total-card .value { font-size: 18px; font-weight: 700; }
    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px 16px; margin: 0 0 14px; }
    .meta-grid dt { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #6b7280; }
    .meta-grid dd { margin: 2px 0 0; font-weight: 500; }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
    th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #f3f4f6; font-weight: 600; }
    .num { text-align: right; white-space: nowrap; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
    .subnote { font-size: 11px; color: #6b7280; margin-top: 3px; }
    .muted { color: #6b7280; }
    footer { border-top: 1px solid #d1d5db; padding-top: 14px; margin-top: 28px; font-size: 12px; color: #4b5563; }
    @media print {
      body { padding: 0; font-size: 12px; }
      .callout, .total-card { break-inside: avoid; }
      table { page-break-inside: auto; }
      tr { page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <p class="eyebrow">Nudge Acceptance Dossier · ${escapeHtml(dossier.audience.toUpperCase())} VIEW</p>
        <h1>${escapeHtml(dossier.documentTitle)}</h1>
        <p class="muted">${escapeHtml(dossier.acceptanceNotice)}</p>
      </div>
      <div class="pill-row">
        <span class="badge">Mode: ${escapeHtml(dossier.mode)}</span>
        <span class="badge">Status: ${escapeHtml(dossier.status)}</span>
        <span class="badge">Currency: ${escapeHtml(dossier.currency)}</span>
      </div>
    </header>

    <section class="callout">
      <h2>Accepted-Terms Content Fingerprint (${escapeHtml(dossier.fingerprint.algorithm.toUpperCase())})</h2>
      <div class="hash">${escapeHtml(dossier.fingerprint.value)}</div>
      <p class="subnote">Scope: ${escapeHtml(dossier.fingerprint.scope)}</p>
      <p class="muted">${escapeHtml(dossier.disclaimer)}</p>
    </section>

    <section class="totals" aria-label="Accepted Scope Totals">
      <div class="total-card"><div class="label">Original Agreement</div><div class="value">${escapeHtml(dossier.totals.originalAgreementUsd)}</div><div class="subnote">${dossier.totals.originalAgreementCents} cents</div></div>
      <div class="total-card"><div class="label">Accepted Extras</div><div class="value">${escapeHtml(dossier.totals.acceptedExtrasUsd)}</div><div class="subnote">${dossier.totals.acceptedExtrasCents} cents</div></div>
      <div class="total-card"><div class="label">Total Accepted Scope</div><div class="value">${escapeHtml(dossier.totals.totalAcceptedUsd)}</div><div class="subnote">${dossier.totals.totalAcceptedCents} cents</div></div>
    </section>

    ${agreementHtml}

    <section class="section">
      <h2>Chronological Acceptance &amp; Change-Order Timeline</h2>
      <table>
        <thead>
          <tr>
            <th>Type</th>
            <th>ID</th>
            <th>Status</th>
            <th>Scope / Deliverables</th>
            ${isOwner ? '<th>Provenance</th>' : ''}
            <th class="num">Amount</th>
            <th class="num">Running Accepted</th>
            <th>Timestamp</th>
          </tr>
        </thead>
        <tbody>
          ${timelineRows}
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2>Mutable Payment &amp; Invoice Status</h2>
      <p class="muted">${escapeHtml(dossier.paymentStatus.note)}</p>
      <table>
        <thead>
          <tr>
            <th>Invoice ID</th>
            <th>Scope Target</th>
            <th>Status</th>
            <th class="num">Amount</th>
            <th class="num">Outstanding</th>
          </tr>
        </thead>
        <tbody>
          ${invoiceRows}
        </tbody>
      </table>
    </section>

    <footer>
      <p><strong>Notice:</strong> ${escapeHtml(dossier.acceptanceNotice)}</p>
      <p><strong>Fingerprint Disclaimer:</strong> ${escapeHtml(dossier.disclaimer)}</p>
    </footer>
  </div>
</body>
</html>
`;
}

function normalizeExtraForDiff(extra: SubmittedReceipt['acceptedExtras'][number]): CanonicalAcceptedExtra {
  return {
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
  };
}

/**
 * Validates and compares two submitted receipt copies field-by-field across agreedScope,
 * acceptedExtras, totalAcceptedCents, and content fingerprint.
 */
export function diffAcceptanceReceipts(
  baseReceiptInput: unknown,
  targetReceiptInput: unknown,
): ReceiptDiffReport {
  const base = submittedReceiptSchema.parse(baseReceiptInput);
  const target = submittedReceiptSchema.parse(targetReceiptInput);

  const agreementFieldChanges: AgreementFieldChange[] = [];
  if (base.agreedScope === null && target.agreedScope !== null) {
    agreementFieldChanges.push({ field: 'agreedScope', before: null, after: target.agreedScope });
  } else if (base.agreedScope !== null && target.agreedScope === null) {
    agreementFieldChanges.push({ field: 'agreedScope', before: base.agreedScope, after: null });
  } else if (base.agreedScope !== null && target.agreedScope !== null) {
    const scalarFields = ['title', 'clientName', 'clientEmail', 'amountCents', 'acceptedAt'] as const;
    for (const field of scalarFields) {
      if (base.agreedScope[field] !== target.agreedScope[field]) {
        agreementFieldChanges.push({
          field,
          before: base.agreedScope[field],
          after: target.agreedScope[field],
        });
      }
    }
    if (canonicalJson(base.agreedScope.clauses) !== canonicalJson(target.agreedScope.clauses)) {
      agreementFieldChanges.push({
        field: 'clauses',
        before: base.agreedScope.clauses,
        after: target.agreedScope.clauses,
      });
    }
  }

  const baseById = new Map<string, CanonicalAcceptedExtra>(
    base.acceptedExtras.map(extra => [extra.id, normalizeExtraForDiff(extra)]),
  );
  const targetById = new Map<string, CanonicalAcceptedExtra>(
    target.acceptedExtras.map(extra => [extra.id, normalizeExtraForDiff(extra)]),
  );

  const addedExtras: CanonicalAcceptedExtra[] = [];
  const removedExtras: CanonicalAcceptedExtra[] = [];
  const modifiedExtras: ModifiedExtraDiff[] = [];

  for (const [id, targetExtra] of targetById.entries()) {
    const baseExtra = baseById.get(id);
    if (!baseExtra) {
      addedExtras.push(targetExtra);
    } else if (canonicalJson(baseExtra) !== canonicalJson(targetExtra)) {
      modifiedExtras.push({
        id,
        before: baseExtra,
        after: targetExtra,
        deltaCents: targetExtra.amountCents - baseExtra.amountCents,
      });
    }
  }

  for (const [id, baseExtra] of baseById.entries()) {
    if (!targetById.has(id)) {
      removedExtras.push(baseExtra);
    }
  }

  addedExtras.sort((a, b) => a.id.localeCompare(b.id));
  removedExtras.sort((a, b) => a.id.localeCompare(b.id));
  modifiedExtras.sort((a, b) => a.id.localeCompare(b.id));

  const agreementChanged = agreementFieldChanges.length > 0;
  const fingerprintMatch = base.fingerprint.value === target.fingerprint.value;
  const netDeltaCents = target.totals.totalAcceptedCents - base.totals.totalAcceptedCents;
  const hasChanges =
    !fingerprintMatch ||
    agreementChanged ||
    addedExtras.length > 0 ||
    removedExtras.length > 0 ||
    modifiedExtras.length > 0 ||
    netDeltaCents !== 0;

  return {
    hasChanges,
    fingerprintMatch,
    baseFingerprint: base.fingerprint.value,
    targetFingerprint: target.fingerprint.value,
    agreementChanged,
    agreementFieldChanges,
    addedExtras,
    removedExtras,
    modifiedExtras,
    baseTotalAcceptedCents: base.totals.totalAcceptedCents,
    targetTotalAcceptedCents: target.totals.totalAcceptedCents,
    netDeltaCents,
    netDeltaUsd: formatSignedUsdDelta(netDeltaCents),
    disclaimer: DOSSIER_DIFF_DISCLAIMER,
  };
}

function computeChainHash(fields: {
  seq: number;
  recordedAt: string;
  previousHash: string;
  payloadHash: string;
  totalAcceptedCents: number;
}): string {
  return createHash('sha256').update(canonicalJson(fields), 'utf8').digest('hex');
}

/**
 * Appends a new tamper-evident snapshot entry to an acceptance hash-chain without mutating the input array.
 */
export function appendAcceptanceChainEntry(
  chain: readonly AcceptanceChainEntry[],
  workspace: Workspace,
  recordedAt: string = new Date().toISOString(),
): AcceptanceChainEntry[] {
  const validTimestamp = isoDatetimeSchema.parse(recordedAt);
  if (chain.length > 0) {
    const check = verifyAcceptanceChain(chain);
    if (!check.valid) {
      throw new Error(`Cannot append to an invalid acceptance chain: ${check.reason ?? 'integrity error'}`);
    }
    const previousTime = Date.parse(chain[chain.length - 1].recordedAt);
    if (Date.parse(validTimestamp) < previousTime) {
      throw new Error('recordedAt must be greater than or equal to the previous chain entry timestamp.');
    }
  }

  const seq = chain.length + 1;
  const previousHash = chain.length === 0 ? GENESIS_PREVIOUS_HASH : chain[chain.length - 1].chainHash;
  const payloadHash = acceptedTermsFingerprint(workspace).value;
  const totalAcceptedCents = canonicalAcceptedTermsPayload(workspace).totalAcceptedCents;
  const chainHash = computeChainHash({
    seq,
    recordedAt: validTimestamp,
    previousHash,
    payloadHash,
    totalAcceptedCents,
  });

  return [
    ...chain,
    {
      seq,
      recordedAt: validTimestamp,
      previousHash,
      payloadHash,
      totalAcceptedCents,
      chainHash,
    },
  ];
}

/**
 * Verifies monotonic sequence numbering, non-decreasing timestamps, previousHash linkage,
 * and recomputed SHA-256 chainHash values across a submitted acceptance hash-chain.
 */
export function verifyAcceptanceChain(
  entriesInput: unknown,
  liveWorkspace?: Workspace,
): AcceptanceChainVerification {
  const entries = z.array(acceptanceChainEntrySchema).max(1000).parse(entriesInput);
  if (entries.length === 0) {
    return {
      valid: false,
      entryCount: 0,
      brokenAtSeq: null,
      reason: 'Acceptance chain must contain at least one entry.',
      latestPayloadHash: null,
      matchesLiveWorkspace: null,
      disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
    };
  }

  for (let i: number = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const expectedSeq = i + 1;
    if (entry.seq !== expectedSeq) {
      return {
        valid: false,
        entryCount: entries.length,
        brokenAtSeq: entry.seq,
        reason: `Expected monotonic sequence ${expectedSeq}, received ${entry.seq}.`,
        latestPayloadHash: null,
        matchesLiveWorkspace: null,
        disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
      };
    }

    if (i === 0) {
      if (entry.previousHash !== GENESIS_PREVIOUS_HASH) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: entry.seq,
          reason: 'Sequence 1 must reference the 64-zero genesis previousHash.',
          latestPayloadHash: null,
          matchesLiveWorkspace: null,
          disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
        };
      }
    } else {
      const prev = entries[i - 1];
      if (entry.previousHash === GENESIS_PREVIOUS_HASH) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: entry.seq,
          reason: 'Genesis previousHash is not permitted after sequence 1.',
          latestPayloadHash: null,
          matchesLiveWorkspace: null,
          disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
        };
      }
      if (entry.previousHash !== prev.chainHash) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: entry.seq,
          reason: `previousHash at sequence ${entry.seq} does not match chainHash of sequence ${prev.seq}.`,
          latestPayloadHash: null,
          matchesLiveWorkspace: null,
          disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
        };
      }
      if (Date.parse(entry.recordedAt) < Date.parse(prev.recordedAt)) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: entry.seq,
          reason: `recordedAt at sequence ${entry.seq} precedes sequence ${prev.seq}.`,
          latestPayloadHash: null,
          matchesLiveWorkspace: null,
          disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
        };
      }
    }

    const expectedChainHash = computeChainHash({
      seq: entry.seq,
      recordedAt: entry.recordedAt,
      previousHash: entry.previousHash,
      payloadHash: entry.payloadHash,
      totalAcceptedCents: entry.totalAcceptedCents,
    });
    if (entry.chainHash !== expectedChainHash) {
      return {
        valid: false,
        entryCount: entries.length,
        brokenAtSeq: entry.seq,
        reason: `chainHash mismatch at sequence ${entry.seq}.`,
        latestPayloadHash: null,
        matchesLiveWorkspace: null,
        disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
      };
    }
  }

  const latestPayloadHash = entries[entries.length - 1].payloadHash;
  const matchesLiveWorkspace = liveWorkspace
    ? latestPayloadHash === acceptedTermsFingerprint(liveWorkspace).value
    : null;

  return {
    valid: true,
    entryCount: entries.length,
    brokenAtSeq: null,
    reason: null,
    latestPayloadHash,
    matchesLiveWorkspace,
    disclaimer: CHAIN_VERIFICATION_DISCLAIMER,
  };
}
