'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { OwnerAnalytics } from '@/lib/owner-analytics';
import { money } from '@/lib/domain';
import { invoiceChecksSummary } from '@/lib/studio-invoice-checks';
import { InvoiceChecksContext, StudioInvoiceChecks } from './studio-invoice-checks';
import { PendingChangesContext, StudioPendingChanges } from './studio-pending-changes';

export default function Analytics() {
  const [snapshot, setSnapshot] = useState<OwnerAnalytics>();
  const [error, setError] = useState(''); const [busy, setBusy] = useState(true);
  const [announcement, setAnnouncement] = useState('');
  const refreshButton = useRef<HTMLButtonElement>(null);
  const active = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    active.current?.abort(); const controller = new AbortController(); active.current = controller;
    setBusy(true); setError(''); setAnnouncement('Loading local snapshot.'); const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch('/api/analytics', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error(response.status === 401 ? 'Your owner session ended. Return to the workspace to sign in.'
        : response.status === 404 ? 'Open your workspace first, then return to Analytics.' : 'Unable to load analytics. Try again shortly.');
      const data = await response.json(); if (data.stateSource !== 'local-records') throw new Error('Unable to load analytics. Try again shortly.');
      if (active.current === controller) {
        setSnapshot(data); setAnnouncement(`Local snapshot loaded. Version ${data.version}.`);
      }
    } catch (cause) {
      if (active.current === controller) { setSnapshot(undefined); setError(controller.signal.aborted ? 'Analytics took too long to load. Try again.'
        : cause instanceof Error && ['Your owner session ended. Return to the workspace to sign in.', 'Open your workspace first, then return to Analytics.', 'Unable to load analytics. Try again shortly.'].includes(cause.message)
          ? cause.message : 'Unable to load analytics. Try again shortly.'); }
    } finally { clearTimeout(timeout); if (active.current === controller) setBusy(false); }
  }, []);
  useEffect(() => { void refresh(); return () => { active.current?.abort(); active.current = null; }; }, [refresh]);
  return <main className="analytics-page">
    <a className="skip-link" href="#analytics-reports">Skip to reports</a>
    <p className="analytics-announcement" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
    <a className="btn" href="/">Back to workspace</a>
    <header className="analytics-heading"><div><p className="eyebrow">NUDGE</p><h1>Financial reports</h1>
      <p>Inspect invoice balances and approved changes without changing your financial records.</p></div>
      <button ref={refreshButton} className="btn" onClick={() => { if (!busy) void refresh(); }} aria-disabled={busy}>{busy ? 'Loading…' : 'Refresh local snapshot'}</button>
    </header>
    {error && <div className="error-banner" role="alert">{error}<button className="btn" onClick={() => { void refresh(); refreshButton.current?.focus(); }} disabled={busy}>Try again</button></div>}
    {!snapshot && busy && <p role="status">Loading your local analytics snapshot…</p>}
    {snapshot && <>
      <div className="mode-banner"><span>{snapshot.mode === 'demo' ? 'Illustrative simulation data' : 'PayPal sandbox records'} · Local snapshot, not a live PayPal check. Snapshot version {snapshot.version}.</span></div>
      <p className="analytics-note">Snapshot taken {new Date(snapshot.asOf).toLocaleString()}. Refresh loads stored records only. Use Payments to verify current PayPal status.</p>
      <section className="analytics-totals" aria-label="Complete workspace totals">
        {[
          ['Outstanding invoices', money(snapshot.totals.outstandingCents)], ['Overdue balance', money(snapshot.totals.overdueCents)],
          ['Approved extra work', money(snapshot.totals.approvedExtraCents)], ['Awaiting client acceptance', money(snapshot.totals.awaitingAcceptanceCents)],
        ].map(([label, value]) => <div className="card" key={label}><p>{label}</p><strong>{value}</strong></div>)}
      </section>
      <p className="analytics-note">Totals above cover the complete workspace. Quote values are not payments; they may already be invoiced. Do not add them to outstanding balances.</p>
      {(snapshot.totals.statusReviewCount > 0 || snapshot.totals.unknownDueDateCents > 0) && <p role="status">Review {snapshot.totals.statusReviewCount} invoice status discrepancies. Unknown due dates account for {money(snapshot.totals.unknownDueDateCents)} of outstanding balance.</p>}
      <div className="analytics-controls"><h2 id="analytics-reports" tabIndex={-1}>Invoice and change reports</h2></div>
      {!snapshot.invoices.length && !snapshot.changes.length && <p role="status">No invoice or change records yet. Return to the workspace to follow the approval workflow.</p>}
      <div className="analytics-panels">
        <InvoiceChecksContext.Provider value={invoiceChecksSummary(snapshot)}>
          <StudioInvoiceChecks />
        </InvoiceChecksContext.Provider>
        <PendingChangesContext.Provider value={snapshot.totals}>
          <StudioPendingChanges />
        </PendingChangesContext.Provider>
      </div>
      <details className="analytics-tables" open><summary>Read complete snapshot as tables</summary>
        <p className="analytics-note">These tables show all stored snapshot records. Quote values are not payments. Record numbers refer only to this snapshot.</p>
        <div className="analytics-table-scroll" role="region" aria-label="Invoice snapshot table" tabIndex={0}><table><caption>Invoice records · USD</caption><thead><tr><th scope="col">Record</th><th scope="col">Status</th><th scope="col">Receivable</th><th scope="col">Due date</th><th scope="col">Status review</th></tr></thead><tbody>
          {snapshot.invoices.map(row => <tr key={row.recordIndex}><th scope="row">Invoice {row.recordIndex + 1}</th><td>{row.status}</td><td>{money(row.receivableCents)}</td><td>{row.dueDate ?? 'Unknown'}</td><td>{row.needsStatusReview ? 'Required' : 'No'}</td></tr>)}
          {!snapshot.invoices.length && <tr><td colSpan={5}>No invoice records.</td></tr>}
        </tbody></table></div>
        <div className="analytics-table-scroll" role="region" aria-label="Change snapshot table" tabIndex={0}><table><caption>Change quote records · USD</caption><thead><tr><th scope="col">Record</th><th scope="col">Status</th><th scope="col">Approved quote</th><th scope="col">Awaiting acceptance</th></tr></thead><tbody>
          {snapshot.changes.map(row => <tr key={row.recordIndex}><th scope="row">Change {row.recordIndex + 1}</th><td>{row.status}</td><td>{money(row.approvedCents)}</td><td>{row.awaitingAcceptance ? 'Yes' : 'No'}</td></tr>)}
          {!snapshot.changes.length && <tr><td colSpan={4}>No change records.</td></tr>}
        </tbody></table></div>
      </details>
    </>}
  </main>;
}
