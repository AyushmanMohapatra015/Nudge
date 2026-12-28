import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateBriefCandidate } from '../lib/brief';
import {
  BRIEF_HEURISTIC_MAX_CHARS,
  BRIEF_HEURISTIC_MAX_CLAUSES,
  extractBriefHeuristic,
} from '../lib/brief-heuristics';

test('extracts a rich structured brief with exact UTF-16 evidence spans and validates cleanly', () => {
  const notes: string = [
    'Project: Fictional Brand Refresh',
    'Client: Fictional Studio North',
    'Contact: buyer@fictional-studio.example',
    'Agreed fee: USD 2,450.50',
    '- Deliver responsive homepage and contact page within 10 business days.',
    '2. Include up to 2 consolidated revision rounds.',
    '* Online booking and custom CRM integration are excluded.',
  ].join('\n');

  const result = extractBriefHeuristic(notes);
  assert.equal(result.source, 'heuristic');
  assert.equal(result.advisoryOnly, true);
  assert.ok(result.disclaimer.length > 20);

  const verified = validateBriefCandidate(result.candidate, notes);
  assert.equal(verified.title, 'Fictional Brand Refresh');
  assert.equal(verified.suggestedTitle, false);
  assert.equal(verified.clientName, 'Fictional Studio North');
  assert.equal(verified.clientEmail, 'buyer@fictional-studio.example');
  assert.equal(verified.currency, 'USD');
  assert.equal(verified.amountCents, 245050);
  assert.equal(verified.clauses.length, 3);
  assert.equal(verified.clauses[2], 'Online booking and custom CRM integration are excluded.');
  assert.deepEqual(verified.unresolved, []);

  for (const ev of verified.evidence) {
    assert.equal(notes.slice(ev.start, ev.end), ev.excerpt);
  }
});

test('supports amount-first ISO format (1200.00 USD) and CRLF line endings with exact UTF-16 spans', () => {
  const notes: string = [
    'Title: Fictional Portal Copy 🚀',
    'Client: Fictional Client Co',
    'Email: ops@fictional-client.example',
    'Total fee: 1200.00 USD',
    '1) Write landing page copy with acceptance sign-off.',
    '• Ongoing SEO maintenance is not included.',
  ].join('\r\n');

  const result = extractBriefHeuristic(notes);
  const verified = validateBriefCandidate(result.candidate, notes);
  assert.equal(verified.currency, 'USD');
  assert.equal(verified.amountCents, 120000);
  assert.equal(verified.clauses.length, 2);
  for (const ev of verified.evidence) {
    assert.equal(notes.slice(ev.start, ev.end), ev.excerpt);
  }
});

test('treats bare $ without explicit USD as ambiguous and never assumes USD', () => {
  const notes: string = [
    'Project: Fictional Microsite',
    'Client: Fictional Buyer',
    'Email: buyer@fictional-buyer.example',
    'Price: $1,500',
    '- Build three static marketing pages.',
    '- Hosting setup is excluded.',
  ].join('\n');

  const result = extractBriefHeuristic(notes);
  const verified = validateBriefCandidate(result.candidate, notes);
  assert.equal(verified.currency, null);
  assert.equal(verified.amountCents, null);
  assert.ok(verified.unresolved.some(item => item.field === 'currency' && item.kind === 'missing'));
  assert.ok(verified.unresolved.some(item => item.field === 'amountCents' && item.kind === 'missing'));
});

test('flags conflicting prices and budget/estimate/ceiling qualifiers instead of treating them as agreed', () => {
  const conflictingNotes: string = [
    'Project: Fictional Redesign',
    'Client: Fictional Agency',
    'Email: team@fictional-agency.example',
    'Initial quote USD 1,200; revised option USD 1,800.',
    '- Design five responsive templates.',
    '- Copywriting is excluded.',
  ].join('\n');

  const conflictRes = extractBriefHeuristic(conflictingNotes);
  const verifiedConflict = validateBriefCandidate(conflictRes.candidate, conflictingNotes);
  assert.equal(verifiedConflict.amountCents, null);
  assert.ok(verifiedConflict.unresolved.some(item => item.field === 'amountCents' && item.kind === 'conflict'));

  for (const phrase of ['budget of USD 1,200', 'estimate around USD 1,200', 'ceiling up to USD 1,200']) {
    const tentativeNotes: string = [
      'Project: Fictional App Audit',
      'Client: Fictional Labs',
      'Email: audit@fictional-labs.example',
      `Target ${phrase}.`,
      '- Deliver written audit report within 5 business days.',
      '- Implementation fixes are excluded.',
    ].join('\n');

    const tentativeRes = extractBriefHeuristic(tentativeNotes);
    const verifiedTentative = validateBriefCandidate(tentativeRes.candidate, tentativeNotes);
    assert.equal(verifiedTentative.currency, 'USD');
    assert.equal(verifiedTentative.amountCents, null);
    assert.ok(verifiedTentative.unresolved.some(item => item.field === 'amountCents' && item.kind === 'missing'));
  }
});

