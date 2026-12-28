'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  FileText,
  MessageSquare,
  Receipt,
  Scale,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { Analysis, ClientExplanation, Invoice, Proposal, ScopeReview } from '@/lib/domain';
import type { OwnerDraftProvenance } from '@/lib/acceptance-receipt';
import type { ScopeHintResult } from '@/lib/scope-hints';

export type ProvenanceAudience = 'owner' | 'client';

export type EvidenceTextSpan = {
  start: number;
  end: number;
  label?: string;
};

export type ProvenanceManualPayment = {
  id: string;
  method: string;
  amountMinor: number;
  currency: string;
  referenceCode: string;
  recordedAt: string;
};

export type ProvenanceDrawerProps = {
  open: boolean;
  onClose: () => void;
  audience: ProvenanceAudience;
  currency?: string;
  agreementTitle: string;
  clauses: readonly { id: string; text: string }[];
  proposal: Pick<
    Proposal,
    'id' | 'status' | 'amountCents' | 'deliverables' | 'approvedAt' | 'acceptedAt' | 'clientExplanation'
  > & {
    request?: string;
    analysis?: Analysis;
    scopeReview?: ScopeReview;
    draftProvenance?: OwnerDraftProvenance;
  };
  evidenceSpans?: readonly EvidenceTextSpan[];
  heuristicHint?: ScopeHintResult | null;
  fingerprintSha256?: string | null;
  invoices?: readonly Invoice[];
  manualPayments?: readonly ProvenanceManualPayment[];
};

const HONEST_FINGERPRINT_WORDING: string =
  'SHA-256 content fingerprint (not a legal signature or verified identity).';

const ADVISORY_BOUNDARY_NOTE: string =
  'Advisory — human decision required. AI and heuristic signals never set prices, send invoices, or bypass human approval.';

function formatMinorSafe(amountMinor: number, currency: string): string {
  const safeMinor: number = Number.isSafeInteger(amountMinor) ? amountMinor : 0;
  try {
    const resolved = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).resolvedOptions();
    const digits: number =
      typeof resolved.maximumFractionDigits === 'number' ? resolved.maximumFractionDigits : 2;
    const divisor: number = 10 ** digits;
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(safeMinor === 0 ? 0 : safeMinor / divisor);
  } catch {
    return `${currency} ${(safeMinor / 100).toFixed(2)}`;
  }
}

/**
 * Slices a UTF-16 string by clamped, non-overlapping spans and returns pure JSX nodes
 * (never dangerouslySetInnerHTML).
 */
