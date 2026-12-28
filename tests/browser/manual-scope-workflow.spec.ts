import { test, expect } from '@playwright/test';

test('manual submission survives a lost response without duplicate drafts or inherited quote edits', async ({ page, request }) => {
  expect((await request.post('/api/workspace', { data: { type: 'reset' } })).status()).toBe(200);
  expect((await request.post('/api/workspace', { data: { type: 'approveAgreement' } })).status()).toBe(200);
  const initial = await (await request.get('/api/workspace')).json();
  expect((await request.post(`/api/client/${initial.clientToken}`, { data: { type: 'acceptAgreement', confirmed: true } })).status()).toBe(200);
  let creates = 0;
  const keys: string[] = [];
  await page.route('**/api/workspace', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    const body = route.request().postDataJSON();
    expect(body.type).toBe('createManualProposal');
    keys.push(body.submissionKey);
    creates++;
    if (creates === 1) {
      expect((await route.fetch()).status()).toBe(200);
      return route.abort('connectionreset');
    }
    return route.continue();
  });
  await page.goto('/');
  const deliverables = page.getByLabel('PROPOSED DELIVERABLES FOR MANUAL DRAFT (ONE PER LINE)', { exact: true });
  const create = page.getByRole('button', { name: 'Create manual draft (no AI)' });
  await deliverables.fill('Appointment booking calendar');
  await create.click();
  await expect(page.locator('.app-shell').getByRole('alert')).toContainText('Unable to confirm');
  await expect(page.getByText('Pending manual review', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(deliverables).toHaveValue('Appointment booking calendar');
  await create.click();
  await expect(page.locator('.app-shell').getByRole('alert')).toContainText('already recorded');
  expect(keys[1]).toBe(keys[0]);
  const afterRetry = await (await request.get('/api/workspace')).json();
  expect(afterRetry.proposals).toHaveLength(1);
  expect(afterRetry.invoices).toHaveLength(0);
  expect(afterRetry.proposals[0].origin).toBe('manual');
  expect(afterRetry.proposals[0].analysis).toBeUndefined();
  // A different latest proposal must receive its own form state.
  await page.getByRole('textbox', { name: 'Deliverables to propose', exact: true }).fill('Unsaved edit belonging to the first draft');
  await page.getByLabel('CLIENT REQUEST', { exact: true }).fill('Please add an online shop checkout.');
  await deliverables.fill('Online shop checkout');
  await create.click();
  await expect(deliverables).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'Deliverables to propose', exact: true })).toHaveValue('Online shop checkout');
  await expect(page.getByRole('combobox', { name: 'Reviewed classification', exact: true })).toHaveValue('');
  await expect(page.getByPlaceholder('e.g. 300.00')).toHaveValue('');
  const afterNewDraft = await (await request.get('/api/workspace')).json();
  expect(afterNewDraft.proposals).toHaveLength(2);
  expect(afterNewDraft.invoices).toHaveLength(0);
  expect(keys[2]).not.toBe(keys[0]);
  expect(afterNewDraft.proposals.every((p: { origin: string; amountCents: number }) => p.origin === 'manual' && p.amountCents === 0)).toBe(true);
});
