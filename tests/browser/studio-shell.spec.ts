import { test, expect, type Page } from '@playwright/test';
import { source } from 'axe-core';

const MOCK_COLLECTIONS_SNAPSHOT = {
  version: 4,
  mode: 'demo',
  asOf: '2026-12-28T12:00:00.000Z',
  currency: 'USD',
  stateSource: 'local-records',
  funnel: {
    acceptedAgreementCents: 120000,
    acceptedExtrasCents: 0,
    approvedAwaitingAcceptanceCents: 25000,
    totalCommittedScopeCents: 120000,
    invoicedNonCancelledCents: 120000,
    collectedCents: 40000,
    receivableCents: 80000,
    overdueCents: 80000,
    uninvoicedCommittedCents: 0,
  },
  invoices: [
    {
      invoiceId: 'INV2-FICTIONAL-1001',
      status: 'UNPAID',
      amountCents: 80000,
      outstandingCents: 80000,
      dueDate: '2026-12-10',
      scopeTarget: 'base',
      proposalId: 'base',
      overdueDays: 18,
      remindersSent: 1,
      reminderLimit: 3,
      remainingReminders: 2,
      eligibleToSendNow: true,
      blockerCodes: [],
      gateReasons: [],
      cooldownEndsAt: null,
      promisePausedUntil: null,
      nextEligibleDate: null,
    },
  ],
  uninvoicedAcceptedAgreementCents: 0,
  uninvoicedAcceptedExtras: [],
  nextActions: [],
  summary: {
    totalInvoices: 1,
    receivableInvoiceCount: 1,
    overdueInvoiceCount: 1,
    eligibleReminderCount: 1,
    pendingReminderCount: 0,
    draftInvoiceCount: 0,
    uninvoicedAcceptedExtraCount: 0,
    nextActionCount: 0,
  },
};

const MOCK_PREVIEW = {
  version: 4,
  mode: 'demo',
  stateSource: 'local-records',
  advisoryOnly: true,
  previewOnly: true,
  invoiceId: 'INV2-FICTIONAL-1001',
  tone: 'firm',
  eligibleToSendNow: true,
  blockerCodes: [],
  gateReasons: [],
  nextEligibleDate: null,
  recipientEmail: 'buyer@fictional.example',
  subject: 'Follow-up on invoice INV2-FICTIONAL-1001 ($800.00)',
  body: 'Hi Fictional Client, following up on invoice INV2-FICTIONAL-1001 for $800.00 due 2026-12-10.',
  notice: 'Advisory preview only. No message was sent.',
};

async function runAxeAudit(page: Page) {
  await page.addScriptTag({ content: source });
  return page.evaluate(async () => {
    const result = await (window as typeof window & { axe: typeof import('axe-core') }).axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    return result.violations.map(violation => ({
      id: violation.id,
      impact: violation.impact,
      nodes: violation.nodes.map(node => ({ target: node.target, html: node.html })),
    }));
  });
}

async function setupMockRoutes(page: Page, options?: { search404?: boolean; projects404?: boolean }) {
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/projects', route => {
    if (options?.projects404) return route.fulfill({ status: 404, json: { error: 'Not found' } });
    return route.fulfill({
      status: 200,
      json: {
        projects: [{ id: 'fictional-proj-1', title: 'Fictional Studio Refresh', clientName: 'Fictional Client' }],
      },
    });
  });
  await page.route('**/api/search*', route => {
    if (options?.search404) return route.fulfill({ status: 404, json: { error: 'Search unavailable' } });
    return route.fulfill({
      status: 200,
      json: {
        results: [
          {
            id: 'fictional-hit-1',
            title: 'Booking scope change',
            snippet: 'Approved extra deliverable for fictional booking calendar.',
            href: '/',
            kind: 'Proposal',
          },
        ],
      },
    });
  });
  await page.route('**/api/collections', route => {
    if (route.request().method() === 'POST') {
      return route.fulfill({ status: 200, json: MOCK_PREVIEW });
    }
    return route.fulfill({ status: 200, json: MOCK_COLLECTIONS_SNAPSHOT });
  });
}

test('desktop studio shell, collections preview, and Cmd+K palette pass keyboard and axe checks', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => pageErrors.push(String(err)));

  await page.setViewportSize({ width: 1280, height: 800 });
  await setupMockRoutes(page);
  await page.goto('/collections');

  await expect(page.getByRole('heading', { name: 'Receivables & follow-up' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Collections' }).first()).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('$1,200.00', { exact: true })).toBeVisible();
  await expect(page.getByText('$800.00').first()).toBeVisible();
  await expect(page.getByText('Eligible to remind now', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Firm', exact: true }).click();
  await expect(page.getByText('Preview only — zero outbound sends')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy preview note' })).toBeVisible();

  const trigger = page.getByRole('button', { name: 'Open command and search palette' });
  await trigger.focus();
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Command and search palette' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('option', { name: /Overview/ })).toBeVisible();

  const searchInput = dialog.getByRole('combobox', { name: 'Search workspace or commands' });
  await searchInput.fill('booking');
  await expect(dialog.getByRole('option', { name: /Booking scope change/ })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();

  expect(await runAxeAudit(page)).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('mobile 320px reflow, receipts links, and 404 search fallback pass axe with zero console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const url = msg.location().url || '';
    const expectedMock404 =
      text.includes('status of 404 (Not Found)') &&
      (url.includes('/api/search') || url.includes('/api/projects'));
    if (!expectedMock404) consoleErrors.push(text);
  });
  page.on('pageerror', err => pageErrors.push(String(err)));

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 320, height: 900 });
  await setupMockRoutes(page, { search404: true, projects404: true });
  await page.goto('/receipts');

  await expect(page.getByRole('heading', { name: 'Receipts & verification' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download receipt JSON' })).toHaveAttribute('href', '/api/receipt/export');
  await expect(page.getByRole('link', { name: 'Open acceptance dossier' })).toHaveAttribute('href', '/api/receipt/dossier');
  await expect(page.getByRole('navigation', { name: 'Mobile studio navigation' })).toBeVisible();

  const noOverflow: boolean = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(noOverflow).toBe(true);

  await page.getByRole('button', { name: 'Open command and search palette' }).click();
  const dialog = page.getByRole('dialog', { name: 'Command and search palette' });
  await dialog.getByRole('combobox', { name: 'Search workspace or commands' }).fill('invoice');
  await expect(dialog.getByText(/Quick navigation remains ready offline/i)).toBeVisible();
  await page.keyboard.press('Escape');

  expect(await runAxeAudit(page)).toEqual([]);
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