function renderHighlightedText(text: string, spans?: readonly EvidenceTextSpan[]): ReactNode[] {
  if (!spans || spans.length === 0) {
    return [text];
  }

  const normalized: EvidenceTextSpan[] = [];
  for (const raw of spans) {
    const start: number = Math.max(0, Math.min(text.length, Math.trunc(raw.start)));
    const end: number = Math.max(start, Math.min(text.length, Math.trunc(raw.end)));
    if (end > start) {
      normalized.push({ start, end, label: raw.label });
    }
  }
  normalized.sort((a, b) => a.start - b.start || a.end - b.end);

  const nodes: ReactNode[] = [];
  let cursor: number = 0;
  let index: number = 0;

  for (const span of normalized) {
    if (span.start < cursor) {
      continue;
    }
    if (span.start > cursor) {
      nodes.push(text.slice(cursor, span.start));
    }
    nodes.push(
      <mark
        key={`ev-${index}-${span.start}-${span.end}`}
        title={span.label ?? 'Extracted evidence span'}
        style={{ background: '#e9efce', color: '#263d33', padding: '1px 3px', borderRadius: '4px', fontWeight: 600 }}
      >
        {text.slice(span.start, span.end)}
      </mark>,
    );
    cursor = span.end;
    index += 1;
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return nodes;
}

export default function ProvenanceDrawer({
  open,
  onClose,
  audience,
  currency = 'USD',
  agreementTitle,
  clauses,
  proposal,
  evidenceSpans,
  heuristicHint,
  fingerprintSha256,
  invoices = [],
  manualPayments = [],
}: ProvenanceDrawerProps) {
  const titleId = useId();
  const descId = useId();
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const active = document.activeElement;
    previousFocusRef.current = active instanceof HTMLElement ? active : null;
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const restoreTarget = previousFocusRef.current;
      if (restoreTarget && restoreTarget.isConnected) {
        restoreTarget.focus();
      }
      previousFocusRef.current = null;
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const isOwner: boolean = audience === 'owner';

  // Strict client/owner privacy boundary: clients never see draft proposals, DRAFT/example invoices,
  // raw request text, AI analysis, scopeReview, or draftProvenance.
  const visibleInvoices: Invoice[] = invoices.filter(inv => {
    if (inv.proposalId === 'example') return false;
    if (!isOwner && inv.status === 'DRAFT') return false;
    return true;
  });

  const explanation: ClientExplanation | undefined = proposal.clientExplanation;
  const citedClauseIds = new Set<string>(
    explanation ? explanation.references.map(ref => ref.id) : [],
  );
  if (isOwner && proposal.scopeReview) {
    for (const refId of proposal.scopeReview.references) {
      citedClauseIds.add(refId);
    }
  }
  const relevantClauses =
    citedClauseIds.size > 0 ? clauses.filter(c => citedClauseIds.has(c.id)) : clauses;

  return (
    <div
      data-testid="provenance-drawer-backdrop"
      onClick={event => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(38, 61, 51, 0.36)', display: 'flex', justifyContent: 'flex-end' }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-testid="provenance-drawer"
        style={{ width: 'min(100vw, 560px)', height: '100%', background: 'var(--paper, #ffffff)', color: 'var(--ink, #263d33)', borderLeft: '1px solid var(--line, #e6e9e2)', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '-12px 0 36px rgba(38, 61, 51, 0.14)' }}
      >
        <header
          style={{ padding: '18px 20px', borderBottom: '1px solid var(--line, #e6e9e2)', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', background: '#fcfdf9' }}
        >
          <div style={{ minWidth: 0 }}>
            <p className="eyebrow" style={{ margin: '0 0 6px' }}>
              SCOPE-TO-CASH PROVENANCE · {isOwner ? 'OWNER VIEW' : 'CLIENT VIEW'}
            </p>
            <h2 id={titleId} style={{ fontSize: '18px', margin: 0 }}>
              {agreementTitle}
            </h2>
            <p id={descId} style={{ fontSize: '12px', color: 'var(--muted, #4d6047)', marginTop: '4px' }}>
              Change record {proposal.id} · Status: {proposal.status}
            </p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close provenance drawer"
            className="btn"
            style={{ flexShrink: 0, padding: '8px 10px' }}
          >
            <X size={16} aria-hidden="true" />
            <span>Close</span>
          </button>
        </header>

        <div
          style={{ flex: 1, overflowY: 'auto', padding: '18px 20px 28px', display: 'flex', flexDirection: 'column', gap: '18px' }}
        >
          {/* Authoritative Ledger State */}
          <section
            aria-label="Authoritative Ledger State"
            data-testid="provenance-authoritative-section"
            style={{ border: '1px solid #d5e2ce', borderRadius: '11px', padding: '16px', background: '#f8fbf5', display: 'flex', flexDirection: 'column', gap: '14px' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <ShieldCheck size={16} aria-hidden="true" style={{ color: 'var(--green, #2b6448)' }} />
              <h3 style={{ fontSize: '14px', margin: 0 }}>Authoritative Ledger State</h3>
              <span className="badge green">Human-approved record</span>
            </div>

            {/* 1. Original SOW Clauses */}
            <div style={{ borderTop: '1px solid #e6ece0', paddingTop: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                <FileText size={14} aria-hidden="true" />
                <strong style={{ fontSize: '12px' }}>1. Original SOW Clauses</strong>
              </div>
              {relevantClauses.length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--muted, #4d6047)' }}>No supporting clauses linked.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {relevantClauses.map(clause => (
                    <div
                      key={clause.id}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '8px 10px' }}
                    >
                      <span className="clause-id">{clause.id}</span>
                      <p style={{ fontSize: '12px', margin: 0 }}>{clause.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 2. Client Request (Owner-only) */}
            {isOwner && proposal.request !== undefined && (
              <div
                data-testid="provenance-owner-request"
                style={{ borderTop: '1px solid #e6ece0', paddingTop: '12px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                  <MessageSquare size={14} aria-hidden="true" />
                  <strong style={{ fontSize: '12px' }}>2. Client Request (Owner-only evidence)</strong>
                </div>
                <p
                  style={{ fontSize: '12px', background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '10px 12px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0 }}
                >
                  {renderHighlightedText(proposal.request, evidenceSpans)}
                </p>
              </div>
            )}

            {/* 3. Human Scope Decision (Owner-only) */}
            {isOwner && proposal.scopeReview && (
              <div
                data-testid="provenance-owner-review"
                style={{ borderTop: '1px solid #e6ece0', paddingTop: '12px' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                  <Scale size={14} aria-hidden="true" />
                  <strong style={{ fontSize: '12px' }}>3. Human Scope Decision</strong>
                  <span className="badge">{proposal.scopeReview.classification}</span>
                </div>
                <p style={{ fontSize: '12px', margin: '0 0 6px' }}>{proposal.scopeReview.rationale}</p>
                <small style={{ color: 'var(--muted, #4d6047)' }}>
                  Reviewed by {proposal.scopeReview.actor} · {proposal.scopeReview.reviewedAt}
                  {proposal.draftProvenance ? ` · Provenance: ${proposal.draftProvenance}` : ''}
                </small>
              </div>
            )}

            {/* 4. Quoted Price and Client Explanation */}
            <div style={{ borderTop: '1px solid #e6ece0', paddingTop: '12px' }}>
              <div
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '8px', flexWrap: 'wrap' }}
              >
                <strong style={{ fontSize: '12px' }}>
                  {isOwner ? '4.' : '2.'} Quoted Price and Client Explanation
                </strong>
                <strong style={{ fontSize: '15px', color: 'var(--green, #2b6448)' }}>
                  {formatMinorSafe(proposal.amountCents, currency)}
                </strong>
              </div>
              <ul style={{ margin: '0 0 8px', paddingLeft: '18px', fontSize: '12px' }}>
                {proposal.deliverables.map((item, idx) => (
                  <li key={`deliv-${idx}`}>{item}</li>
                ))}
              </ul>
              {explanation ? (
                <div
                  style={{ background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '10px 12px', fontSize: '12px' }}
                >
                  <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{explanation.message}</p>
                </div>
              ) : (
                <p style={{ fontSize: '12px', color: 'var(--muted, #4d6047)' }}>
                  No client explanation snapshotted yet.
                </p>
              )}
            </div>

            {/* 5. SHA-256 Content-Fingerprint Receipt */}
            <div style={{ borderTop: '1px solid #e6ece0', paddingTop: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                <Receipt size={14} aria-hidden="true" />
                <strong style={{ fontSize: '12px' }}>
                  {isOwner ? '5.' : '3.'} SHA-256 Content-Fingerprint Receipt
                </strong>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--muted, #4d6047)', margin: '0 0 8px' }}>
                {HONEST_FINGERPRINT_WORDING}
              </p>
              <div
                style={{ background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '8px 10px', fontSize: '11px' }}
              >
                <div>
                  <strong>Accepted at:</strong>{' '}
                  {proposal.status === 'accepted'
                    ? (proposal.acceptedAt ?? 'Recorded without timestamp')
                    : 'Not accepted'}
                </div>
                {fingerprintSha256 ? (
                  <code style={{ display: 'block', marginTop: '6px', wordBreak: 'break-all', fontSize: '11px' }}>
                    {fingerprintSha256}
                  </code>
                ) : (
                  <div style={{ marginTop: '4px', color: 'var(--muted, #4d6047)' }}>
                    Fingerprint pending accepted scope snapshot.
                  </div>
                )}
              </div>
            </div>

            {/* 6. Invoice / Partial Payment / Settled Status */}
            <div style={{ borderTop: '1px solid #e6ece0', paddingTop: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                <CreditCard size={14} aria-hidden="true" />
                <strong style={{ fontSize: '12px' }}>
                  {isOwner ? '6.' : '4.'} Invoice and Settlement Status
                </strong>
              </div>
              {visibleInvoices.length === 0 ? (
                <p style={{ fontSize: '12px', color: 'var(--muted, #4d6047)' }}>
                  No active invoices recorded for this scope item.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {visibleInvoices.map(inv => {
                    const collectedMinor: number = Math.max(0, inv.amountCents - inv.outstandingCents);
                    return (
                      <div
                        key={inv.id}
                        style={{ background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '10px 12px', fontSize: '12px' }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <code>{inv.id}</code>
                          <span className={`badge ${inv.status === 'PAID' ? 'green' : 'amber'}`}>
                            {inv.status}
                          </span>
                        </div>
                        <div style={{ marginTop: '6px', color: 'var(--muted, #4d6047)', fontSize: '11px' }}>
                          Billed: {formatMinorSafe(inv.amountCents, currency)} · Collected:{' '}
                          {formatMinorSafe(collectedMinor, currency)} · Outstanding:{' '}
                          {formatMinorSafe(inv.outstandingCents, currency)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {manualPayments.length > 0 && (
                <div style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {manualPayments.map(payment => (
                    <div
                      key={payment.id}
                      style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', fontSize: '11px', background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '6px', padding: '7px 10px', flexWrap: 'wrap' }}
                    >
                      <span>
                        <CheckCircle2 size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '4px' }} />
                        {payment.method.toUpperCase()} ({payment.referenceCode})
                      </span>
                      <strong>{formatMinorSafe(payment.amountMinor, payment.currency)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Advisory AI / Heuristic Signals (Owner-only — strictly excluded from client view) */}
          {isOwner && (proposal.analysis || heuristicHint) && (
            <section
              aria-label="Advisory AI and Heuristic Signals"
              data-testid="provenance-advisory-section"
              style={{ border: '1px dashed #d8b98a', borderRadius: '11px', padding: '16px', background: '#fffaf0', display: 'flex', flexDirection: 'column', gap: '10px' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <Sparkles size={16} aria-hidden="true" style={{ color: 'var(--amber, #996426)' }} />
                <h3 style={{ fontSize: '14px', margin: 0 }}>Advisory AI / Heuristic Signals</h3>
                <span className="badge amber">Advisory — human decision required</span>
              </div>
              <p style={{ fontSize: '11px', color: 'var(--muted, #4d6047)', margin: 0 }}>
                <AlertTriangle size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: '4px', color: 'var(--amber, #996426)' }} />
                {ADVISORY_BOUNDARY_NOTE}
              </p>

              {proposal.analysis && (
                <div style={{ background: '#ffffff', border: '1px solid #ecd9b9', borderRadius: '7px', padding: '10px 12px', fontSize: '12px' }}>
                  <div style={{ marginBottom: '4px' }}>
                    <strong>Source:</strong> {proposal.analysis.source} ·{' '}
                    <strong>Suggested:</strong> {proposal.analysis.classification}
                  </div>
                  <p style={{ margin: 0 }}>{proposal.analysis.summary}</p>
                </div>
              )}

              {heuristicHint && (
                <div style={{ background: '#ffffff', border: '1px solid #ecd9b9', borderRadius: '7px', padding: '10px 12px', fontSize: '12px' }}>
                  <div>
                    <strong>Keyword hint:</strong> {heuristicHint.suggestedClassification} (confidence:{' '}
                    {heuristicHint.confidence})
                  </div>
                  <p style={{ fontSize: '11px', color: 'var(--muted, #4d6047)', margin: '4px 0 0' }}>
                    {heuristicHint.disclaimer}
                  </p>
                </div>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
