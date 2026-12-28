'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, FileSearch, Mail, ShieldAlert } from 'lucide-react';
import type { Agreement } from '@/lib/domain';
import type { BriefCandidate } from '@/lib/brief';
import type { BriefHeuristicResult } from '@/lib/brief-heuristics';

const BRIEF_HEURISTIC_MAX_CHARS: number = 10000;
const BRIEF_HEURISTIC_DISCLAIMER: string =
  'Deterministic heuristic extraction only. Human owner review and explicit confirmation of all fields, scope, and terms remain required.';
import {
  POLITE_PUSHBACK_DISCLAIMER,
  composePolitePushback,
  type PushbackReference,
  type PushbackTone,
} from '@/lib/polite-pushback';
import { scanSowRedFlags, type SowRedFlagReport } from '@/lib/sow-red-flags';

type SowRedFlagPanelProps = {
  title: string;
  clientName: string;
  clientEmail: string;
  amountCents: number;
  clauseTexts: readonly string[];
};

export function SowRedFlagPanel({
  title,
  clientName,
  clientEmail,
  amountCents,
  clauseTexts,
}: SowRedFlagPanelProps) {
  const report: SowRedFlagReport | null = useMemo(() => {
    const cleaned = clauseTexts.map(text => text.trim()).filter(Boolean);
    if (cleaned.length < 2) return null;
    const agreement: Agreement = {
      title: title.trim().length >= 3 ? title.trim() : 'Draft project',
      clientName: clientName.trim().length >= 2 ? clientName.trim() : 'Client',
      clientEmail: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail.trim())
        ? clientEmail.trim()
        : 'client@example.com',
      amountCents: Number.isSafeInteger(amountCents) && amountCents >= 100 ? amountCents : 100,
      clauses: cleaned.slice(0, 12).map((text, index) => ({ id: `S${index + 1}`, text })),
    };
    return scanSowRedFlags(agreement);
  }, [amountCents, clauseTexts, clientEmail, clientName, title]);

  if (!report) return null;

  const badgeClass: string =
    report.riskLevel === 'high'
      ? 'badge danger'
      : report.riskLevel === 'medium'
        ? 'badge amber'
        : 'badge green';

  return (
    <details
      data-testid="sow-red-flag-panel"
      style={{
        margin: '12px 0',
        padding: '12px 14px',
        borderRadius: '10px',
        border: '1px solid var(--line, #e4e8de)',
        background: '#fafcf7',
      }}
    >
      <summary
        style={{
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          flexWrap: 'wrap',
          fontSize: '13px',
          fontWeight: 600,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
          <ShieldAlert size={15} aria-hidden="true" />
          Pre-send SOW risk scan (no AI)
        </span>
        <span className={badgeClass}>
          {report.riskLevel} risk · {report.findings.length}{' '}
          {report.findings.length === 1 ? 'finding' : 'findings'}
        </span>
      </summary>

      <div style={{ marginTop: '10px', fontSize: '12px', overflowWrap: 'anywhere' }}>
        <p className="muted" style={{ margin: '0 0 8px' }}>
          {report.disclaimer}
        </p>

        {report.findings.length === 0 ? (
          <p style={{ margin: 0, color: '#244d38' }}>
            <Check size={14} aria-hidden="true" /> Core guardrails detected (exclusions, revision cap, and timeline cues).
          </p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {report.findings.map((finding, idx) => (
              <li key={`${finding.code}-${finding.clauseId ?? 'all'}-${idx}`}>
                <strong>
                  [{finding.severity.toUpperCase()}] {finding.title}
                </strong>
                {finding.clauseId ? ` (${finding.clauseId})` : ''}
                {finding.matchedTerm ? ` — term "${finding.matchedTerm}"` : ''}
                <div className="muted">{finding.explanation}</div>
                <div>
                  <strong>Guardrail:</strong> {finding.suggestedGuardrail}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

type BriefHeuristicPanelProps = {
  disabled?: boolean;
  onApply: (candidate: BriefCandidate) => void;
};

export function BriefHeuristicPanel({ disabled = false, onApply }: BriefHeuristicPanelProps) {
  const [notes, setNotes] = useState<string>('');
  const [result, setResult] = useState<BriefHeuristicResult | null>(null);
  const [error, setError] = useState<string>('');
  const [extracting, setExtracting] = useState<boolean>(false);

  async function handleExtract(): Promise<void> {
    const trimmed: string = notes.trim();
    if (!trimmed) {
      setError('Paste a client brief or email before extracting.');
      setResult(null);
      return;
    }
    setExtracting(true);
    try {
      const response = await fetch('/api/zero-ai-assist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ notes: notes.slice(0, BRIEF_HEURISTIC_MAX_CHARS) }),
      });
      const payload: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message: string =
          payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error?: unknown }).error === 'string'
            ? (payload as { error: string }).error
            : 'Could not extract heuristic fields from the brief.';
        setResult(null);
        setError(message);
        return;
      }
      setResult(payload as BriefHeuristicResult);
      setError('');
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Could not extract heuristic fields from the brief.');
    } finally {
      setExtracting(false);
    }
  }

  return (
    <details
      data-testid="brief-heuristic-panel"
      style={{
        margin: '12px 0',
        padding: '12px 14px',
        borderRadius: '10px',
        border: '1px solid var(--line, #e4e8de)',
        background: '#fafcf7',
      }}
    >
      <summary
        style={{
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '13px',
          fontWeight: 600,
        }}
      >
        <FileSearch size={15} aria-hidden="true" />
        Extract draft from raw brief (no AI)
      </summary>

      <div style={{ marginTop: '10px', fontSize: '12px', overflowWrap: 'anywhere' }}>
        <p className="muted" style={{ margin: '0 0 8px' }}>
          {BRIEF_HEURISTIC_DISCLAIMER}
        </p>

        <label style={{ display: 'block', marginBottom: '8px' }}>
          Raw brief or email text
          <textarea
            data-testid="brief-heuristic-input"
            rows={4}
            maxLength={BRIEF_HEURISTIC_MAX_CHARS}
            disabled={disabled}
            value={notes}
            onChange={event => setNotes(event.target.value)}
            placeholder="Project Title: Studio Refresh&#10;Client: Fictional Co (billing@fictional.example)&#10;Total: USD 1,500&#10;- Five marketing pages&#10;- Two minor revision rounds; booking excluded"
          />
        </label>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
          <button
            type="button"
            className="btn"
            disabled={disabled || extracting}
            onClick={() => void handleExtract()}
            data-testid="brief-heuristic-extract-btn"
          >
            {extracting ? 'Extracting…' : 'Extract locally (no AI)'}
          </button>
          {result && (
            <button
              type="button"
              className="btn primary"
              disabled={disabled}
              onClick={() => onApply(result.candidate)}
              data-testid="brief-heuristic-apply-btn"
            >
              Apply to form for review
            </button>
          )}
        </div>

        {error && (
          <p role="alert" style={{ color: '#8f2d22', margin: '4px 0' }}>
            {error}
          </p>
        )}

        {result && (
          <div data-testid="brief-heuristic-result" style={{ marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <span className="badge neutral">Advisory — human decision required</span>
              {result.candidate.currency && (
                <span className="badge neutral">Currency: {result.candidate.currency}</span>
              )}
              {result.candidate.amountCents !== null && (
                <span className="badge neutral">
                  Amount: {(result.candidate.amountCents / 100).toFixed(2)} {result.candidate.currency ?? ''}
                </span>
              )}
            </div>
            {result.candidate.title && <div><strong>Title:</strong> {result.candidate.title}</div>}
            {result.candidate.clientName && <div><strong>Client:</strong> {result.candidate.clientName}</div>}
            {result.candidate.clientEmail && <div><strong>Email:</strong> {result.candidate.clientEmail}</div>}
            {result.candidate.clauses.length > 0 && (
              <div>
                <strong>Clauses ({result.candidate.clauses.length}):</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
                  {result.candidate.clauses.map((clause, index) => (
                    <li key={`bh-clause-${index}`}>{clause}</li>
                  ))}
                </ul>
              </div>
            )}
            {result.candidate.unresolved.length > 0 && (
              <div style={{ color: '#6b4512' }}>
                <AlertTriangle size={13} aria-hidden="true" />{' '}
                <strong>Needs review ({result.candidate.unresolved.length}):</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
                  {result.candidate.unresolved.map((item, index) => (
                    <li key={`bh-unres-${index}`}>
                      [{item.field}] {item.question}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}

type PolitePushbackPanelProps = {
  clientName: string;
  projectTitle: string;
  deliverables: readonly string[];
  amountCents: number;
  references: readonly PushbackReference[];
  clientPortalPath?: string;
};

export function PolitePushbackPanel({
  clientName,
  projectTitle,
  deliverables,
  amountCents,
  references,
  clientPortalPath,
}: PolitePushbackPanelProps) {
  const [tone, setTone] = useState<PushbackTone>('warm');
  const [copied, setCopied] = useState<boolean>(false);

  const draft = useMemo(() => {
    const safeDeliverables = deliverables.map(item => item.trim()).filter(Boolean).slice(0, 12);
    if (safeDeliverables.length === 0) return null;
    try {
      return composePolitePushback({
        tone,
        clientName: clientName.trim() || 'Client',
        projectTitle: projectTitle.trim() || 'Project',
        deliverables: safeDeliverables,
        amountMinor: Number.isSafeInteger(amountCents) && amountCents >= 0 ? amountCents : 0,
        currency: 'USD',
        references: references.slice(0, 12).map(ref => ({ id: ref.id, text: ref.text })),
        clientPortalUrl: clientPortalPath ?? null,
      });
    } catch {
      return null;
    }
  }, [amountCents, clientName, clientPortalPath, deliverables, projectTitle, references, tone]);

  if (!draft) return null;

  async function handleCopy(): Promise<void> {
    if (!draft) return;
    const text: string = `Subject: ${draft.subject}\n\n${draft.body}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <details
      data-testid="polite-pushback-panel"
      style={{
        marginTop: '12px',
        padding: '10px 12px',
        borderRadius: '10px',
        border: '1px solid var(--line, #e4e8de)',
        background: '#fafcf7',
      }}
    >
      <summary
        style={{
          cursor: 'pointer',
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          fontSize: '12px',
          fontWeight: 600,
        }}
      >
        <Mail size={14} aria-hidden="true" />
        Draft polite scope reply (no AI)
      </summary>

      <div style={{ marginTop: '10px', fontSize: '12px', overflowWrap: 'anywhere' }}>
        <p className="muted" style={{ margin: '0 0 8px' }}>
          {POLITE_PUSHBACK_DISCLAIMER}
        </p>

        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '8px' }}>
          {(['warm', 'direct', 'firm'] as const).map(option => (
            <button
              key={option}
              type="button"
              className={tone === option ? 'btn primary' : 'btn'}
              aria-pressed={tone === option}
              data-testid={`pushback-tone-${option}`}
              onClick={() => {
                setTone(option);
                setCopied(false);
              }}
            >
              {option.charAt(0).toUpperCase() + option.slice(1)}
            </button>
          ))}
          <button
            type="button"
            className="btn"
            onClick={() => void handleCopy()}
            data-testid="pushback-copy-btn"
          >
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy draft'}
          </button>
        </div>

        <div
          data-testid="pushback-draft-output"
          style={{
            padding: '10px 12px',
            borderRadius: '8px',
            background: '#ffffff',
            border: '1px solid var(--line, #e4e8de)',
            whiteSpace: 'pre-wrap',
            fontFamily: 'inherit',
            lineHeight: 1.45,
          }}
        >
          <strong>Subject:</strong> {draft.subject}
          {'\n\n'}
          {draft.body}
        </div>
      </div>
    </details>
  );
}
