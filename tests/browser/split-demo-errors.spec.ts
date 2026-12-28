import { test, expect } from '@playwright/test';

const demoWorkspace = (version = 4) => ({
  version,
  mode: 'demo' as const,
  clientToken: 'fictional-demo-token-001',
  agreement: {
    title: 'Studio Brand Refresh',
    clientName: 'Fictional Client Co.',
    clientEmail: 'billing@fictional-client.example',
    amountCents: 240000,
    clauses: [
      { id: 'S1', text: 'Brand identity system and five marketing pages.' },
      { id: 'S2', text: 'Two revision rounds included prior to final sign-off.' },
      { id: 'S3', text: 'Appointment booking systems are excluded from the base price.' },
    ],
  },
  agreementStatus: 'approved' as const,
  proposals: [],
  invoices: [],
  audit: [],
  policies: { protectedClient: false, reminderLimit: 3, cooldownDays: 7 },
  aiEnabled: false,
});

const demoClient = (agreementStatus: 'approved' | 'accepted' = 'approved') => ({
  mode: 'demo' as const,
  agreement: demoWorkspace().agreement,
  agreementStatus,
  ...(agreementStatus === 'accepted' ? { agreementAcceptedAt: '2026-12-28T10:00:00.000Z' } : {}),
  proposals: [],
  invoices: [],
  acceptanceReceipt: {
    acceptanceNotice:
      'Bearer-link acceptance records the action of the person holding the private link, not verified identity or a verified legal signature.',
    fingerprint: {
      algorithm: 'sha256',
      scope: 'accepted-terms-and-extras-only',
      value: 'fictionalsha256fingerprint0123456789abcdef0123456789abcdef012345',
      excludedFromFingerprint: ['paymentStatus', 'invoices', 'unacceptedChanges', 'readTimestamps', 'ownerPrivateFields'],
      disclaimer:
        'Compares canonical copies of accepted scope terms and accepted extras only. Derived from current stored records; does not authenticate historical state on its own or constitute a verified legal signature.',
    },
  },
});

test('split demo surfaces 409 VERSION_CONFLICT with Refresh now recovery', async ({ page }) => {
  let workspaceGets: number = 0;
  await page.route('**/api/events', route => route.abort('failed'));
  await page.route('**/api/workspace', async route => {
    if (route.request().method() === 'GET') {
      workspaceGets++;
      const version: number = workspaceGets === 1 ? 4 : 5;
      await route.fulfill({ json: demoWorkspace(version) });
      return;
    }
    await route.fulfill({
      status: 409,
      json: {
        error: 'Workspace version conflict.',
        errorCode: 'VERSION_CONFLICT',
        currentVersion: 5,
      },
    });
  });
  await page.route('**/api/client/*', route => route.fulfill({ json: demoClient('approved') }));

  await page.goto('/demo');
  await expect(page.getByRole('heading', { name: 'Live Owner ↔ Client Demo' })).toBeVisible();
  await expect(page.getByText('Version 4')).toBeVisible();

  await page.getByRole('button', { name: 'Reset demo' }).click();
  const alert = page.locator('[data-error-code="VERSION_CONFLICT"]');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Updated in another tab or request (latest version 5). Refresh to keep both changes safe.');

  const refreshBtn = alert.getByRole('button', { name: 'Refresh now' });
  await expect(refreshBtn).toBeVisible();
  await refreshBtn.click();
  await expect(page.getByText('Version 5')).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test('delivery page displays 429 RATE_LIMITED with Retry-After wait seconds', async ({ page }) => {
  await page.route('**/api/delivery-plan', route =>
    route.fulfill({
      status: 429,
      headers: { 'Retry-After': '17' },
      json: {
        error: 'Too many requests.',
        errorCode: 'RATE_LIMITED',
        retryAfter: 17,
      },
    }),
  );

  await page.goto('/delivery');
  const alert = page.locator('[data-error-code="RATE_LIMITED"]');
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('Wait 17 seconds before trying again.');
});

test('split demo mobile switcher toggles Owner View and Client View cleanly below 900px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.route('**/api/events', route => route.abort('failed'));
  await page.route('**/api/workspace', route => route.fulfill({ json: demoWorkspace(4) }));
  await page.route('**/api/client/*', route => route.fulfill({ json: demoClient('approved') }));

  await page.goto('/demo');
  const ownerTab = page.getByRole('tab', { name: 'Owner View' });
  const clientTab = page.getByRole('tab', { name: 'Client View' });
  await expect(ownerTab).toBeVisible();
  await expect(ownerTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#demo-owner-pane')).toBeVisible();
  await expect(page.locator('#demo-client-pane')).toBeHidden();

  await clientTab.click();
  await expect(clientTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#demo-client-pane')).toBeVisible();
  await expect(page.locator('#demo-owner-pane')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Accept project scope' })).toBeVisible();

  const noOverflow: boolean = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1,
  );
  expect(noOverflow).toBe(true);
});

test('split demo falls back to 5s polling when SSE is unavailable without stealing focus', async ({ page }) => {
  let workspaceReads: number = 0;
  let clientReads: number = 0;
  const eventUrls: string[] = [];

  await page.route('**/api/events', route => {
    eventUrls.push(route.request().url());
    return route.fulfill({ status: 503, body: 'unavailable' });
  });
  await page.route('**/api/workspace', route => {
    workspaceReads++;
    return route.fulfill({ json: demoWorkspace(workspaceReads > 1 ? 6 : 4) });
  });
  await page.route('**/api/client/*', route => {
    clientReads++;
    return route.fulfill({ json: demoClient(clientReads > 1 ? 'accepted' : 'approved') });
  });

  await page.goto('/demo');
  await expect(page.locator('[data-sync-mode="polling"]')).toContainText('5s polling fallback');
  expect(eventUrls.length).toBeGreaterThan(0);

  const refreshBoth = page.getByRole('button', { name: 'Refresh both' });
  await refreshBoth.focus();
  await expect(refreshBoth).toBeFocused();

  const initialReads: number = workspaceReads;
  await expect.poll(() => workspaceReads, { timeout: 12000 }).toBeGreaterThan(initialReads);
  await expect(page.getByText('Version 6')).toBeVisible();
  await expect(refreshBoth).toBeFocused();
});
