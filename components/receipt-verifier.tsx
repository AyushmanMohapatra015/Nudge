'use client';

import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileUp,
  Link2,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  CanonicalAcceptedAgreement,
  CanonicalAcceptedExtra,
  CanonicalAcceptedTermsPayload,
} from '@/lib/acceptance-receipt';
import type { AcceptanceChainEntry } from '@/lib/acceptance-dossier';

export type ReceiptVerifierAudience = 'owner' | 'client';

export type ReceiptVerifierProps = {
  audience?: ReceiptVerifierAudience;
  enableServerCompare?: boolean;
  dossierEndpoint?: string;
};

export type TamperedFieldDiff = {
  field: string;
  claimed: string;
  recomputed: string;
};

export type OfflineChainCheckResult = {
  valid: boolean;
  entryCount: number;
  brokenAtSeq: number | null;
  reason: string | null;
  latestPayloadHash: string | null;
};

export type OfflineVerificationReport = {
  status: 'pass' | 'warn' | 'fail';
  headline: string;
  claimedFingerprint: string | null;
  recomputedFingerprint: string | null;
  fingerprintMatch: boolean | null;
  tamperedDiffs: TamperedFieldDiff[];
  chainResult: OfflineChainCheckResult | null;
  modeLabel: string | null;
  receiptStatus: string | null;
  projectTitle: string | null;
  totalAcceptedCents: number | null;
};

type RawRecord = Record<string, unknown>;

const GENESIS_PREVIOUS_HASH: string = '0'.repeat(64);
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const MAX_OFFLINE_JSON_BYTES: number = 512_000;

const HONEST_FINGERPRINT_NOTICE: string =
  'SHA-256 content fingerprint (not a legal signature or verified identity). Offline verification runs locally in your browser via Web Crypto with zero server uploads.';

/**
 * Deterministic JSON serialization with lexicographically sorted object keys.
 * Byte-for-byte parity with `canonicalJson` in `lib/acceptance-receipt.ts`.
 */
