import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import type { Workspace } from '@/lib/domain';
import { db, mode, mutate, log } from '@/lib/store';
import { sameOrigin } from '@/lib/auth';
import { apiErrorResponse, type SafeErrorCode } from '@/lib/api-errors';
import { clientLinkValid } from '@/lib/client-access';
import { clientAcceptanceReceipt } from '@/lib/acceptance-receipt';
import { boundedRequestText, clientReadWindow, clientDecisionWindow, RequestGuardError } from '@/lib/request-guards';
import { classifyError, logSafeDiagnostic } from '@/lib/safe-diagnostics';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ token: string }> };
class ClientDecisionError extends Error {
  constructor(message: string, public readonly errorCode: SafeErrorCode = 'BAD_REQUEST') { super(message); }
}
const responseHeaders = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const unavailable = () => apiErrorResponse('Client workspace is unavailable. Refresh to check the recorded decision before retrying.', 'STORAGE_UNAVAILABLE', 503);
function requestGuardCode(status: number): SafeErrorCode {
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 408) return 'REQUEST_TIMEOUT';
  return 'BAD_REQUEST';
}
function existingWorkspace(): Workspace | null {
  const row = db().prepare('SELECT body FROM workspaces WHERE mode = ?').get(mode()) as { body: string } | undefined;
  return row ? (JSON.parse(row.body) as Workspace) : null;
}
function clientView(s: Workspace) {
  return { mode: s.mode, agreement: s.agreementStatus === 'draft' ? null : s.agreement, agreementStatus: s.agreementStatus, agreementAcceptedAt: s.agreementAcceptedAt, proposals: s.proposals.filter(p => p.status !== 'draft').map(p => ({ id: p.id, deliverables: p.deliverables, amountCents: p.amountCents, status: p.status, acceptedAt: p.acceptedAt, clientExplanation: p.clientExplanation })), invoices: s.invoices.filter(i => i.status !== 'DRAFT' && i.proposalId !== 'example').map(i => ({ id: i.id, status: i.status, amountCents: i.amountCents, outstandingCents: i.outstandingCents, payUrl: i.payUrl })), acceptanceReceipt: clientAcceptanceReceipt(s) };
}
export async function GET(_request: NextRequest, context: Context) {
  const retry = clientReadWindow.take();
  if (retry) return apiErrorResponse('Too many client requests. Try again shortly.', 'RATE_LIMITED', 429, { retryAfter: retry });
  try {
    const workspace = existingWorkspace();
    if (!workspace || !clientLinkValid(workspace, (await context.params).token)) return apiErrorResponse('Client link not found.', 'NOT_FOUND', 404);
    return NextResponse.json(clientView(workspace), { headers: responseHeaders });
  } catch (error) { logSafeDiagnostic('client.get', classifyError(error)); return unavailable(); }
}
export async function POST(request: NextRequest, context: Context) {
  if (!sameOrigin(request)) return apiErrorResponse('Cross-site request rejected.', 'FORBIDDEN_ORIGIN', 403);
  const retry = clientDecisionWindow.take();
  if (retry) return apiErrorResponse('Too many client decisions. Try again shortly.', 'RATE_LIMITED', 429, { retryAfter: retry });
  try {
    const token = (await context.params).token;
    const existing = existingWorkspace();
    if (!existing || !clientLinkValid(existing, token)) return apiErrorResponse('Client link not found.', 'NOT_FOUND', 404);
    const text = await boundedRequestText(request, 8192);
    let input: unknown;
    try { input = JSON.parse(text); } catch { throw new ClientDecisionError('Invalid client decision. Supply valid JSON.', 'VALIDATION_ERROR'); }
    const parsed = z.object({ type: z.enum(['acceptAgreement', 'acceptProposal', 'declineProposal']), id: z.string().optional() }).safeParse(input);
    if (!parsed.success) throw new ClientDecisionError('Invalid client decision. Review the submitted fields.', 'VALIDATION_ERROR');
    const action = parsed.data;
    const view = mutate(s => {
      // Recheck after body parsing: the token can rotate or expire meanwhile.
      if (!clientLinkValid(s, token)) throw new ClientDecisionError('Client link is no longer valid.', 'BAD_REQUEST');
      if (s.processing) throw new ClientDecisionError('An action is already running. Refresh its status before starting another.', 'LEASE_ACTIVE');
      if (action.type === 'acceptAgreement') { if (s.agreementStatus !== 'approved') throw new ClientDecisionError('Only an approved agreement can be accepted.'); s.agreementStatus = 'accepted'; s.agreementAcceptedAt = new Date().toISOString(); log(s, 'Client link holder', 'Agreement accepted', 'Approved scope version 1 accepted through the private client link.'); }
      else { const p = s.proposals.find(p => p.id === action.id); if (!p || p.status !== 'approved') throw new ClientDecisionError('Proposal is no longer awaiting a decision.'); p.status = action.type === 'acceptProposal' ? 'accepted' : 'declined'; if (p.status === 'accepted') p.acceptedAt = new Date().toISOString(); log(s, 'Client link holder', p.status === 'accepted' ? 'Change accepted' : 'Change declined', 'The client link holder recorded a decision on the reviewed proposal.', p.id); }
      return clientView(s);
    });
    return NextResponse.json(view, { headers: responseHeaders });
  } catch (e) {
    if (e instanceof RequestGuardError) return apiErrorResponse(e.message, requestGuardCode(e.status), e.status);
    if (e instanceof ClientDecisionError) return apiErrorResponse(e.message, e.errorCode, 400);
    logSafeDiagnostic('client.post', classifyError(e));
    return unavailable();
  }
}
