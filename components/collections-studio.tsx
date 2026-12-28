'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Check, RefreshCw } from 'lucide-react';
import { money } from '@/lib/domain';
import type {
  CollectionsIntelligence,
  CollectionsReminderPreview,
  CollectionsTone,
  InvoiceGateAnalysis,
  ReminderBlockerCode,
} from '@/lib/collections-intelligence';

type CollectionsSnapshot = CollectionsIntelligence & {
  stateSource: 'local-records';
};

type PreviewResponse = CollectionsReminderPreview & {
  version: number;
  mode: 'demo' | 'sandbox';
  stateSource: 'local-records';
};

const BLOCKER_LABELS: Record<ReminderBlockerCode, { label: string; tone: 'danger' | 'amber' | 'neutral' }> = {
  pending_reminder: { label: 'Pending reminder review', tone: 'danger' },
  protected_client: { label: 'Protected client', tone: 'amber' },
  reminder_limit_reached: { label: 'Reminder limit reached', tone: 'danger' },
  promise_paused: { label: 'Payment promise active', tone: 'amber' },
  cooldown_active: { label: 'Cooldown active', tone: 'amber' },
  not_overdue: { label: 'Not overdue yet', tone: 'neutral' },
  not_receivable: { label: 'Not receivable', tone: 'neutral' },
};

const TONES: readonly { value: CollectionsTone; label: string }[] = [
  { value: 'gentle', label: 'Gentle' },
  { value: 'firm', label: 'Firm' },
  { value: 'final', label: 'Final' },
];

