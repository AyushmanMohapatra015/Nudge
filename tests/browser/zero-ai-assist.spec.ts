import { expect, test } from '@playwright/test';

const MOCK_WORKSPACE = {
  version: 5,
  mode: 'demo' as const,
  clientToken: 'fictional-token-06',
  agreement: {
    title: 'Fictional Studio Refresh',
    clientName: 'Fictional Client Co.',
    clientEmail: 'billing@fictional.example',
    amountCents: 180000,
    clauses: [
      { id: 'S1', text: 'Brand identity system and unlimited revisions as needed.' },
      { id: 'S2', text: 'Appointment booking systems are excluded from the base price.' },
    ],
  },
  agreementStatus: 'draft' as const,
  proposals: [
    {
      id: 'prop-fictional-06',
      origin: 'ai' as const,
      request: 'Please add a booking calendar with staff availability.',
      amountCents: 45000,
      deliverables: ['Interactive booking calendar page'],
      status: 'approved' as const,
      approvedAt: '2026-12-22T12:00:00.000Z',
      analysis: {
        classification: 'additional' as const,
        summary: 'Excluded by clause S2.',
        references: ['S2'],
        questions: ['Confirm slot duration?'],
        deliverables: ['Interactive booking calendar page'],
        source: 'simulation' as const,
      },
      scopeReview: {
        id: 'rev-fictional-06',
        classification: 'additional' as const,
        rationale: 'Explicitly excluded in clause S2.',
        references: ['S2'],
        clarification: '',
        deliverables: ['Interactive booking calendar page'],
        reviewedAt: '2026-12-22T11:30:00.000Z',
        actor: 'You' as const,
      },
      clientExplanation: {
        message: 'Appointment booking is outside the base scope and quoted separately.',
        references: [{ id: 'S2', text: 'Appointment booking systems are excluded from the base price.' }],
      },
    },
  ],
  invoices: [],
  audit: [],
  policies: { protectedClient: false, reminderLimit: 3, cooldownDays: 7 },
  aiEnabled: false,
  connections: { paypal: false, ai: false, webhook: false },
};

test('zero-AI assist panels: SOW red-flag scan, heuristic brief extractor, and polite pushback composer work offline', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => pageErrors.push(String(err)));

  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/workspace', route => route.fulfill({ status: 200, json: MOCK_WORKSPACE }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  // 1. Polite pushback composer inside ProposalCard (no AI, zero auto-send).
  const pushback = page.getByTestId('polite-pushback-panel');
  await expect(pushback).toBeVisible();
  await pushback.locator('summary').click();
  await expect(pushback.getByTestId('pushback-draft-output')).toContainText('$450.00');
  await expect(pushback.getByTestId('pushback-draft-output')).toContainText('/client/fictional-token-06');
  await pushback.getByTestId('pushback-tone-firm').click();
  await expect(pushback.getByTestId('pushback-draft-output')).toContainText('Out-of-scope change notice');
  await expect(pushback).toContainText('Nudge never sends client messages automatically');

  // 2. Open AgreementEditor on My project -> SOW risk scan + Brief heuristic extractor.
  await page.getByRole('button', { name: 'My project', exact: true }).click();
  await page.getByRole('button', { name: 'Edit agreement' }).click();

  const redFlags = page.getByTestId('sow-red-flag-panel');
  await expect(redFlags).toBeVisible();
  await redFlags.locator('summary').click();
  await expect(redFlags).toContainText('unlimited');
  await expect(redFlags).toContainText('Not legal advice');

  const heuristic = page.getByTestId('brief-heuristic-panel');
  await expect(heuristic).toBeVisible();
  await heuristic.locator('summary').click();
  await heuristic.getByTestId('brief-heuristic-input').fill([
    'Project Title: Fictional Launch Site',
    'Client: Fictional Buyer Co',
    'Email: buyer@fictional.example',
    'Total: USD 2,400',
    '- Four responsive landing pages',
    '- Two minor revision rounds; booking excluded',
  ].join('\n'));
  await heuristic.getByTestId('brief-heuristic-extract-btn').click();
  await expect(heuristic.getByTestId('brief-heuristic-result')).toContainText('Fictional Launch Site');
  await expect(heuristic.getByTestId('brief-heuristic-result')).toContainText('2400.00');
  await heuristic.getByTestId('brief-heuristic-apply-btn').click();
  await expect(page.getByLabel('Project name')).toHaveValue('Fictional Launch Site');
  await expect(page.getByLabel('Project price (USD)')).toHaveValue('2400.00');

  // 3. Mobile 320px overflow check.
  await page.setViewportSize({ width: 320, height: 800 });
  const noOverflow: boolean = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
  expect(noOverflow).toBe(true);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
