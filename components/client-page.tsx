'use client';
import { BrowserRead } from '@/lib/browser-read';
import { clientInvoicePresentation } from '@/lib/client-invoice-presentation';
import { useEffect, useState, useCallback, useRef } from 'react';
import { ArrowUpRight, Check, FileText, Loader2, ShieldCheck } from 'lucide-react';
import ApiErrorBanner, { parseApiErrorResponse, type ApiErrorState } from './api-error-banner';
import QuoteExplanation from './quote-explanation';
import ProvenanceDrawer from './provenance-drawer';
import { money, type Agreement, type Invoice, type Proposal } from '@/lib/domain';
type ClientReceiptSummary = { acceptanceNotice?: string; fingerprint?: { algorithm?: string; value?: string; disclaimer?: string } };
type ClientData = { mode: 'demo' | 'sandbox'; agreement: Agreement | null; agreementStatus: string; agreementAcceptedAt?: string; proposals: Pick<Proposal, 'id' | 'deliverables' | 'amountCents' | 'status' | 'acceptedAt' | 'clientExplanation'>[]; invoices: Pick<Invoice, 'id' | 'status' | 'amountCents' | 'outstandingCents' | 'payUrl'>[]; acceptanceReceipt?: ClientReceiptSummary };
export default function ClientPage({ token }: { token: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const actionControl = useRef<Element | null>(null);
  const reads = useRef(new BrowserRead());
  const mutationPending = useRef(false);
  const [data, setData] = useState<ClientData>(); const [error, setError] = useState<ApiErrorState | null>(null); const [busy, setBusy] = useState(false); const [consent, setConsent] = useState(false);
  const [loadError, setLoadError] = useState<ApiErrorState | null>(null);
  const [provenanceProposalId, setProvenanceProposalId] = useState<string | null>(null);
  const refresh = useCallback(() => {
    if (mutationPending.current) return Promise.resolve();
    return reads.current.run(async signal => {
      const r = await fetch(`/api/client/${token}`, { cache: 'no-store', signal });
      if (r.status === 404 || r.status === 410) return { invalid: true as const };
      if (!r.ok) return { invalid: false as const, error: await parseApiErrorResponse(r, 'Unable to load project.') };
      const d = await r.json();
      return { invalid: false as const, data: d as ClientData };
    }, result => {
      if (result.invalid) { setData(undefined); setConsent(false); setLoadError({ errorCode: 'NOT_FOUND', status: 404, message: 'This client link is unavailable or expired. Ask the project owner for a current link.' }); }
      else if ('error' in result && result.error) { setLoadError(result.error); }
      else { setData(result.data); setLoadError(null); }
    }, e => setLoadError({ message: e instanceof Error ? e.message : 'Unable to load project.' }));
  }, [token]);
  useEffect(() => {
    refresh();
    const poll = () => { if (document.visibilityState === 'visible') refresh(); };
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = setInterval(poll, 5000);
    document.addEventListener('visibilitychange', onVisibility);
    const reader = reads.current;
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisibility); reader.cancel(); };
  }, [refresh]);
  useEffect(() => {
    if (busy || !actionControl.current) return;
    const control = actionControl.current;
    actionControl.current = null;
    const active = document.activeElement;
    if (!control.isConnected && (!active || active === document.body || !active.isConnected)) heading.current?.focus();
  }, [busy, data]);
  async function act(type: string, id?: string) { if (mutationPending.current || busy || loadError) return; mutationPending.current = true; reads.current.cancel(); actionControl.current = document.activeElement; setBusy(true); setError(null); try { const r = await fetch(`/api/client/${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type, id }) }); if (r.status === 404 || r.status === 410) { setData(undefined); setConsent(false); setLoadError({ errorCode: 'NOT_FOUND', status: r.status, message: 'This client link is unavailable or expired. Ask the project owner for a current link.' }); return; } if (!r.ok) { setError(await parseApiErrorResponse(r, 'Unable to confirm your decision. Check project status before trying again.')); return; } const d = await r.json(); setData(d); } catch (e) { setError({ message: e instanceof TypeError || e instanceof SyntaxError ? 'Unable to confirm your decision. Check the latest project status before trying again.' : e instanceof Error ? e.message : 'Unable to confirm your decision. Check project status before trying again.' }); } finally { mutationPending.current = false; setBusy(false); } }
  function retryRead() { actionControl.current = document.activeElement; void refresh(); }
  if (!data) return <main className="loading"><Loader2 size={23} className="spin" aria-hidden="true" />{loadError ? <ApiErrorBanner error={loadError} onRefresh={retryRead} /> : <p role="status">Opening your project…</p>}</main>;
  return <main className="client-shell"><header className="client-top"><div className="wordmark"><span className="brand-icon">n</span>nudge<span className="brand-dot">.</span></div><span className="mode-indicator"><span />{data.mode === 'demo' ? 'Simulated client experience' : 'PayPal sandbox · test money'}</span></header><div className="client-intro"><p className="eyebrow">GOOD WORK STARTS WITH A CLEAR AGREEMENT.</p><h1 ref={heading} tabIndex={-1}>{data.agreement?.title || 'Your project is being prepared.'}</h1><p>{data.agreement ? `${data.agreement.clientName}, here’s the work for your review.` : 'Your designer will share the scope once it is ready.'}</p><p>Review agreements and change quotes here. To request new work, contact your designer by email or chat.</p></div>{loadError && <ApiErrorBanner error={{ ...loadError, detail: 'Showing the last loaded project; decisions are paused until connection recovers.' }} onRefresh={retryRead} refreshLabel="Retry connection" />}{error && <ApiErrorBanner error={error} onRefresh={error.errorCode === 'VERSION_CONFLICT' ? retryRead : undefined} onDismiss={() => setError(null)} />}
    {busy && <p role="status">Saving your decision. Please wait; do not repeat it until the result is known.</p>}{data.agreement && <section className="card client-card"><div className="card-header"><h2>Your project scope</h2><span className={`badge ${data.agreementStatus === 'accepted' ? 'green' : 'amber'}`}>{data.agreementStatus === 'accepted' ? 'Accepted' : 'For your review'}</span></div><p>These are the deliverables and boundaries of your project. Changes will be proposed separately.</p><div className="clauses">{data.agreement.clauses.map(c => <div key={c.id}><span className="clause-id">{c.id}</span><p>{c.text}</p></div>)}</div><div className="client-price">{money(data.agreement.amountCents)} <small>USD · Original project</small></div>{data.agreementStatus === 'approved' ? <><label className="client-consent"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />I have reviewed the scope, deliverables, exclusions, and project price above.</label><button className="btn primary full" disabled={busy || !!loadError || !consent} onClick={() => act('acceptAgreement')}>Accept project scope <Check size={16} /></button></> : <p className="client-receipt"><ShieldCheck size={17} />Scope accepted {data.agreementAcceptedAt && new Date(data.agreementAcceptedAt).toLocaleString()}. No payment was taken by this acceptance.</p>}</section>}
    {data.proposals.map(p => <section className="card client-card" key={p.id}><div className="card-header"><h2>Proposed additional work</h2><div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><button type="button" className="btn" onClick={() => setProvenanceProposalId(p.id)}>View scope record</button><span className={`badge ${p.status === 'accepted' ? 'green' : 'amber'}`}>{p.status}</span></div></div><p>This work is separate from your original agreement.</p>{p.clientExplanation && <QuoteExplanation explanation={p.clientExplanation} />}{p.deliverables.map(d => <div className="deliverable" key={d}><FileText size={15} />{d}</div>)}<div className="client-price">{money(p.amountCents)} <small>USD · Additional price</small></div>{p.status === 'approved' ? <div className="card-actions"><button className="btn" disabled={busy || !!loadError} onClick={() => act('declineProposal', p.id)}>Decline change</button><button className="btn primary" disabled={busy || !!loadError} onClick={() => act('acceptProposal', p.id)}>Accept work & price <Check size={15} /></button></div> : <p className="client-receipt">{p.status === 'accepted' ? 'Change accepted. No payment was taken by this acceptance.' : 'Change declined. No additional invoice will be created for this proposal.'}</p>}</section>)}
    {data.invoices.map(i => {
      const presentation = clientInvoicePresentation(i.status, data.mode);
      return <section className="card client-card" key={i.id}><div className="card-header"><h2>Your invoice</h2><span className={`badge ${i.status === 'PAID' ? 'green' : 'amber'}`}>{presentation.label}</span></div><p className="invoice-id">{i.id}</p><div className="client-price">{money(i.outstandingCents)} <small>USD · {presentation.balanceCaption} {money(i.amountCents)}</small></div>{i.payUrl && ['UNPAID', 'PARTIALLY_PAID'].includes(i.status) ? <a href={i.payUrl} className="btn primary full" target="_blank" rel="noreferrer">Pay securely on PayPal sandbox <ArrowUpRight size={16} /></a> : <p>{presentation.message}</p>}</section>;
    })}
    {(() => {
      const selectedProposal = provenanceProposalId ? data.proposals.find(item => item.id === provenanceProposalId) : undefined;
      if (!selectedProposal) return null;
      const clientSafeInvoices: Invoice[] = data.invoices
        .filter(inv => inv.status !== 'DRAFT')
        .map(inv => ({ id: inv.id, proposalId: '', status: inv.status, amountCents: inv.amountCents, outstandingCents: inv.outstandingCents, payUrl: inv.payUrl, createdAt: '', dueDate: '', reminders: 0 }));
      return (
        <ProvenanceDrawer
          open={true}
          onClose={() => setProvenanceProposalId(null)}
          audience="client"
          agreementTitle={data.agreement?.title || 'Project agreement'}
          clauses={data.agreement?.clauses ?? []}
          proposal={{
            id: selectedProposal.id,
            status: selectedProposal.status,
            amountCents: selectedProposal.amountCents,
            deliverables: selectedProposal.deliverables,
            acceptedAt: selectedProposal.acceptedAt,
            clientExplanation: selectedProposal.clientExplanation,
          }}
          fingerprintSha256={data.acceptanceReceipt?.fingerprint?.value ?? null}
          invoices={clientSafeInvoices}
        />
      );
    })()}
    <footer className="client-footer"><ShieldCheck size={15} /><span>Acceptance records the decision of the person holding this private link.</span><span>{data.mode === 'demo' ? 'Illustrative data only. No real payment, AI call, or email.' : 'Sandbox prototype. No real money is transferred.'}</span></footer>
  </main>;
}