export default function CollectionsStudio() {
  const [snapshot, setSnapshot] = useState<CollectionsSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>('');
  const [tone, setTone] = useState<CollectionsTone>('gentle');
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [announcement, setAnnouncement] = useState<string>('');
  const refreshBtnRef = useRef<HTMLButtonElement>(null);
  const activeReadRef = useRef<AbortController | null>(null);
  const activePreviewRef = useRef<AbortController | null>(null);

  const loadSnapshot = useCallback(async () => {
    activeReadRef.current?.abort();
    const controller = new AbortController();
    activeReadRef.current = controller;
    setLoading(true);
    setError('');
    setAnnouncement('Loading collections snapshot.');
    try {
      const response = await fetch('/api/collections', {
        cache: 'no-store',
        credentials: 'same-origin',
        signal: controller.signal,
      });
      if (!response.ok) {
        const message =
          response.status === 401
            ? 'Your owner session ended. Return to the workspace to sign in.'
            : response.status === 404
              ? 'Open your workspace first, then return to Collections.'
              : 'Unable to load collections intelligence. Try again shortly.';
        throw new Error(message);
      }
      const data = (await response.json()) as CollectionsSnapshot;
      if (data.stateSource !== 'local-records') {
        throw new Error('Unable to load collections intelligence. Try again shortly.');
      }
      if (activeReadRef.current === controller) {
        setSnapshot(data);
        setSelectedInvoiceId(prev => {
          if (prev && data.invoices.some(inv => inv.invoiceId === prev)) return prev;
          return data.invoices[0]?.invoiceId ?? '';
        });
        setAnnouncement(`Collections snapshot loaded. Version ${data.version}.`);
      }
    } catch (cause) {
      if (activeReadRef.current === controller) {
        setSnapshot(null);
        const msg =
          cause instanceof Error &&
          [
            'Your owner session ended. Return to the workspace to sign in.',
            'Open your workspace first, then return to Collections.',
            'Unable to load collections intelligence. Try again shortly.',
          ].includes(cause.message)
            ? cause.message
            : 'Unable to load collections intelligence. Try again shortly.';
        setError(msg);
      }
    } finally {
      if (activeReadRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    return () => {
      activeReadRef.current?.abort();
      activePreviewRef.current?.abort();
    };
  }, [loadSnapshot]);

  const loadPreview = useCallback(async (invoiceId: string, nextTone: CollectionsTone) => {
    if (!invoiceId) {
      setPreview(null);
      return;
    }
    activePreviewRef.current?.abort();
    const controller = new AbortController();
    activePreviewRef.current = controller;
    setPreviewLoading(true);
    setPreviewError('');
    setCopied(false);
    try {
      const response = await fetch('/api/collections', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'previewReminderNote', invoiceId, tone: nextTone }),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(
          response.status === 401
            ? 'Your owner session ended. Return to the workspace to sign in.'
            : 'Unable to generate reminder preview right now.',
        );
      }
      const data = (await response.json()) as PreviewResponse;
      if (activePreviewRef.current === controller) {
        setPreview(data);
      }
    } catch (cause) {
      if (activePreviewRef.current === controller) {
        setPreview(null);
        setPreviewError(
          cause instanceof Error ? cause.message : 'Unable to generate reminder preview right now.',
        );
      }
    } finally {
      if (activePreviewRef.current === controller) {
        setPreviewLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!snapshot || !selectedInvoiceId) {
      setPreview(null);
      return;
    }
    void loadPreview(selectedInvoiceId, tone);
  }, [snapshot, selectedInvoiceId, tone, loadPreview]);

  const handleCopyPreview = async (): Promise<void> => {
    if (!preview) return;
    const combined = `Subject: ${preview.subject}

${preview.body}`;
    try {
      await navigator.clipboard.writeText(combined);
      setCopied(true);
      setAnnouncement('Reminder preview copied to clipboard.');
    } catch {
      setPreviewError('Clipboard copy was blocked by your browser. Copy the text manually below.');
    }
  };

  const selectedInvoice: InvoiceGateAnalysis | undefined = snapshot?.invoices.find(
    inv => inv.invoiceId === selectedInvoiceId,
  );

  return (
    <section aria-labelledby="collections-heading">
      <p className="sr-only-live" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>

      <header className="studio-page-head">
        <div>
          <p className="eyebrow">COLLECTIONS INTELLIGENCE</p>
          <h1 id="collections-heading">Receivables & follow-up</h1>
          <p>
            Review integer-cent receivables, deterministic reminder gates, and advisory draft previews.
            Nothing on this page sends an email or PayPal reminder.
          </p>
        </div>
        <button
          ref={refreshBtnRef}
          type="button"
          className="btn"
          onClick={() => {
            if (!loading) void loadSnapshot();
          }}
          aria-disabled={loading}
        >
          <RefreshCw size={14} aria-hidden="true" />
          {loading ? 'Loading…' : 'Refresh local snapshot'}
        </button>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void loadSnapshot();
              refreshBtnRef.current?.focus();
            }}
            disabled={loading}
          >
            Try again
          </button>
        </div>
      )}

      {!snapshot && loading && (
        <p role="status">Loading local collections snapshot…</p>
      )}

      {snapshot && (
        <>
          <div className="mode-banner">
            <span>
              {snapshot.mode === 'demo' ? 'Illustrative simulation records' : 'PayPal sandbox records'} · Local
              snapshot version {snapshot.version} · Read-only advisory view.
            </span>
          </div>

          <section className="studio-kpi-grid" aria-label="Collections funnel totals">
            <div className="studio-kpi-card is-accent">
              <span className="studio-kpi-label">Committed scope</span>
              <strong className="studio-kpi-value">{money(snapshot.funnel.totalCommittedScopeCents)}</strong>
              <span className="studio-kpi-sub">
                Uninvoiced: {money(snapshot.funnel.uninvoicedCommittedCents)}
              </span>
            </div>
            <div className="studio-kpi-card">
              <span className="studio-kpi-label">Collected</span>
              <strong className="studio-kpi-value">{money(snapshot.funnel.collectedCents)}</strong>
              <span className="studio-kpi-sub">
                Invoiced: {money(snapshot.funnel.invoicedNonCancelledCents)}
              </span>
            </div>
            <div className="studio-kpi-card">
              <span className="studio-kpi-label">Receivable</span>
              <strong className="studio-kpi-value">{money(snapshot.funnel.receivableCents)}</strong>
              <span className="studio-kpi-sub">
                {snapshot.summary.receivableInvoiceCount} open invoice
                {snapshot.summary.receivableInvoiceCount === 1 ? '' : 's'}
              </span>
            </div>
            <div className="studio-kpi-card">
              <span className="studio-kpi-label">Overdue</span>
              <strong className="studio-kpi-value">{money(snapshot.funnel.overdueCents)}</strong>
              <span className="studio-kpi-sub">
                {snapshot.summary.eligibleReminderCount} eligible to remind now
              </span>
            </div>
          </section>

          <div className="collections-grid">
            <div>
              <section className="studio-panel" aria-labelledby="collections-invoices-heading">
                <h2 id="collections-invoices-heading">Invoices & reminder gates</h2>
                <p className="studio-panel-lead">
                  Every gate reflects your saved policies, cooldowns, and payment promises.
                </p>

                {snapshot.invoices.length === 0 ? (
                  <p role="status">
                    No invoice records yet. Return to Overview to create or seed an invoice.
                  </p>
                ) : (
                  <ul className="collections-invoice-list">
                    {snapshot.invoices.map(inv => {
                      const isSelected: boolean = inv.invoiceId === selectedInvoiceId;
                      return (
                        <li
                          key={inv.invoiceId}
                          className={`collections-invoice-item${isSelected ? ' is-selected' : ''}`}
                        >
                          <div className="collections-invoice-top">
                            <div>
                              <span className="collections-invoice-id">{inv.invoiceId}</span>
                              <p className="collections-invoice-meta">
                                Status: {inv.status} · Outstanding {money(inv.outstandingCents)} of{' '}
                                {money(inv.amountCents)} · Due {inv.dueDate}
                                {inv.overdueDays > 0 ? ` (${inv.overdueDays}d overdue)` : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              className={isSelected ? 'btn primary' : 'btn'}
                              aria-pressed={isSelected}
                              onClick={() => setSelectedInvoiceId(inv.invoiceId)}
                            >
                              {isSelected ? 'Selected' : 'Preview note'}
                            </button>
                          </div>

                          <div className="gate-pill-row" aria-label={`Reminder gate status for ${inv.invoiceId}`}>
                            {inv.eligibleToSendNow ? (
                              <span className="gate-pill tone-green">Eligible to remind now</span>
                            ) : (
                              inv.blockerCodes.map(code => {
                                const meta = BLOCKER_LABELS[code];
                                return (
                                  <span key={code} className={`gate-pill tone-${meta.tone}`}>
                                    {meta.label}
                                  </span>
                                );
                              })
                            )}
                            <span className="gate-pill">
                              Reminders {inv.remindersSent}/{inv.reminderLimit}
                            </span>
                            {inv.nextEligibleDate && !inv.eligibleToSendNow && (
                              <span className="gate-pill">Next eligible {inv.nextEligibleDate}</span>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            <div>
              <section className="studio-panel" aria-labelledby="collections-composer-heading">
                <h2 id="collections-composer-heading">Advisory reminder preview</h2>
                <p className="studio-panel-lead">
                  Preview a deterministic gentle, firm, or final follow-up draft. Copying is manual; no
                  outbound email or PayPal request is triggered here.
                </p>

                <div className="collections-tone-group" role="group" aria-label="Reminder tone">
                  {TONES.map(item => (
                    <button
                      key={item.value}
                      type="button"
                      className="btn"
                      aria-pressed={tone === item.value}
                      disabled={!selectedInvoiceId || previewLoading}
                      onClick={() => setTone(item.value)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {!selectedInvoice && (
                  <p role="status">Select an invoice on the left to preview a reminder note.</p>
                )}

                {previewLoading && <p role="status">Generating deterministic reminder preview…</p>}

                {previewError && (
                  <div className="error-banner" role="alert">
                    <span>{previewError}</span>
                  </div>
                )}

                {preview && !previewLoading && (
                  <div className="collections-preview-box">
                    <div className="gate-pill-row">
                      <span className="gate-pill tone-amber">Preview only — zero outbound sends</span>
                      <span className="gate-pill">To: {preview.recipientEmail}</span>
                    </div>

                    <div>
                      <strong>Subject</strong>
                      <p>{preview.subject}</p>
                    </div>

                    <div>
                      <strong>Draft note</strong>
                      <pre className="collections-preview-body">{preview.body}</pre>
                    </div>

                    <p className="studio-kpi-sub">{preview.notice}</p>

                    <div className="collections-actions-row">
                      <button type="button" className="btn primary" onClick={() => void handleCopyPreview()}>
                        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                        {copied ? 'Copied to clipboard' : 'Copy preview note'}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
