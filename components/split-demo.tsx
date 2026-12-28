'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  FileText,
  Loader2,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { BrowserRead } from '@/lib/browser-read';
import { clientInvoicePresentation } from '@/lib/client-invoice-presentation';
import { money, type Agreement, type Invoice, type Proposal, type Workspace } from '@/lib/domain';
import ApiErrorBanner, { parseApiErrorResponse, type ApiErrorState } from './api-error-banner';

type OwnerData = Workspace & {
  aiEnabled?: boolean;
  aiProviderLabel?: string;
};

type ClientReceiptSummary = {
  fingerprint?: {
    algorithm?: string;
    value?: string;
    disclaimer?: string;
  };
  acceptanceNotice?: string;
};

type ClientProjection = {
  mode: 'demo' | 'sandbox';
  agreement: Agreement | null;
  agreementStatus: string;
  agreementAcceptedAt?: string;
  proposals: Pick<Proposal, 'id' | 'deliverables' | 'amountCents' | 'status' | 'acceptedAt' | 'clientExplanation'>[];
  invoices: Pick<Invoice, 'id' | 'status' | 'amountCents' | 'outstandingCents' | 'payUrl'>[];
  acceptanceReceipt?: ClientReceiptSummary;
};

type SyncMode = 'connecting' | 'sse' | 'polling';
type MobilePane = 'owner' | 'client';

const DEMO_CHANGE_REQUEST = 'Add an interactive booking calendar page with available time slots.';
const DEMO_CHANGE_DELIVERABLE = 'Interactive appointment booking page with time slots';
const DEMO_CHANGE_RATIONALE = 'Appointment booking is explicitly excluded in the original scope clauses.';
const DEMO_CHANGE_EXPLANATION = 'Booking functionality is outside the original agreement scope and is quoted separately.';
const DEMO_CHANGE_AMOUNT_CENTS = 30000;

function newManualKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `demo-manual-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function SplitDemo() {
  const ownerReader = useRef(new BrowserRead());
  const clientReader = useRef(new BrowserRead());
  const mutationPending = useRef<boolean>(false);
  const tokenRef = useRef<string>('');

  const [ownerData, setOwnerData] = useState<OwnerData | null>(null);
  const [clientData, setClientData] = useState<ClientProjection | null>(null);
  const [ownerError, setOwnerError] = useState<ApiErrorState | null>(null);
  const [clientError, setClientError] = useState<ApiErrorState | null>(null);
  const [busyOwner, setBusyOwner] = useState<boolean>(false);
  const [busyClient, setBusyClient] = useState<boolean>(false);
  const [consent, setConsent] = useState<boolean>(false);
  const [syncMode, setSyncMode] = useState<SyncMode>('connecting');
  const [activePane, setActivePane] = useState<MobilePane>('owner');
  const [statusMessage, setStatusMessage] = useState<string>('');

  const fetchClient = useCallback((token: string) => {
    if (!token || mutationPending.current) return Promise.resolve();
    return clientReader.current.run(
      async signal => {
        const response = await fetch(`/api/client/${token}`, { cache: 'no-store', signal });
        if (!response.ok) {
          const parsed = await parseApiErrorResponse(
            response,
            response.status === 404 || response.status === 410
              ? 'This client link is unavailable or expired. Ask the project owner for a current link.'
              : 'Unable to load the client portal.',
          );
          return { ok: false as const, error: parsed };
        }
        const json = (await response.json()) as ClientProjection;
        return { ok: true as const, data: json };
      },
      result => {
        if (!result.ok) {
          setClientError(result.error);
          if (result.error.status === 404 || result.error.status === 410) {
            setClientData(null);
            setConsent(false);
          }
          return;
        }
        setClientData(result.data);
        setClientError(null);
      },
      cause => {
        setClientError({
          message: cause instanceof Error ? cause.message : 'Unable to load the client portal.',
        });
      },
    );
  }, []);

  const refreshAll = useCallback(() => {
    if (mutationPending.current) return Promise.resolve();
    return ownerReader.current.run(
      async signal => {
        const response = await fetch('/api/workspace', { cache: 'no-store', signal });
        if (!response.ok) {
          const parsed = await parseApiErrorResponse(
            response,
            response.status === 401
              ? 'Your owner session ended. Sign in on the main workspace to use the live split demo.'
              : 'Unable to load the owner workspace.',
          );
          return { ok: false as const, error: parsed };
        }
        const json = (await response.json()) as OwnerData;
        return { ok: true as const, data: json };
      },
      result => {
        if (!result.ok) {
          setOwnerError(result.error);
          if (result.error.status === 401) {
            setOwnerData(null);
            setClientData(null);
            tokenRef.current = '';
          }
          return;
        }
        setOwnerData(result.data);
        setOwnerError(null);
        tokenRef.current = result.data.clientToken;
        void fetchClient(result.data.clientToken);
      },
      cause => {
        setOwnerError({
          message: cause instanceof Error ? cause.message : 'Unable to load the owner workspace.',
        });
      },
    );
  }, [fetchClient]);

  useEffect(() => {
    const handlePaneShortcut = (event: KeyboardEvent): void => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === '1') {
        event.preventDefault();
        setActivePane('owner');
      } else if (event.key === '2') {
        event.preventDefault();
        setActivePane('client');
      }
    };
    window.addEventListener('keydown', handlePaneShortcut);
    return () => window.removeEventListener('keydown', handlePaneShortcut);
  }, []);

  useEffect(() => {
    void refreshAll();

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let source: EventSource | null = null;
    let disposed: boolean = false;

    const startPolling = () => {
      if (disposed || pollTimer) return;
      setSyncMode('polling');
      pollTimer = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void refreshAll();
        }
      }, 5000);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshAll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    if (typeof EventSource !== 'undefined') {
      try {
        source = new EventSource('/api/events');
        const onLiveEvent = () => {
          if (document.visibilityState === 'visible') {
            void refreshAll();
          }
        };
        source.onopen = () => {
          if (disposed) return;
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          setSyncMode('sse');
        };
        source.onmessage = onLiveEvent;
        source.addEventListener('workspace', onLiveEvent);
        source.addEventListener('update', onLiveEvent);
        source.onerror = () => {
          if (source) {
            source.close();
            source = null;
          }
          startPolling();
        };
      } catch {
        startPolling();
      }
    } else {
      startPolling();
    }

    const ownerRead = ownerReader.current;
    const clientRead = clientReader.current;
    return () => {
      disposed = true;
      if (source) source.close();
      if (pollTimer) clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      ownerRead.cancel();
      clientRead.cancel();
    };
  }, [refreshAll]);

  async function runOwnerAction(action: Record<string, unknown>, label: string): Promise<OwnerData | null> {
    if (mutationPending.current || busyOwner || busyClient) return null;
    mutationPending.current = true;
    ownerReader.current.cancel();
    clientReader.current.cancel();
    setBusyOwner(true);
    setOwnerError(null);
    setStatusMessage('');
    try {
      const response = await fetch('/api/workspace', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(action),
      });
      if (!response.ok) {
        const parsed = await parseApiErrorResponse(
          response,
          'Unable to confirm the owner action. Refresh before trying again.',
        );
        setOwnerError(parsed);
        return null;
      }
      const next = (await response.json()) as OwnerData;
      setOwnerData(next);
      tokenRef.current = next.clientToken;
      setStatusMessage(label);
      return next;
    } catch (cause) {
      setOwnerError({
        message:
          cause instanceof Error
            ? cause.message
            : 'Unable to confirm the owner action. Refresh before trying again.',
      });
      return null;
    } finally {
      mutationPending.current = false;
      setBusyOwner(false);
    }
  }

  async function handleOwnerSingle(action: Record<string, unknown>, label: string) {
    const payload = ownerData ? { expectedVersion: ownerData.version, ...action } : action;
    const next = await runOwnerAction(payload, label);
    if (next) {
      if (action.type === 'reset') setConsent(false);
      void fetchClient(next.clientToken);
    }
  }

  async function handleQuickManualChange() {
    if (!ownerData || mutationPending.current || busyOwner || busyClient) return;
    const referenceId: string | undefined =
      ownerData.agreement.clauses.find(c => /booking/i.test(c.text) && /^S\d+$/.test(c.id))?.id ||
      ownerData.agreement.clauses.find(c => /^S\d+$/.test(c.id))?.id;

    const created = await runOwnerAction(
      {
        type: 'createManualProposal',
        expectedVersion: ownerData.version,
        submissionKey: newManualKey(),
        request: DEMO_CHANGE_REQUEST,
        deliverables: [DEMO_CHANGE_DELIVERABLE],
      },
      'Manual scope draft recorded (zero AI).',
    );
    if (!created || !created.proposals.length) return;
    const proposal = created.proposals[0];

    const reviewed = await runOwnerAction(
      {
        type: 'reviewScope',
        expectedVersion: created.version,
        id: proposal.id,
        expectedReviewId: proposal.scopeReview?.id || '',
        classification: 'additional',
        rationale: DEMO_CHANGE_RATIONALE,
        references: referenceId ? [referenceId] : [],
        clarification: referenceId
          ? ''
          : 'Booking functionality is outside the documented base agreement scope.',
        deliverables: [DEMO_CHANGE_DELIVERABLE],
      },
      'Scope review recorded.',
    );
    if (!reviewed) return;
    const reviewedProposal = reviewed.proposals.find(p => p.id === proposal.id);
    if (!reviewedProposal?.scopeReview) return;

    const approved = await runOwnerAction(
      {
        type: 'approveProposal',
        expectedVersion: reviewed.version,
        id: proposal.id,
        reviewId: reviewedProposal.scopeReview.id,
        extrasConfirmed: true,
        amountCents: DEMO_CHANGE_AMOUNT_CENTS,
        deliverables: [DEMO_CHANGE_DELIVERABLE],
        clientMessage: DEMO_CHANGE_EXPLANATION,
      },
      'Scope change quote shared with client portal.',
    );
    if (approved) {
      void fetchClient(approved.clientToken);
    }
  }

  async function runClientDecision(type: 'acceptAgreement' | 'acceptProposal' | 'declineProposal', id?: string) {
    const token: string = tokenRef.current;
    if (!token || mutationPending.current || busyOwner || busyClient) return;
    mutationPending.current = true;
    ownerReader.current.cancel();
    clientReader.current.cancel();
    setBusyClient(true);
    setClientError(null);
    setStatusMessage('');
    try {
      const response = await fetch(`/api/client/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ type, id }),
      });
      if (!response.ok) {
        const parsed = await parseApiErrorResponse(
          response,
          'Unable to confirm your client decision. Refresh to verify the latest status.',
        );
        setClientError(parsed);
        return;
      }
      const updated = (await response.json()) as ClientProjection;
      setClientData(updated);
      setStatusMessage(
        type === 'acceptAgreement'
          ? 'Client accepted the project scope.'
          : type === 'acceptProposal'
            ? 'Client accepted the additional work quote.'
            : 'Client declined the additional work quote.',
      );
    } catch (cause) {
      setClientError({
        message:
          cause instanceof Error
            ? cause.message
            : 'Unable to confirm your client decision. Refresh to verify the latest status.',
      });
    } finally {
      mutationPending.current = false;
      setBusyClient(false);
    }
    void refreshAll();
  }

  const hasApprovedOrAcceptedProposal: boolean = Boolean(
    ownerData?.proposals.some(p => p.status === 'approved' || p.status === 'accepted'),
  );
  const hasAcceptedProposal: boolean = Boolean(
    ownerData?.proposals.some(p => p.status === 'accepted'),
  );
  const hasBaseInvoice: boolean = Boolean(ownerData?.invoices.some(i => i.proposalId === 'base'));
  const hasPaidInvoice: boolean = Boolean(ownerData?.invoices.some(i => i.status === 'PAID'));

  const step1Done: boolean = Boolean(ownerData && ownerData.agreementStatus !== 'draft');
  const step2Done: boolean = Boolean(ownerData && ownerData.agreementStatus === 'accepted' && hasApprovedOrAcceptedProposal);
  const step3Done: boolean = Boolean(ownerData && ownerData.agreementStatus === 'accepted' && hasAcceptedProposal);
  const step4Done: boolean = Boolean(hasBaseInvoice && hasPaidInvoice);

  const guidedSteps: { id: number; label: string; done: boolean; active: boolean }[] = [
    { id: 1, label: '1. Approve SOW', done: step1Done, active: !step1Done },
    { id: 2, label: '2. Review Scope Change', done: step2Done, active: step1Done && !step2Done },
    { id: 3, label: '3. Client Accepts', done: step3Done, active: step2Done && !step3Done },
    { id: 4, label: '4. Receipt & Payment Status', done: step4Done, active: step3Done && !step4Done },
  ];

  const locked: boolean = busyOwner || busyClient || Boolean(ownerData?.processing);

  return (
    <main className="split-demo-page">
      <header className="split-demo-header">
        <div className="split-demo-brand">
          <a className="text-btn" href="/">
            <ArrowLeft size={14} aria-hidden="true" />
            Back to workspace
          </a>
          <h1>Live Owner ↔ Client Demo</h1>
          <p className="split-demo-sub">
            Watch the full scope-to-cash workflow update side by side without juggling two tabs.
          </p>
        </div>
        <div className="split-demo-toolbar">
          <span className="split-demo-sync" data-sync-mode={syncMode}>
            <Radio size={13} aria-hidden="true" />
            {syncMode === 'sse'
              ? 'Live SSE connected'
              : syncMode === 'polling'
                ? '5s polling fallback'
                : 'Connecting live feed…'}
          </span>
          <button
            type="button"
            className="btn"
            disabled={locked}
            onClick={() => void refreshAll()}
          >
            <RefreshCw size={14} aria-hidden="true" />
            Refresh both
          </button>
          {ownerData?.mode === 'demo' && (
            <button
              type="button"
              className="btn"
              disabled={locked}
              onClick={() => void handleOwnerSingle({ type: 'reset' }, 'Demo workspace reset to initial state.')}
            >
              <RotateCcw size={14} aria-hidden="true" />
              Reset demo
            </button>
          )}
        </div>
      </header>

      <ol className="split-demo-steps" aria-label="Guided demo journey">
        {guidedSteps.map(step => (
          <li
            key={step.id}
            className={`split-demo-step${step.done ? ' done' : step.active ? ' current' : ''}`}
          >
            <span className="split-demo-step-dot" aria-hidden="true">
              {step.done ? <Check size={12} /> : step.id}
            </span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>

      {statusMessage && (
        <p className="mode-banner" role="status">
          <Check size={14} aria-hidden="true" />
          <span>{statusMessage}</span>
        </p>
      )}

      <div className="split-demo-tabs" role="tablist" aria-label="Switch demo view">
        <button
          type="button"
          role="tab"
          id="tab-owner-view"
          aria-selected={activePane === 'owner'}
          aria-controls="demo-owner-pane"
          className={`btn${activePane === 'owner' ? ' primary' : ''}`}
          onClick={() => setActivePane('owner')}
        >
          Owner View
        </button>
        <button
          type="button"
          role="tab"
          id="tab-client-view"
          aria-selected={activePane === 'client'}
          aria-controls="demo-client-pane"
          className={`btn${activePane === 'client' ? ' primary' : ''}`}
          onClick={() => setActivePane('client')}
        >
          Client View
        </button>
      </div>

      <div className="split-demo-grid" data-active-pane={activePane}>
        <section
          id="demo-owner-pane"
          className={`split-demo-pane${activePane === 'owner' ? ' is-active' : ''}`}
          aria-labelledby="owner-pane-heading"
        >
          <div className="split-demo-pane-head">
            <div>
              <p className="eyebrow">OWNER WORKSPACE</p>
              <h2 id="owner-pane-heading">Freelancer control strip</h2>
            </div>
            <div className="split-demo-pane-links">
              <a className="text-btn" href="/">
                Full workspace <ArrowUpRight size={13} aria-hidden="true" />
              </a>
              <a className="text-btn" href="/delivery">
                Delivery <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </div>
          </div>

          {ownerError && (
            <ApiErrorBanner
              error={ownerError}
              onRefresh={() => void refreshAll()}
              refreshDisabled={locked}
              recoveryHref="/"
            />
          )}

          {!ownerData ? (
            <div className="card split-demo-card">
              {ownerError?.errorCode === 'AUTH_REQUIRED' ? (
                <p>
                  Sign in on the <a className="text-btn" href="/">owner workspace</a> to unlock sandbox mode.
                </p>
              ) : (
                <p>
                  <Loader2 size={15} className="spin" aria-hidden="true" /> Loading owner workspace…
                </p>
              )}
            </div>
          ) : (
            <>
              <div className="card split-demo-card">
                <div className="card-header">
                  <h3>{ownerData.agreement.title}</h3>
                  <span className={`badge ${ownerData.agreementStatus === 'accepted' ? 'green' : 'amber'}`}>
                    {ownerData.agreementStatus}
                  </span>
                </div>
                <p className="muted">
                  Version {ownerData.version} · {ownerData.agreement.clientName} · {money(ownerData.agreement.amountCents)} USD
                </p>
                <div className="clauses split-demo-clauses">
                  {ownerData.agreement.clauses.map(clause => (
                    <div key={clause.id}>
                      <span className="clause-id">{clause.id}</span>
                      <p>{clause.text}</p>
                    </div>
                  ))}
                </div>
                <div className="card-actions">
                  {ownerData.agreementStatus === 'draft' && (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={locked}
                      onClick={() =>
                        void handleOwnerSingle(
                          { type: 'approveAgreement' },
                          'Agreement approved and published to the client portal.',
                        )
                      }
                    >
                      Approve scope <Check size={14} aria-hidden="true" />
                    </button>
                  )}
                  {ownerData.agreementStatus === 'accepted' && !hasApprovedOrAcceptedProposal && (
                    <button
                      type="button"
                      className="btn primary"
                      disabled={locked}
                      onClick={() => void handleQuickManualChange()}
                    >
                      Review & share scope change (no AI) <FileText size={14} aria-hidden="true" />
                    </button>
                  )}
                  {ownerData.agreementStatus === 'accepted' && !hasBaseInvoice && (
                    <button
                      type="button"
                      className="btn"
                      disabled={locked}
                      onClick={() =>
                        void handleOwnerSingle(
                          { type: 'createInvoice', id: 'base' },
                          'Draft base invoice created. Approval still required before sending.',
                        )
                      }
                    >
                      Create base invoice <Wallet size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {ownerData.invoices.length > 0 && (
                <div className="card split-demo-card">
                  <div className="card-header">
                    <h3>Owner invoice controls</h3>
                    <span className="badge neutral">{ownerData.invoices.length} record(s)</span>
                  </div>
                  <ul className="split-demo-list">
                    {ownerData.invoices.map(invoice => (
                      <li key={invoice.id} className="split-demo-list-row">
                        <div>
                          <strong>{invoice.id}</strong>
                          <p className="muted">
                            {invoice.status} · {money(invoice.outstandingCents)} outstanding of {money(invoice.amountCents)}
                          </p>
                        </div>
                        <div className="split-demo-row-actions">
                          {invoice.status === 'DRAFT' && (
                            <button
                              type="button"
                              className="btn primary"
                              disabled={locked}
                              onClick={() =>
                                void handleOwnerSingle(
                                  { type: 'sendInvoice', id: invoice.id },
                                  `Invoice ${invoice.id} approved and sent.`,
                                )
                              }
                            >
                              Approve & send
                            </button>
                          )}
                          {ownerData.mode === 'demo' &&
                            (invoice.status === 'UNPAID' || invoice.status === 'PARTIALLY_PAID') && (
                              <button
                                type="button"
                                className="btn"
                                disabled={locked}
                                onClick={() =>
                                  void handleOwnerSingle(
                                    { type: 'simulatePayment', id: invoice.id },
                                    `Simulated payment recorded for ${invoice.id}.`,
                                  )
                                }
                              >
                                Simulate payment
                              </button>
                            )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>

        <section
          id="demo-client-pane"
          className={`split-demo-pane${activePane === 'client' ? ' is-active' : ''}`}
          aria-labelledby="client-pane-heading"
        >
          <div className="split-demo-pane-head">
            <div>
              <p className="eyebrow">PRIVATE CLIENT PORTAL</p>
              <h2 id="client-pane-heading">Public client projection</h2>
            </div>
            {ownerData?.clientToken && (
              <a
                className="text-btn"
                href={`/client/${ownerData.clientToken}`}
                target="_blank"
                rel="noreferrer"
              >
                Open standalone link <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            )}
          </div>

          {clientError && (
            <ApiErrorBanner
              error={clientError}
              onRefresh={() => {
                if (tokenRef.current) void fetchClient(tokenRef.current);
              }}
              refreshDisabled={locked}
              onDismiss={() => setClientError(null)}
            />
          )}

          {!clientData ? (
            <div className="card split-demo-card">
              <p>Waiting for an active client portal link…</p>
            </div>
          ) : (
            <>
              <div className="card split-demo-card">
                <div className="card-header">
                  <h3>{clientData.agreement ? clientData.agreement.title : 'Scope is still in owner draft'}</h3>
                  <span className={`badge ${clientData.agreementStatus === 'accepted' ? 'green' : 'amber'}`}>
                    {clientData.agreementStatus === 'accepted'
                      ? 'Accepted'
                      : clientData.agreement
                        ? 'For your review'
                        : 'Private draft'}
                  </span>
                </div>
                {!clientData.agreement ? (
                  <p className="muted">
                    Draft agreements stay private to the owner until approved in step 1.
                  </p>
                ) : (
                  <>
                    <p className="muted">
                      {clientData.agreement.clientName} · {money(clientData.agreement.amountCents)} USD · Original project
                    </p>
                    <div className="clauses split-demo-clauses">
                      {clientData.agreement.clauses.map(clause => (
                        <div key={clause.id}>
                          <span className="clause-id">{clause.id}</span>
                          <p>{clause.text}</p>
                        </div>
                      ))}
                    </div>
                    {clientData.agreementStatus === 'approved' ? (
                      <>
                        <label className="client-consent">
                          <input
                            type="checkbox"
                            checked={consent}
                            disabled={locked}
                            onChange={e => setConsent(e.target.checked)}
                          />
                          I have reviewed the scope, deliverables, exclusions, and project price above.
                        </label>
                        <button
                          type="button"
                          className="btn primary full"
                          disabled={locked || !consent}
                          onClick={() => void runClientDecision('acceptAgreement')}
                        >
                          Accept project scope <Check size={15} aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <p className="client-receipt">
                        <ShieldCheck size={16} aria-hidden="true" />
                        Scope accepted. No payment was taken by this acceptance.
                      </p>
                    )}
                  </>
                )}
              </div>

              {clientData.proposals.map(proposal => (
                <div className="card split-demo-card" key={proposal.id}>
                  <div className="card-header">
                    <h3>Proposed additional work</h3>
                    <span className={`badge ${proposal.status === 'accepted' ? 'green' : 'amber'}`}>
                      {proposal.status}
                    </span>
                  </div>
                  {proposal.deliverables.map(item => (
                    <div className="deliverable" key={item}>
                      <FileText size={14} aria-hidden="true" />
                      <span>{item}</span>
                    </div>
                  ))}
                  <p className="split-demo-price">
                    <strong>{money(proposal.amountCents)}</strong> <small>USD · Additional price</small>
                  </p>
                  {proposal.status === 'approved' ? (
                    <div className="card-actions">
                      <button
                        type="button"
                        className="btn"
                        disabled={locked}
                        onClick={() => void runClientDecision('declineProposal', proposal.id)}
                      >
                        Decline change
                      </button>
                      <button
                        type="button"
                        className="btn primary"
                        disabled={locked}
                        onClick={() => void runClientDecision('acceptProposal', proposal.id)}
                      >
                        Accept work & price <Check size={14} aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <p className="client-receipt">
                      {proposal.status === 'accepted'
                        ? 'Change accepted. No payment was taken by this acceptance.'
                        : 'Change declined. No additional invoice will be created for this proposal.'}
                    </p>
                  )}
                </div>
              ))}

              {clientData.acceptanceReceipt?.fingerprint?.value && (
                <div className="card split-demo-card">
                  <div className="card-header">
                    <h3>Canonical acceptance receipt</h3>
                    <span className="badge green">SHA-256 fingerprint</span>
                  </div>
                  <p className="split-demo-hash">
                    <code>{clientData.acceptanceReceipt.fingerprint.value}</code>
                  </p>
                  <p className="muted">
                    {clientData.acceptanceReceipt.acceptanceNotice ||
                      'Content fingerprint only. Acceptance records the decision of the person holding this private link and is not a legal signature or verified identity.'}
                  </p>
                </div>
              )}

              {clientData.invoices.map(invoice => {
                const presentation = clientInvoicePresentation(invoice.status, clientData.mode);
                return (
                  <div className="card split-demo-card" key={invoice.id}>
                    <div className="card-header">
                      <h3>Your invoice</h3>
                      <span className={`badge ${invoice.status === 'PAID' ? 'green' : 'amber'}`}>
                        {presentation.label}
                      </span>
                    </div>
                    <p className="invoice-id">{invoice.id}</p>
                    <p className="split-demo-price">
                      <strong>{money(invoice.outstandingCents)}</strong>{' '}
                      <small>
                        USD · {presentation.balanceCaption} {money(invoice.amountCents)}
                      </small>
                    </p>
                    <p className="muted">{presentation.message}</p>
                  </div>
                );
              })}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
