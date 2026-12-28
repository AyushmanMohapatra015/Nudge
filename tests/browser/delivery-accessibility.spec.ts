import { test, expect } from '@playwright/test';
import { source } from 'axe-core';
import { deliveryStateFixture, baseTaskId, extraTaskId } from '../fixtures/delivery-state';

async function savedPlan(page: import('@playwright/test').Page) {
  const { workspace, plan } = deliveryStateFixture(); delete plan.preview;
  plan.current!.snapshot.tasks.push({ id: extraTaskId, label: 'Delivery checkpoint', kind: 'milestone', proposalId: null,
    references: [], duration: 0, startDate: '2026-10-21', endDateExclusive: '2026-10-21' });
  plan.current!.snapshot.dependencies.push({ predecessorId: baseTaskId, successorId: extraTaskId, type: 'finish-to-start' });
  plan.original!.snapshot = structuredClone(plan.current!.snapshot);
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/delivery-plan', route => route.fulfill({ json: {
    version: 10, mode: 'demo', asOf: '2026-10-16T00:00:00.000Z', stateSource: 'local-records', remoteCheckedAt: null,
    status: 'ready', plan, previewStale: false, extras: [], invoices: [],
    planning: { agreementAccepted: true, clauses: workspace.agreement.clauses, eligibleExtras: [] },
  } }));
  await page.goto('/delivery');
}

async function auditDelivery(page: import('@playwright/test').Page) {
  await page.addScriptTag({ content: source });
  return page.evaluate(async () => (await (window as unknown as { axe: typeof import('axe-core') }).axe.run(document, {
    runOnly: { type: 'rule', values: ['nested-interactive', 'button-name', 'label', 'color-contrast', 'aria-valid-attr-value', 'aria-required-children', 'aria-required-parent'] },
  })).violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, html: n.html, summary: n.failureSummary })) })));
}

test('native delivery table, dependency list, skip link and narrow reflow pass axe with zero violations', async ({ page }) => {
  const writes: string[] = []; page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
  await page.emulateMedia({ reducedMotion: 'reduce' }); await savedPlan(page);
  await page.keyboard.press('Tab'); await expect(page.getByRole('link', { name: 'Skip to delivery records' })).toBeFocused();
  await page.keyboard.press('Enter'); await expect(page.locator('#delivery-records')).toBeFocused();
  await expect(page.getByRole('table', { name: 'Current delivery dates' })).toContainText('2026-10-21');
  await expect(page.getByRole('list', { name: 'Finish-to-start dependencies' })).toContainText('Delivery checkpoint starts after Fictional website finishes.');
  expect(await auditDelivery(page)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.getByRole('region', { name: 'Delivery date table', exact: true }).focus(); await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.getByRole('region', { name: 'Delivery date table', exact: true }).evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await auditDelivery(page)).toEqual([]);
  expect(writes).toEqual([]);
});

test('keyboard editor entry and cancel restore meaningful focus while retaining the date table', async ({ page }) => {
  const writes: string[] = []; page.on('request', request => { if (request.method() !== 'GET') writes.push(request.url()); });
  await savedPlan(page);
  await page.getByRole('button', { name: 'Edit delivery preview' }).focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Owner-entered plan' })).toBeFocused();
  await page.keyboard.press('Tab'); await expect(page.getByLabel('Calendar timezone', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Cancel local edits' }).focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Local edits cancelled.' })).toBeFocused();
  await expect(page.getByRole('table', { name: 'Current delivery dates' })).toContainText('2026-10-21');
  expect(writes).toEqual([]);
});
