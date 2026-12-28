import { test, expect } from '@playwright/test';

test('pending changes panel counts approved quotes and removes them after client acceptance on refresh', async ({ page, request }) => {
  const ownerAction = async (data: Record<string, unknown>) => {
    const response = await request.post('/api/workspace', { data });
    expect(response.status()).toBe(200);
    return response.json();
  };
  await ownerAction({ type: 'reset' });
  await ownerAction({ type: 'approveAgreement' });
  let workspace = await (await request.get('/api/workspace')).json();
  expect((await request.post(`/api/client/${workspace.clientToken}`, { data: { type: 'acceptAgreement' } })).status()).toBe(200);
  await ownerAction({ type: 'analyze', request: 'Please add an appointment booking system to the website.' });
  workspace = await (await request.get('/api/workspace')).json();
  const id = workspace.proposals[0].id;
  const deliverables = ['Appointment booking system'];
  await ownerAction({ type: 'reviewScope', id, expectedReviewId: '', classification: 'additional',
    rationale: 'Booking functionality is excluded by the agreed scope in clause S3.', references: ['S3'], clarification: '', deliverables });
  workspace = await (await request.get('/api/workspace')).json();
  await ownerAction({ type: 'approveProposal', id, reviewId: workspace.proposals[0].scopeReview.id,
    extrasConfirmed: true, amountCents: 30001, deliverables });
  const writes: string[] = []; const errors: string[] = [];
  page.on('request', req => { if (req.method() === 'POST' && new URL(req.url()).pathname.startsWith('/api/')) writes.push(req.url()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/analytics');
  const widget = page.getByRole('region', { name: 'Changes awaiting client acceptance', exact: true });
  await expect(widget).toBeVisible();
  await expect(widget).toContainText('$300.01');
  await expect(widget).toContainText('1 approved change is waiting');
  await expect(widget.getByRole('link')).toHaveAttribute('href', '/');
  expect((await request.post(`/api/client/${workspace.clientToken}`, { data: { type: 'acceptProposal', id } })).status()).toBe(200);
  await page.getByRole('button', { name: 'Refresh local snapshot' }).click();
  await expect(widget).toContainText('No approved changes are awaiting');
  await expect(widget).toContainText('$0.00');
  await page.screenshot({ path: test.info().outputPath('pending-changes-panel.png'), fullPage: true });
  expect(writes).toEqual([]); expect(errors).toEqual([]);
});

test('analytics renders local records, exact USD display, native panels and tables without mutations', async ({ page, request }) => {
  expect((await request.post('/api/workspace', { data: { type: 'reset' } })).status()).toBe(200);
  expect((await request.post('/api/workspace', { data: { type: 'seedOverdue' } })).status()).toBe(200);
  const before = await (await request.get('/api/workspace')).json();
  const pageErrors: string[] = []; page.on('pageerror', error => pageErrors.push(error.message));
  const writes: string[] = []; page.on('request', req => { if (req.method() === 'POST' && new URL(req.url()).pathname.startsWith('/api/')) writes.push(req.method()); });
  await page.goto('/analytics');
  await expect(page.getByRole('heading', { name: 'Financial reports' })).toBeVisible();
  const totals = page.getByRole('region', { name: 'Complete workspace totals' });
  await expect(totals.getByText('$800.00', { exact: true })).toHaveCount(2);
  await expect(page.getByText(/Illustrative simulation data/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'Invoice checks', exact: true })).toBeVisible();
  const invoiceTable = page.getByRole('table', { name: 'Invoice records · USD' });
  await expect(invoiceTable).toBeVisible();
  await expect(invoiceTable).toContainText('Invoice 1');
  await expect(invoiceTable).toContainText('$800.00');
  await page.getByRole('button', { name: 'Refresh local snapshot' }).click();
  await expect(invoiceTable).toContainText('Invoice 1');
  await page.screenshot({ path: test.info().outputPath('analytics-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('analytics-320.png'), fullPage: true });
  const after = await (await request.get('/api/workspace')).json();
  expect(after.version).toBe(before.version); expect(after.invoices).toEqual(before.invoices); expect(after.audit).toEqual(before.audit);
  expect(writes).toEqual([]); expect(pageErrors).toEqual([]);
});

test('analytics hides records after a failed refresh and offers safe recovery without displaying server errors', async ({ page, request }) => {
  await request.post('/api/workspace', { data: { type: 'reset' } });
  await page.goto('/analytics');
  await expect(page.getByText(/No invoice or change records yet/)).toBeVisible();
  await page.route('**/api/analytics', route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'private server credential' }) }));
  await page.getByRole('button', { name: 'Refresh local snapshot' }).click();
  await expect(page.locator('.analytics-page').getByRole('alert')).toContainText('Unable to load analytics.');
  await expect(page.getByRole('region', { name: 'Invoice checks', exact: true })).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Invoice records · USD' })).toHaveCount(0);
  await expect(page.getByText('private server credential')).toHaveCount(0);
  await page.unroute('**/api/analytics');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByText(/No invoice or change records yet/)).toBeVisible();
});