export function canonicalJsonBrowser(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return (
      '[' +
      value.map(item => (item === undefined ? 'null' : canonicalJsonBrowser(item))).join(',') +
      ']'
    );
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return (
    '{' +
    entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalJsonBrowser(entryValue)}`).join(',') +
    '}'
  );
}

/** Browser-native SHA-256 hex digest using Web Crypto (`crypto.subtle.digest`). */
export async function sha256HexBrowser(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digestBuffer = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digestBuffer);
  let hex: string = '';
  for (let i: number = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeAgreement(raw: unknown): CanonicalAcceptedAgreement | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) throw new Error('agreedScope must be an object or null.');
  const title: string = typeof raw.title === 'string' ? raw.title : '';
  const clientName: string = typeof raw.clientName === 'string' ? raw.clientName : '';
  const clientEmail: string = typeof raw.clientEmail === 'string' ? raw.clientEmail : '';
  const amountCents: number =
    typeof raw.amountCents === 'number' && Number.isSafeInteger(raw.amountCents) ? raw.amountCents : -1;
  if (!title || !clientName || !clientEmail || amountCents < 0 || !Array.isArray(raw.clauses)) {
    throw new Error('agreedScope is missing required canonical fields.');
  }
  const clauses: { id: string; text: string }[] = raw.clauses.map(item => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.text !== 'string') {
      throw new Error('agreedScope.clauses contains an invalid clause entry.');
    }
    return { id: item.id, text: item.text };
  });
  const acceptedAt: string | null =
    raw.acceptedAt === null || raw.acceptedAt === undefined
      ? null
      : typeof raw.acceptedAt === 'string'
        ? raw.acceptedAt
        : (() => {
            throw new Error('agreedScope.acceptedAt must be a string or null.');
          })();
  return { title, clientName, clientEmail, amountCents, clauses, acceptedAt };
}

function normalizeExtras(raw: unknown): CanonicalAcceptedExtra[] {
  if (!Array.isArray(raw)) {
    throw new Error('acceptedExtras must be an array.');
  }
  const extras: CanonicalAcceptedExtra[] = raw.map(item => {
    if (!isRecord(item)) throw new Error('acceptedExtras contains a non-object entry.');
    if (
      typeof item.id !== 'string' ||
      typeof item.amountCents !== 'number' ||
      !Number.isSafeInteger(item.amountCents) ||
      item.amountCents < 0 ||
      !Array.isArray(item.deliverables)
    ) {
      throw new Error('acceptedExtras entry has invalid id, amountCents, or deliverables.');
    }
    const deliverables: string[] = item.deliverables.map(d => {
      if (typeof d !== 'string') throw new Error('Deliverable must be a string.');
      return d;
    });
    const acceptedAt: string | null =
      item.acceptedAt === null || item.acceptedAt === undefined
        ? null
        : typeof item.acceptedAt === 'string'
          ? item.acceptedAt
          : (() => {
              throw new Error('acceptedExtra.acceptedAt must be a string or null.');
            })();

    let clientExplanation: CanonicalAcceptedExtra['clientExplanation'] = null;
    if (item.clientExplanation !== null && item.clientExplanation !== undefined) {
      if (
        !isRecord(item.clientExplanation) ||
        typeof item.clientExplanation.message !== 'string' ||
        !Array.isArray(item.clientExplanation.references)
      ) {
        throw new Error('clientExplanation has invalid structure.');
      }
      const refs: { id: string; text: string }[] = item.clientExplanation.references
        .map(ref => {
          if (!isRecord(ref) || typeof ref.id !== 'string' || typeof ref.text !== 'string') {
            throw new Error('clientExplanation.references contains an invalid entry.');
          }
          return { id: ref.id, text: ref.text };
        })
        .sort((a, b) => a.id.localeCompare(b.id));
      clientExplanation = { message: item.clientExplanation.message, references: refs };
    }

    return {
      id: item.id,
      amountCents: item.amountCents,
      deliverables,
      acceptedAt,
      clientExplanation,
    };
  });

  return extras.sort((a, b) => a.id.localeCompare(b.id));
}

export async function verifyAcceptanceChainOffline(
  entries: readonly unknown[],
): Promise<OfflineChainCheckResult> {
  if (entries.length === 0) {
    return {
      valid: false,
      entryCount: 0,
      brokenAtSeq: null,
      reason: 'Acceptance chain is empty.',
      latestPayloadHash: null,
    };
  }

  let prev: AcceptanceChainEntry | null = null;

  for (let i: number = 0; i < entries.length; i++) {
    const raw = entries[i];
    if (!isRecord(raw)) {
      return {
        valid: false,
        entryCount: entries.length,
        brokenAtSeq: i + 1,
        reason: `Entry at index ${i} is not a valid object.`,
        latestPayloadHash: null,
      };
    }

    const seq = raw.seq;
    const recordedAt = raw.recordedAt;
    const previousHash = raw.previousHash;
    const payloadHash = raw.payloadHash;
    const totalAcceptedCents = raw.totalAcceptedCents;
    const chainHash = raw.chainHash;

    if (
      typeof seq !== 'number' ||
      !Number.isSafeInteger(seq) ||
      typeof recordedAt !== 'string' ||
      typeof previousHash !== 'string' ||
      !SHA256_HEX_RE.test(previousHash) ||
      typeof payloadHash !== 'string' ||
      !SHA256_HEX_RE.test(payloadHash) ||
      typeof totalAcceptedCents !== 'number' ||
      !Number.isSafeInteger(totalAcceptedCents) ||
      totalAcceptedCents < 0 ||
      typeof chainHash !== 'string' ||
      !SHA256_HEX_RE.test(chainHash)
    ) {
      return {
        valid: false,
        entryCount: entries.length,
        brokenAtSeq: typeof seq === 'number' ? seq : i + 1,
        reason: `Malformed hash-chain fields at index ${i}.`,
        latestPayloadHash: null,
      };
    }

    const expectedSeq: number = i + 1;
    if (seq !== expectedSeq) {
      return {
        valid: false,
        entryCount: entries.length,
        brokenAtSeq: seq,
        reason: `Expected sequence ${expectedSeq}, found ${seq}.`,
        latestPayloadHash: null,
      };
    }

    if (i === 0) {
      if (previousHash !== GENESIS_PREVIOUS_HASH) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: seq,
          reason: 'Sequence 1 must reference the 64-zero genesis previousHash.',
          latestPayloadHash: null,
        };
      }
    } else if (prev !== null) {
      if (previousHash === GENESIS_PREVIOUS_HASH) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: seq,
          reason: 'Genesis previousHash is not permitted after sequence 1.',
          latestPayloadHash: null,
        };
      }
      if (previousHash !== prev.chainHash) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: seq,
          reason: `previousHash at sequence ${seq} does not match chainHash of sequence ${prev.seq}.`,
          latestPayloadHash: null,
        };
      }
      if (Date.parse(recordedAt) < Date.parse(prev.recordedAt)) {
        return {
          valid: false,
          entryCount: entries.length,
          brokenAtSeq: seq,
          reason: `recordedAt at sequence ${seq} moves backward in time.`,
          latestPayloadHash: null,
        };
      }
    }

    const expectedChainHash: string = await sha256HexBrowser(
      canonicalJsonBrowser({
        seq,
        recordedAt,
        previousHash,
        payloadHash,
        totalAcceptedCents,
      }),
    );

    if (chainHash !== expectedChainHash) {
      return {
        valid: false,
        entryCount: entries.length,
        brokenAtSeq: seq,
        reason: `chainHash mismatch at sequence ${seq}.`,
        latestPayloadHash: null,
      };
    }

    prev = { seq, recordedAt, previousHash, payloadHash, totalAcceptedCents, chainHash };
  }

  return {
    valid: true,
    entryCount: entries.length,
    brokenAtSeq: null,
    reason: null,
    latestPayloadHash: prev ? prev.payloadHash : null,
  };
}

export async function verifyReceiptJsonOffline(rawJson: string): Promise<OfflineVerificationReport> {
  if (rawJson.length > MAX_OFFLINE_JSON_BYTES) {
    throw new Error('JSON input exceeds the 512 KB offline verification limit.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON syntax. Paste or drop a valid Nudge receipt or hash-chain JSON file.');
  }

  if (Array.isArray(parsed)) {
    const chainResult = await verifyAcceptanceChainOffline(parsed);
    return {
      status: chainResult.valid ? 'pass' : 'fail',
      headline: chainResult.valid
        ? `Chain Continuity Verified (${chainResult.entryCount} entries)`
        : `Chain Continuity Failed${chainResult.brokenAtSeq !== null ? ` at seq #${chainResult.brokenAtSeq}` : ''}`,
      claimedFingerprint: null,
      recomputedFingerprint: null,
      fingerprintMatch: null,
      tamperedDiffs: [],
      chainResult,
      modeLabel: null,
      receiptStatus: null,
      projectTitle: null,
      totalAcceptedCents: null,
    };
  }

  if (!isRecord(parsed)) {
    throw new Error('Expected a receipt JSON object or acceptance chain array.');
  }

  const receiptObj: RawRecord = isRecord(parsed.receipt) ? parsed.receipt : parsed;
  const rawChain: unknown[] | null = Array.isArray(parsed.chain)
    ? parsed.chain
    : Array.isArray(receiptObj.chain)
      ? receiptObj.chain
      : null;

  const chainResult: OfflineChainCheckResult | null = rawChain
    ? await verifyAcceptanceChainOffline(rawChain)
    : null;

  const agreedScope = normalizeAgreement(receiptObj.agreedScope);
  const acceptedExtras = normalizeExtras(receiptObj.acceptedExtras ?? []);

  const originalAgreementCents: number = agreedScope ? agreedScope.amountCents : 0;
  let acceptedExtrasCents: number = 0;
  for (const extra of acceptedExtras) {
    acceptedExtrasCents += extra.amountCents;
  }
  const recomputedTotalCents: number = originalAgreementCents + acceptedExtrasCents;

  const canonicalPayload: CanonicalAcceptedTermsPayload = {
    schemaVersion: 1,
    currency: 'USD',
    agreement: agreedScope,
    acceptedExtras,
    totalAcceptedCents: recomputedTotalCents,
  };

  const recomputedFingerprint: string = await sha256HexBrowser(canonicalJsonBrowser(canonicalPayload));

  const fingerprintObj = isRecord(receiptObj.fingerprint) ? receiptObj.fingerprint : null;
  const claimedFingerprint: string | null =
    fingerprintObj && typeof fingerprintObj.value === 'string' ? fingerprintObj.value : null;

  const tamperedDiffs: TamperedFieldDiff[] = [];

  if (claimedFingerprint !== null && claimedFingerprint !== recomputedFingerprint) {
    tamperedDiffs.push({
      field: 'fingerprint.value',
      claimed: claimedFingerprint,
      recomputed: recomputedFingerprint,
    });
  }

  if (isRecord(receiptObj.totals)) {
    const totals = receiptObj.totals;
    if (
      typeof totals.originalAgreementCents === 'number' &&
      totals.originalAgreementCents !== originalAgreementCents
    ) {
      tamperedDiffs.push({
        field: 'totals.originalAgreementCents',
        claimed: String(totals.originalAgreementCents),
        recomputed: String(originalAgreementCents),
      });
    }
    if (
      typeof totals.acceptedExtrasCents === 'number' &&
      totals.acceptedExtrasCents !== acceptedExtrasCents
    ) {
      tamperedDiffs.push({
        field: 'totals.acceptedExtrasCents',
        claimed: String(totals.acceptedExtrasCents),
        recomputed: String(acceptedExtrasCents),
      });
    }
    if (
      typeof totals.totalAcceptedCents === 'number' &&
      totals.totalAcceptedCents !== recomputedTotalCents
    ) {
      tamperedDiffs.push({
        field: 'totals.totalAcceptedCents',
        claimed: String(totals.totalAcceptedCents),
        recomputed: String(recomputedTotalCents),
      });
    }
  }

  const fingerprintMatch: boolean =
    claimedFingerprint !== null &&
    SHA256_HEX_RE.test(claimedFingerprint) &&
    claimedFingerprint === recomputedFingerprint;

  const chainFailed: boolean = chainResult !== null && !chainResult.valid;
  const receiptStatus: string | null =
    typeof receiptObj.status === 'string' ? receiptObj.status : null;

  let status: 'pass' | 'warn' | 'fail' = 'pass';
  let headline: string = 'Canonical Hash Match';

  if (!fingerprintMatch || tamperedDiffs.length > 0 || chainFailed) {
    status = 'fail';
    headline = !fingerprintMatch
      ? 'Tampered or Mismatched Fingerprint'
      : chainFailed
        ? 'Hash Match Failed Chain Continuity'
        : 'Totals Mismatch Detected';
  } else if (receiptStatus === 'pending-agreement') {
    status = 'warn';
    headline = 'Canonical Hash Match (Agreement Pending Acceptance)';
  }

  return {
    status,
    headline,
    claimedFingerprint,
    recomputedFingerprint,
    fingerprintMatch,
    tamperedDiffs,
    chainResult,
    modeLabel: typeof receiptObj.mode === 'string' ? receiptObj.mode : null,
    receiptStatus,
    projectTitle: agreedScope ? agreedScope.title : null,
    totalAcceptedCents: recomputedTotalCents,
  };
}

function formatUsdMinor(cents: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents === 0 ? 0 : cents / 100);
}

export default function ReceiptVerifier({
  audience = 'owner',
  enableServerCompare = false,
  dossierEndpoint = '/api/receipt/dossier',
}: ReceiptVerifierProps) {
  const [rawJson, setRawJson] = useState<string>('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<boolean>(false);
  const [report, setReport] = useState<OfflineVerificationReport | null>(null);
  const [serverCompareNote, setServerCompareNote] = useState<string | null>(null);
  const [comparingServer, setComparingServer] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const runOfflineVerify = async (textToVerify: string): Promise<void> => {
    setError(null);
    setServerCompareNote(null);
    if (!textToVerify.trim()) {
      setReport(null);
      setError('Paste receipt JSON or select a .json file first.');
      return;
    }
    setVerifying(true);
    try {
      const result = await verifyReceiptJsonOffline(textToVerify);
      setReport(result);
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : 'Unable to verify receipt JSON.');
    } finally {
      setVerifying(false);
    }
  };

  const loadFile = async (file: File): Promise<void> => {
    setFileName(file.name);
    const content: string = await file.text();
    setRawJson(content);
    await runOfflineVerify(content);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (file) {
      void loadFile(file);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void loadFile(file);
    }
  };

  const handleCompareWithLiveServer = async (): Promise<void> => {
    setError(null);
    setServerCompareNote(null);
    if (!rawJson.trim()) {
      setError('Provide receipt JSON before comparing with the live server.');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      setError('Invalid JSON syntax.');
      return;
    }

    setComparingServer(true);
    try {
      const payload = Array.isArray(parsed)
        ? { type: 'verifyChain', entries: parsed, compareToLive: true }
        : { type: 'diff', baseReceipt: parsed };
      const response = await fetch(dossierEndpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        setError(typeof data.error === 'string' ? data.error : 'Server comparison failed.');
        return;
      }
      if (typeof data.fingerprintMatch === 'boolean') {
        setServerCompareNote(
          data.fingerprintMatch
            ? 'Live server comparison: matches current stored workspace fingerprint.'
            : `Live server comparison: differs from current workspace (net delta: ${String(data.netDeltaUsd ?? 'changed')}).`,
        );
      } else if (typeof data.matchesLiveWorkspace === 'boolean') {
        setServerCompareNote(
          data.matchesLiveWorkspace
            ? 'Live server comparison: latest chain entry matches current workspace.'
            : 'Live server comparison: chain differs from current workspace.',
        );
      } else {
        setServerCompareNote('Live server comparison completed.');
      }
    } catch {
      setError('Could not reach live server for comparison. Offline verification remains unaffected.');
    } finally {
      setComparingServer(false);
    }
  };

  const statusColors =
    report?.status === 'pass'
      ? { bg: '#eef7ea', border: '#b7d6b0', ink: '#1f5137' }
      : report?.status === 'warn'
        ? { bg: '#fff9eb', border: '#e5cb94', ink: '#80521c' }
        : { bg: '#fff2ef', border: '#e6b8ae', ink: '#8b261d' };

  return (
    <section
      aria-label="Offline Receipt Verifier and Dossier Panel"
      data-testid="receipt-verifier"
      className="card"
      style={{ padding: '20px', maxWidth: '100%' }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow" style={{ margin: '0 0 4px' }}>
            OFFLINE WEB CRYPTO VERIFIER · ZERO SERVER UPLOADS
          </p>
          <h2 style={{ fontSize: '17px', margin: 0 }}>Receipt and Hash-Chain Verifier</h2>
          <p style={{ fontSize: '12px', color: 'var(--muted, #4d6047)', marginTop: '4px' }}>
            {HONEST_FINGERPRINT_NOTICE}
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {audience === 'owner' && (
            <a href={`${dossierEndpoint}?audience=owner&format=html&download=1`} className="btn" data-testid="download-owner-dossier">
              <Download size={14} aria-hidden="true" />
              <span>Owner Dossier (HTML)</span>
            </a>
          )}
          <a href={`${dossierEndpoint}?audience=client&format=html&download=1`} className="btn" data-testid="download-client-dossier">
            <Printer size={14} aria-hidden="true" />
            <span>Client Dossier (Print/HTML)</span>
          </a>
        </div>
      </div>

      <div
        data-testid="receipt-dropzone"
        onDragOver={event => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        style={{ border: `2px dashed ${isDragging ? '#2b6448' : '#cfd7c8'}`, borderRadius: '10px', padding: '16px', background: isDragging ? '#f0f6ec' : '#fafbf7', textAlign: 'center', marginBottom: '14px' }}
      >
        <FileUp size={20} aria-hidden="true" style={{ color: 'var(--green, #2b6448)' }} />
        <p style={{ fontSize: '12px', margin: '6px 0 10px' }}>
          Drop a Nudge receipt or acceptance chain <code>.json</code> file here, or choose a file locally.
          {fileName ? ` Loaded: ${fileName}` : ''}
        </p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          aria-label="Upload receipt JSON file"
          data-testid="receipt-file-input"
          onChange={handleFileChange}
          style={{ width: '100%', maxWidth: '280px', margin: '0 auto', padding: '6px', boxSizing: 'border-box' }}
        />
      </div>

      <label htmlFor="receipt-json-textarea" style={{ display: 'block', marginBottom: '10px' }}>
        Or paste receipt / chain JSON directly
        <textarea
          id="receipt-json-textarea"
          data-testid="receipt-json-input"
          rows={6}
          value={rawJson}
          onChange={event => setRawJson(event.target.value)}
          placeholder='{"schemaVersion":1,"currency":"USD","fingerprint":{"algorithm":"sha256","value":"..."},...}'
        />
      </label>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '14px' }}>
        <button
          type="button"
          className="btn primary"
          disabled={verifying}
          onClick={() => void runOfflineVerify(rawJson)}
          data-testid="verify-offline-btn"
        >
          <ShieldCheck size={14} aria-hidden="true" />
          <span>{verifying ? 'Verifying…' : 'Verify Offline (Zero Upload)'}</span>
        </button>

        {enableServerCompare && (
          <button
            type="button"
            className="btn"
            disabled={comparingServer}
            onClick={() => void handleCompareWithLiveServer()}
            data-testid="compare-live-server-btn"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{comparingServer ? 'Comparing…' : 'Compare with live server'}</span>
          </button>
        )}
      </div>

      {error && (
        <div role="alert" data-testid="receipt-verifier-error" className="error-banner" style={{ marginBottom: '12px' }}>
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {serverCompareNote && (
        <div role="status" data-testid="receipt-server-compare-note" style={{ padding: '10px 12px', borderRadius: '8px', border: '1px solid #d5e2ce', background: '#f5f9f2', fontSize: '12px', marginBottom: '12px' }}>
          {serverCompareNote}
        </div>
      )}

      {report && (
        <div
          role="status"
          aria-live="polite"
          data-testid="receipt-verification-result"
          data-status={report.status}
          style={{ border: `1px solid ${statusColors.border}`, background: statusColors.bg, color: statusColors.ink, borderRadius: '10px', padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {report.status === 'pass' ? (
              <CheckCircle2 size={18} aria-hidden="true" />
            ) : report.status === 'warn' ? (
              <AlertTriangle size={18} aria-hidden="true" />
            ) : (
              <ShieldAlert size={18} aria-hidden="true" />
            )}
            <strong data-testid="receipt-verification-headline" style={{ fontSize: '14px' }}>
              {report.headline}
            </strong>
            {report.modeLabel && <span className="badge">{report.modeLabel}</span>}
            {report.receiptStatus && <span className="badge">{report.receiptStatus}</span>}
          </div>

          {report.projectTitle !== null && (
            <div style={{ fontSize: '12px' }}>
              <strong>Project:</strong> {report.projectTitle}
              {report.totalAcceptedCents !== null
                ? ` · Accepted total: ${formatUsdMinor(report.totalAcceptedCents)} (${report.totalAcceptedCents} cents)`
                : ''}
            </div>
          )}

          {report.recomputedFingerprint !== null && (
            <div style={{ background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '10px 12px', fontSize: '11px', color: 'var(--ink, #263d33)' }}>
              <div>
                <strong>Recomputed SHA-256:</strong>{' '}
                <code data-testid="recomputed-sha256" style={{ wordBreak: 'break-all' }}>
                  {report.recomputedFingerprint}
                </code>
              </div>
              {report.claimedFingerprint !== null && (
                <div style={{ marginTop: '4px' }}>
                  <strong>Claimed SHA-256:</strong>{' '}
                  <code data-testid="claimed-sha256" style={{ wordBreak: 'break-all' }}>
                    {report.claimedFingerprint}
                  </code>
                </div>
              )}
            </div>
          )}

          {report.tamperedDiffs.length > 0 && (
            <div data-testid="tampered-fields-diff" style={{ background: '#ffffff', border: '1px solid #e6b8ae', borderRadius: '7px', padding: '10px 12px', fontSize: '12px', color: '#263d33' }}>
              <strong style={{ display: 'block', marginBottom: '6px', color: '#8b261d' }}>
                Tampered / Mismatched Fields ({report.tamperedDiffs.length})
              </strong>
              <ul style={{ margin: 0, paddingLeft: '18px' }}>
                {report.tamperedDiffs.map((diff, idx) => (
                  <li key={`diff-${idx}`} style={{ marginBottom: '4px', overflowWrap: 'anywhere' }}>
                    <code>{diff.field}</code>: claimed <code>{diff.claimed}</code> vs. recomputed{' '}
                    <code>{diff.recomputed}</code>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {report.chainResult !== null && (
            <div data-testid="chain-continuity-result" style={{ background: '#ffffff', border: '1px solid var(--line, #e6e9e2)', borderRadius: '7px', padding: '10px 12px', fontSize: '12px', color: '#263d33' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Link2 size={14} aria-hidden="true" />
                <strong>
                  Hash-Chain Continuity:{' '}
                  {report.chainResult.valid
                    ? `PASS (${report.chainResult.entryCount} linked entries)`
                    : `FAIL${report.chainResult.brokenAtSeq !== null ? ` (broken at #${report.chainResult.brokenAtSeq})` : ''}`}
                </strong>
              </div>
              {report.chainResult.reason && (
                <p style={{ margin: '4px 0 0', fontSize: '11px', color: '#8b261d' }}>
                  {report.chainResult.reason}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