test('flags multiple distinct emails as conflict and leaves clientEmail null', () => {
  const notes: string = [
    'Project: Fictional Site Build',
    'Client: Fictional Partners',
    'Primary: alice@fictional-partners.example',
    'Billing: billing@fictional-partners.example',
    'Fee: USD 900',
    '- Build two landing pages.',
    '- Photography is excluded.',
  ].join('\n');

  const result = extractBriefHeuristic(notes);
  const verified = validateBriefCandidate(result.candidate, notes);
  assert.equal(verified.clientEmail, null);
  assert.ok(verified.unresolved.some(item => item.field === 'clientEmail' && item.kind === 'conflict'));
});

test('flags non-USD currencies as unsupported without converting amountCents', () => {
  const notes: string = [
    'Project: Fictional EU Launch',
    'Client: Fictional Europa GmbH',
    'Email: hello@fictional-europa.example',
    'Agreed fee: EUR 2,500',
    '- Build localized marketing pages.',
    '- Payment gateway setup is excluded.',
  ].join('\n');

  const result = extractBriefHeuristic(notes);
  const verified = validateBriefCandidate(result.candidate, notes);
  assert.equal(verified.currency, 'EUR');
  assert.equal(verified.amountCents, null);
  assert.ok(verified.unresolved.some(item => item.field === 'currency' && item.kind === 'unsupported'));
  assert.ok(verified.unresolved.some(item => item.field === 'amountCents' && item.kind === 'missing'));
});

test('flags deposits, milestones, percentages, retainers, taxes, discounts, and net terms in paymentTerms', () => {
  const notes: string = [
    'Project: Fictional Retainer Portal',
    'Client: Fictional Corp',
    'Email: finance@fictional-corp.example',
    'Fee: USD 3,000 with 50% deposit upfront, milestone billing, 10% discount, plus VAT, Net 30.',
    '- Build customer onboarding portal.',
    '- Third-party ERP integration is excluded.',
  ].join('\n');

  const result = extractBriefHeuristic(notes);
  const verified = validateBriefCandidate(result.candidate, notes);
  const paymentIssue = verified.unresolved.find(
    item => item.field === 'paymentTerms' && item.kind === 'unsupported',
  );
  assert.ok(paymentIssue);
  assert.match(paymentIssue.question, /deposit/i);
});

test('caps extracted clauses at 12 and handles unstructured notes without guessing title or clientName', () => {
  const manyBullets: string[] = [];
  for (let i: number = 1; i <= 15; i++) {
    manyBullets.push(`${i}. Deliverable clause number ${i} with concrete scope details.`);
  }
  const cappedNotes: string = manyBullets.join('\n');
  const cappedRes = extractBriefHeuristic(cappedNotes);
  const verifiedCapped = validateBriefCandidate(cappedRes.candidate, cappedNotes);
  assert.equal(verifiedCapped.clauses.length, BRIEF_HEURISTIC_MAX_CLAUSES);
  assert.equal(verifiedCapped.title, null);
  assert.equal(verifiedCapped.clientName, null);
  assert.ok(verifiedCapped.unresolved.some(item => item.field === 'title' && item.kind === 'missing'));
  assert.ok(verifiedCapped.unresolved.some(item => item.field === 'clientName' && item.kind === 'missing'));

  const unstructured: string = 'Just chatting about maybe refreshing a site sometime next quarter.';
  const unstructuredRes = extractBriefHeuristic(unstructured);
  const verifiedUnstructured = validateBriefCandidate(unstructuredRes.candidate, unstructured);
  assert.equal(verifiedUnstructured.title, null);
  assert.equal(verifiedUnstructured.clientName, null);
  assert.equal(verifiedUnstructured.clientEmail, null);
  assert.equal(verifiedUnstructured.amountCents, null);
  assert.equal(verifiedUnstructured.currency, null);
  assert.equal(verifiedUnstructured.clauses.length, 0);
  assert.ok(verifiedUnstructured.unresolved.some(item => item.field === 'scope' && item.kind === 'missing'));
});

test('rejects empty, whitespace-only, and oversized (>10,000 char) inputs', () => {
  assert.throws(() => extractBriefHeuristic(''), /1–10,000/);
  assert.throws(() => extractBriefHeuristic('   \n\t  '), /1–10,000/);
  assert.throws(() => extractBriefHeuristic('a'.repeat(BRIEF_HEURISTIC_MAX_CHARS + 1)), /1–10,000/);
});
