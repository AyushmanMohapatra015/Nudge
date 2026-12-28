import { expect, test, type Page } from '@playwright/test';

const FICTIONAL_FINGERPRINT: string = 'a'.repeat(64);

const MOCK_WORKSPACE = {
  version: 5,
  mode: 'demo' as const,
  clientToken: 'fictional-token-05d',
  agreement: {
    title: 'Fictional Studio Refresh',
    clientName: 'Fictional Client Co.',
    clientEmail: 'billing@fictional.example',
    amountCents: 180000,
    clauses: [
      { id: 'S1', text: 'Brand identity system and five marketing pages.' },
      { id: 'S2', text: 'Appointment booking systems are excluded from the base price.' },
    ],
  },
  agreementStatus: 'accepted' as const,
  agreementAcceptedAt: '2026-12-20T10:00:00.000Z',
  proposals: [
    {
      id: 'prop-fictional-1',
      origin: 'ai' as const,
      request: 'OWNER_PRIVATE_REQUEST_TEXT: Please add a booking calendar with staff availability.',
      amountCents: 45000,
      deliverables: ['Interactive booking calendar page'],
      status: 'approved' as const,
      approvedAt: '2026-12-22T12:00:00.000Z',
      analysis: {
        classification: 'additional' as const,
        summary: 'OWNER_PRIVATE_ANALYSIS_SUMMARY: Excluded by clause S2.',
        references: ['S2'],
        questions: ['Confirm slot duration?'],
        deliverables: ['Interactive booking calendar page'],
        source: 'simulation' as const,
      },
      scopeReview: {
        id: 'rev-fictional-1',
        classification: 'additional' as const,
        rationale: 'OWNER_PRIVATE_RATIONALE: Explicitly excluded in S2.',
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
  invoices: [
    {
      id: 'INV2-FICTIONAL-05D',
      proposalId: 'prop-fictional-1',
      status: 'UNPAID' as const,
      amountCents: 45000,
      outstandingCents: 45000,
      createdAt: '2026-12-22T12:05:00.000Z',
      dueDate: '2026-12-30',
      reminders: 0,
    },
  ],
  audit: [],
  policies: { protectedClient: false, reminderLimit: 3, cooldownDays: 7 },
  aiEnabled: false,
  connections: { paypal: false, ai: false, webhook: false },
  acceptanceReceipt: {
    acceptanceNotice:
      'Bearer-link acceptance records the action of the person holding the private link, not verified identity or a verified legal signature.',
    fingerprint: {
      value: FICTIONAL_FINGERPRINT,
    },
  },
};

const MOCK_CLIENT_DATA = {
  mode: 'demo' as const,
  agreement: MOCK_WORKSPACE.agreement,
  agreementStatus: 'accepted' as const,
  agreementAcceptedAt: '2026-12-20T10:00:00.000Z',
  proposals: [
    {
      id: 'prop-fictional-1',
      deliverables: ['Interactive booking calendar page'],
      amountCents: 45000,
      status: 'approved' as const,
      clientExplanation: MOCK_WORKSPACE.proposals[0].clientExplanation,
    },
  ],
  invoices: [
    {
      id: 'INV2-FICTIONAL-05D',
      status: 'UNPAID' as const,
      amountCents: 45000,
      outstandingCents: 45000,
    },
  ],
  acceptanceReceipt: {
    acceptanceNotice:
      'Bearer-link acceptance records the action of the person holding the private link, not verified identity or a verified legal signature.',
    fingerprint: {
      algorithm: 'sha256',
      scope: 'accepted-terms-and-extras-only',
      value: FICTIONAL_FINGERPRINT,
    },
  },
};

const MOCK_DELIVERY_VIEW = {
  version: 5,
  mode: 'demo' as const,
  asOf: '2026-12-22T12:00:00.000Z',
  stateSource: 'local-records' as const,
  remoteCheckedAt: null,
  status: 'ready' as const,
  previewStale: false,
  extras: [],
  invoices: [],
  planning: {
    agreementAccepted: true,
    clauses: MOCK_WORKSPACE.agreement.clauses,
    eligibleExtras: [],
  },
  plan: {
    revision: 1,
    original: {
      calendar: { timezone: 'UTC', weekdays: [1, 2, 3, 4, 5], holidays: [] },
      snapshot: {
        tasks: [
          {
            id: 'task-base-1',
            label: 'Fictional core pages',
            kind: 'base' as const,
            proposalId: null,
            references: ['S1'],
            duration: 3,
            startDate: '2026-12-21',
            endDateExclusive: '2026-12-24',
          },
          {
            id: 'task-ms-1',
            label: 'Fictional launch milestone',
            kind: 'milestone' as const,
            proposalId: null,
            references: ['S1'],
            duration: 0,
            startDate: '2026-12-24',
            endDateExclusive: '2026-12-24',
          },
        ],
        dependencies: [{ predecessorId: 'task-base-1', successorId: 'task-ms-1', type: 'finish-to-start' as const }],
      },
    },
    current: {
      calendar: { timezone: 'UTC', weekdays: [1, 2, 3, 4, 5], holidays: [] },
      snapshot: {
        tasks: [
          {
            id: 'task-base-1',
            label: 'Fictional core pages',
            kind: 'base' as const,
            proposalId: null,
            references: ['S1'],
            duration: 3,
            startDate: '2026-12-21',
            endDateExclusive: '2026-12-24',
          },
          {
            id: 'task-ms-1',
            label: 'Fictional launch milestone',
            kind: 'milestone' as const,
            proposalId: null,
            references: ['S1'],
            duration: 0,
            startDate: '2026-12-24',
            endDateExclusive: '2026-12-24',
          },
        ],
        dependencies: [{ predecessorId: 'task-base-1', successorId: 'task-ms-1', type: 'finish-to-start' as const }],
      },
    },
  },
};

function attachErrorListeners(page: Page): { consoleErrors: string[]; pageErrors: string[] } {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', err => pageErrors.push(String(err)));
  return { consoleErrors, pageErrors };
}

test('/receipts mounts ReceiptVerifier inside #receipt-verifier-host and runs offline Web Crypto verification', async ({ page }) => {
  const { consoleErrors, pageErrors } = attachErrorListeners(page);
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/projects', route => route.fulfill({ status: 200, json: { projects: [] } }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/receipts');

  const host = page.locator('#receipt-verifier-host');
  await expect(host.getByTestId('receipt-verifier')).toBeVisible();
  await expect(host.getByRole('heading', { name: 'Receipt and Hash-Chain Verifier', exact: true })).toBeVisible();
  await expect(host.getByTestId('receipt-dropzone')).toBeVisible();
  await expect(host.getByTestId('receipt-file-input')).toBeVisible();
  await expect(host).toContainText('SHA-256 content fingerprint (not a legal signature or verified identity).');

  // Compute a valid SHA-256 receipt in the real loopback page context via Web Crypto and verify PASS offline.
  const validReceiptJson: string = await page.evaluate(async () => {
    const canonicalPayload =
      '{"acceptedExtras":[],"agreement":{"acceptedAt":"2026-12-20T10:00:00.000Z","amountCents":180000,"clauses":[{"id":"S1","text":"Brand identity system and five marketing pages."}],"clientEmail":"billing@fictional.example","clientName":"Fictional Client Co.","title":"Fictional Studio Refresh"},"currency":"USD","schemaVersion":1,"totalAcceptedCents":180000}';
    const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonicalPayload));
    const hex = Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, '0'))
      .join('');
    return JSON.stringify({
      schemaVersion: 1,
      mode: 'demo',
      currency: 'USD',
      status: 'accepted',
      acceptanceNotice:
        'Bearer-link acceptance records the action of the person holding the private link, not verified identity or a verified legal signature.',
      fingerprint: { algorithm: 'sha256', scope: 'accepted-terms-and-extras-only', value: hex },
      agreedScope: {
        title: 'Fictional Studio Refresh',
        clientName: 'Fictional Client Co.',
        clientEmail: 'billing@fictional.example',
        amountCents: 180000,
        clauses: [{ id: 'S1', text: 'Brand identity system and five marketing pages.' }],
        acceptedAt: '2026-12-20T10:00:00.000Z',
      },
      acceptedExtras: [],
      totals: { originalAgreementCents: 180000, acceptedExtrasCents: 0, totalAcceptedCents: 180000 },
    });
  });

  await host.getByTestId('receipt-json-input').fill(validReceiptJson);
  await host.getByTestId('verify-offline-btn').click();
  await expect(host.getByTestId('receipt-verification-result')).toHaveAttribute('data-status', 'pass');

  // StudioShell navigation includes Live Demo (/demo).
  await expect(page.getByRole('link', { name: 'Live Demo', exact: true })).toHaveAttribute('href', '/demo');

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('/delivery mounts CpmTimeline SVG with baseline task bars and zero console errors', async ({ page }) => {
  const { consoleErrors, pageErrors } = attachErrorListeners(page);
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/delivery-plan', route => route.fulfill({ status: 200, json: MOCK_DELIVERY_VIEW }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/delivery');

  await expect(page.getByTestId('cpm-timeline')).toBeVisible();
  await expect(page.getByTestId('cpm-svg-chart')).toBeVisible();
  await expect(page.getByTestId('cpm-bar-task-base-1')).toBeVisible();
  await expect(page.getByTestId('cpm-bar-task-ms-1')).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Owner Overview opens and closes ProvenanceDrawer via keyboard with advisory and fingerprint wording', async ({ page }) => {
  const { consoleErrors, pageErrors } = attachErrorListeners(page);
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/workspace', route => route.fulfill({ status: 200, json: MOCK_WORKSPACE }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  const trigger = page.getByRole('button', { name: 'Inspect provenance', exact: true }).first();
  await expect(trigger).toBeVisible();
  await trigger.focus();
  await page.keyboard.press('Enter');

  const drawer = page.getByTestId('provenance-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId('provenance-authoritative-section')).toContainText(
    'SHA-256 content fingerprint (not a legal signature or verified identity).',
  );
  await expect(drawer.getByTestId('provenance-advisory-section')).toContainText(
    'Advisory — human decision required',
  );

  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(trigger).toBeFocused();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Client Portal opens ProvenanceDrawer with zero owner-private strings and zero owner shell chrome', async ({ page }) => {
  const { consoleErrors, pageErrors } = attachErrorListeners(page);
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/client/*', route => route.fulfill({ status: 200, json: MOCK_CLIENT_DATA }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/client/fictional-token-05d');

  // Strict client/owner privacy boundary: no StudioShell owner nav or Cmd+K command palette.
  await expect(page.getByRole('navigation', { name: 'Primary studio sections' })).toHaveCount(0);
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog', { name: 'Command and search palette' })).toHaveCount(0);

  const trigger = page.getByRole('button', { name: 'View scope record', exact: true });
  await expect(trigger).toBeVisible();
  await trigger.click();

  const drawer = page.getByTestId('provenance-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer).toContainText(FICTIONAL_FINGERPRINT);
  await expect(drawer.getByTestId('provenance-owner-request')).toHaveCount(0);
  await expect(drawer.getByTestId('provenance-owner-review')).toHaveCount(0);
  await expect(drawer.getByTestId('provenance-advisory-section')).toHaveCount(0);

  const bodyText: string = await page.locator('body').innerText();
  expect(bodyText).not.toContain('OWNER_PRIVATE_REQUEST_TEXT');
  expect(bodyText).not.toContain('OWNER_PRIVATE_ANALYSIS_SUMMARY');
  expect(bodyText).not.toContain('OWNER_PRIVATE_RATIONALE');

  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('mobile 320px viewport has zero horizontal overflow across /receipts, /delivery, and /demo', async ({ page }) => {
  await page.route('https://**/*', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
  await page.route('**/api/projects', route => route.fulfill({ status: 200, json: { projects: [] } }));
  await page.route('**/api/delivery-plan', route => route.fulfill({ status: 200, json: MOCK_DELIVERY_VIEW }));
  await page.route('**/api/events', route => route.abort('failed'));
  await page.route('**/api/workspace', route => route.fulfill({ status: 200, json: MOCK_WORKSPACE }));
  await page.route('**/api/client/*', route => route.fulfill({ status: 200, json: MOCK_CLIENT_DATA }));

  await page.setViewportSize({ width: 320, height: 800 });

  for (const routePath of ['/receipts', '/delivery', '/demo']) {
    await page.goto(routePath);
    const noOverflow: boolean = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    );
    expect(noOverflow, `Expected zero horizontal overflow on ${routePath} at 320px`).toBe(true);
  }
});
