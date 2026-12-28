import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { Download, FileCheck2, ShieldCheck } from 'lucide-react';
import { validSession } from '@/lib/auth';
import { mode } from '@/lib/store';

export const dynamic = 'force-dynamic';

export default async function Page() {
  if (mode() !== 'demo' && !validSession((await cookies()).get('nudge_session')?.value ?? '')) redirect('/');

  return (
    <section aria-labelledby="receipts-heading">
      <header className="studio-page-head">
        <div>
          <p className="eyebrow">ACCEPTANCE RECEIPTS & DOSSIERS</p>
          <h1 id="receipts-heading">Receipts & verification</h1>
          <p>
            Export canonical acceptance receipts and review SHA-256 content fingerprints for agreed scope
            terms and accepted change proposals.
          </p>
        </div>
        <Link href="/" className="btn">
          Back to overview
        </Link>
      </header>

      <div className="receipts-honest-notice" role="note">
        <strong>Content fingerprint notice:</strong> Bearer-link acceptance records the action of the person
        holding the private client link, not verified identity or a verified legal signature. SHA-256
        fingerprints compare canonical copies of accepted scope terms and accepted extras only and exclude
        mutable payment status or unaccepted drafts.
      </div>

      <div className="receipts-cards-grid">
        <article className="studio-panel">
          <h2>Acceptance receipt JSON</h2>
          <p className="studio-panel-lead">
            Download the canonical owner acceptance receipt containing accepted scope terms, accepted extras,
            totals in USD minor units, and the SHA-256 content fingerprint.
          </p>
          <a className="btn primary" href="/api/receipt/export" download>
            <Download size={14} aria-hidden="true" />
            Download receipt JSON
          </a>
        </article>

        <article className="studio-panel">
          <h2>Acceptance dossier</h2>
          <p className="studio-panel-lead">
            Open the structured acceptance dossier endpoint for archival inspection alongside your invoice
            records.
          </p>
          <a className="btn" href="/api/receipt/dossier">
            <FileCheck2 size={14} aria-hidden="true" />
            Open acceptance dossier
          </a>
        </article>
      </div>

      <section id="receipt-verifier-host" className="studio-panel" aria-labelledby="receipt-verifier-heading">
        <h2 id="receipt-verifier-heading">
          <ShieldCheck size={16} aria-hidden="true" /> Offline receipt verifier & dossier viewer
        </h2>
        <p className="studio-panel-lead">
          Ready for interactive receipt verification and printable dossier inspection. Use the export links
          above to download current canonical records in the meantime.
        </p>
      </section>
    </section>
  );
}
