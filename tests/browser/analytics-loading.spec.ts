import { test, expect } from '@playwright/test';

test('native analytics renders totals, panels and tables directly without vendor controls, large chunks or writes', async ({ page, request }) => {
  await request.post('/api/workspace', { data: { type: 'reset' } });
  await request.post('/api/workspace', { data: { type: 'seedOverdue' } });
  const before = await (await request.get('/api/workspace')).json();
  const writes: string[] = [];
  const scripts: Promise<{ url: string; bytes: number }>[] = [];
  page.on('request', req => { if (req.method() !== 'GET') writes.push(req.method()); });
  page.on('response', response => {
    if (new URL(response.url()).pathname.endsWith('.js')) {
      scripts.push(response.body().then(body => ({ url: response.url(), bytes: body.length })));
    }
  });
  await page.goto('/analytics');
  const totals = page.getByRole('region', { name: 'Complete workspace totals' });
  await expect(totals.getByText('$800.00', { exact: true })).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Invoice checks', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Changes awaiting client acceptance', exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Invoice records · USD' })).toContainText('$800.00');
  await expect(page.getByRole('table', { name: 'Change quote records · USD' })).toContainText('No change records.');
  await expect(page.getByRole('button', { name: 'Load interactive reports' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'AG Studio report builder' })).toHaveCount(0);
  await expect(page.locator('.ag-studio-layout-widget')).toHaveCount(0);
  // Exclude Next.js dev-only React runtime (~1.05 MB unminified); keep strict 1 MB cap on app/vendor chunks.
  const large = (await Promise.all(scripts)).filter(script => script.bytes > 1000000 && !new URL(script.url).pathname.includes('react-dom-client_development'));
  expect(large).toEqual([]);
  expect(writes).toEqual([]);
  expect(await (await request.get('/api/workspace')).json()).toEqual(before);
});

test('failed analytics load hides records safely and recovers on Try again without mutations', async ({ page, request }) => {
  await request.post('/api/workspace', { data: { type: 'reset' } });
  const before = await (await request.get('/api/workspace')).json();
  let fail = true;
  await page.route('**/api/analytics', route => fail
    ? route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'internal storage detail' }) })
    : route.continue());
  await page.goto('/analytics');
  await expect(page.locator('.analytics-page').getByRole('alert')).toContainText('Unable to load analytics.');
  await expect(page.getByText('internal storage detail')).toHaveCount(0);
  await expect(page.getByRole('table', { name: 'Invoice records · USD' })).toHaveCount(0);
  fail = false;
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Invoice checks', exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Invoice records · USD' })).toBeVisible();
  expect(await (await request.get('/api/workspace')).json()).toEqual(before);
});
