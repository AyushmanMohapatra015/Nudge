import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Agreement } from '../lib/domain';
import { scanSowRedFlags } from '../lib/sow-red-flags';

function cleanAgreement(): Agreement {
  return {
    title: 'Fictional Marketing Site Redesign',
    clientName: 'Fictional Studio Co',
    clientEmail: 'owner@fictional-studio.example',
    amountCents: 350000,
    clauses: [
      { id: 'S1', text: 'Deliver 4 responsive marketing pages (Home, About, Services, Contact) within 15 business days.' },
      { id: 'S2', text: 'Includes up to 2 consolidated revision rounds with written client sign-off.' },
      { id: 'S3', text: 'Includes 14 business days of post-launch bug fixes; no ongoing maintenance is included.' },
      { id: 'S4', text: 'E-commerce checkout, booking calendars, and copywriting are excluded and billed separately.' },
    ],
  };
}

test('clean tightly-scoped SOW scores low with zero findings and all checks passed', () => {
  const agreement: Agreement = cleanAgreement();
  const report = scanSowRedFlags(agreement);

  assert.equal(report.advisoryOnly, true);
  assert.equal(report.riskLevel, 'low');
  assert.equal(report.score, 0);
  assert.deepEqual(report.findings, []);
  assert.equal(report.passedChecks.length, 6);
  assert.ok(report.disclaimer.length > 20);
});

test('vague SOW with unlimited revisions and etc. scores high with exact clauseId and matchedTerm', () => {
  const agreement: Agreement = {
    title: 'Fictional Vague Website',
    clientName: 'Fictional Client',
    clientEmail: 'client@fictional-client.example',
    amountCents: 150000,
    clauses: [
      { id: 'S1', text: 'Design website pages, polish layouts, tweaks, etc. as needed.' },
      { id: 'S2', text: 'Includes unlimited revisions and ongoing support for any bugs.' },
    ],
  };

  const report = scanSowRedFlags(agreement);
  assert.equal(report.advisoryOnly, true);
  assert.equal(report.riskLevel, 'high');
  assert.ok(report.score >= 50 && report.score <= 100);

  const unlimitedRev = report.findings.find(
    f => f.code === 'missing_revision_cap' && f.severity === 'critical',
  );
  assert.ok(unlimitedRev);
  assert.equal(unlimitedRev.clauseId, 'S2');
  assert.match(unlimitedRev.matchedTerm ?? '', /unlimited revisions/i);

  const etcFinding = report.findings.find(
    f => f.code === 'open_ended_language' && f.clauseId === 'S1' && /etc/i.test(f.matchedTerm ?? ''),
  );
  assert.ok(etcFinding);

  const asNeededFinding = report.findings.find(
    f => f.code === 'open_ended_language' && f.clauseId === 'S1' && /as needed/i.test(f.matchedTerm ?? ''),
  );
  assert.ok(asNeededFinding);

  const unboundedSupport = report.findings.find(
    f => f.code === 'unbounded_support' && f.clauseId === 'S2',
  );
  assert.ok(unboundedSupport);

  assert.ok(report.findings.some(f => f.code === 'missing_exclusions'));
  assert.ok(report.findings.some(f => f.code === 'missing_timeline_or_milestone'));
  assert.ok(report.findings.some(f => f.code === 'missing_acceptance_criteria' && f.clauseId === null));
});

test('flags ultra-short clauses (< 20 chars) with exact clauseId and unbounded maintenance', () => {
  const agreement: Agreement = {
    title: 'Fictional Short Clauses',
    clientName: 'Fictional Buyer',
    clientEmail: 'buyer@fictional-buyer.example',
    amountCents: 80000,
    clauses: [
      { id: 'S1', text: 'Build site.' },
      { id: 'S2', text: 'Includes up to 2 revision rounds delivered within 10 business days.' },
      { id: 'S3', text: 'Post-launch maintenance is included for the site.' },
      { id: 'S4', text: 'Custom backend integrations are excluded from this agreement.' },
    ],
  };

  const report = scanSowRedFlags(agreement);
  const shortClause = report.findings.find(
    f => f.code === 'missing_acceptance_criteria' && f.clauseId === 'S1',
  );
  assert.ok(shortClause);

  const supportFinding = report.findings.find(
    f => f.code === 'unbounded_support' && f.clauseId === 'S3',
  );
  assert.ok(supportFinding);
  assert.match(supportFinding.matchedTerm ?? '', /maintenance/i);
});

test('never mutates the supplied agreement or its clauses', () => {
  const agreement: Agreement = cleanAgreement();
  const snapshot: Agreement = structuredClone(agreement);
  for (const clause of agreement.clauses) {
    Object.freeze(clause);
  }
  Object.freeze(agreement.clauses);
  Object.freeze(agreement);

  const report = scanSowRedFlags(agreement);
  assert.equal(report.riskLevel, 'low');
  assert.deepEqual(agreement, snapshot);
});
