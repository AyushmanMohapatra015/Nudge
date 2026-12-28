import { test, expect, type Page } from '@playwright/test';
import { source } from 'axe-core';

async function audit(page: Page) {
  await page.addScriptTag({ content: source });
  return page.evaluate(async () => {
    const result = await (window as typeof window & { axe: typeof import('axe-core') }).axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
    return result.violations.map(violation => ({ id: violation.id, impact: violation.impact,
      nodes: violation.nodes.map(node => ({ target: node.target, html: node.html })) }));
  });
}

test('native analytics panels, snapshot tables, keyboard skip and narrow reflow pass axe with zero violations', async ({ page, request }) => {
  await request.post('/api/workspace', { data: { type: 'reset' } });
  await request.post('/api/workspace', { data: { type: 'seedOverdue' } });
  await page.goto('/analytics');
  await expect(page.getByRole('region', { name: 'Invoice checks', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Changes awaiting client acceptance', exact: true })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Invoice records · USD' })).toContainText('$800.00');
  await expect(page.getByRole('table', { name: 'Change quote records · USD' })).toContainText('No change records.');
  await page.getByRole('link', { name: 'Skip to reports' }).focus();
  await expect(page.getByRole('link', { name: 'Skip to reports' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Invoice and change reports' })).toBeFocused();
  expect(await audit(page)).toEqual([]);
  await page.setViewportSize({ width: 320, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const tableRegion = page.getByRole('region', { name: 'Invoice snapshot table', exact: true });
  await tableRegion.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => tableRegion.evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  expect(await audit(page)).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('mobile-analytics.png'), fullPage: true });
});

test('refresh announces success and error retry retains keyboard focus', async ({ page, request }) => {
  await request.post('/api/workspace', { data: { type: 'reset' } });
  await page.goto('/analytics');
  const announcement = page.locator('.analytics-announcement');
  await expect(announcement).toContainText('Local snapshot loaded. Version');
  await page.route('**/api/analytics', route => route.fulfill({ status: 503, body: '{}' }));
  await page.getByRole('button', { name: 'Refresh local snapshot' }).click();
  await expect(page.locator('.analytics-page').getByRole('alert')).toContainText('Unable to load analytics.');
  await page.unroute('**/api/analytics');
  await page.getByRole('button', { name: 'Try again', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(announcement).toContainText('Local snapshot loaded. Version');
  await expect(page.getByRole('button', { name: 'Refresh local snapshot' })).toBeFocused();
});
