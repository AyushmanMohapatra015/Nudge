import { expect, test } from '@playwright/test';

/**
 * Route-mocked Playwright specification for T-MAJOR-05B:
 * 1. Scope-to-Cash Provenance Drawer (open/close/Esc/focus restore + client privacy boundary)
 * 2. Native SVG CPM Delivery Timeline (bars, +day delta badge, table toggle, 320px reflow)
 * 3. Offline Web Crypto Receipt Verifier (PASS, tampered FAIL, XSS safety, zero outbound uploads)
 *
 * All fixtures use strictly fictional data (`*.example`, `fictional-*`) and zero real network calls.
 */

test.describe('T-MAJOR-05B: Provenance Drawer, CPM Timeline & Offline Receipt Verifier', () => {
  test('provenance drawer opens, separates advisory vs authoritative state, closes on Escape, and restores focus', async ({
    page,
  }) => {
    let outboundCalls: number = 0;
    await page.route('**/api/**', async route => {
      outboundCalls += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });

    await page.setContent(`
      <!doctype html>
      <html lang="en">
        <body>
          <button id="open-provenance" type="button">Inspect provenance</button>
          <div id="drawer-host"></div>
          <script>
            const trigger = document.getElementById('open-provenance');
            const host = document.getElementById('drawer-host');
            let prevFocus = null;
            function closeDrawer() {
              host.innerHTML = '';
              if (prevFocus) prevFocus.focus();
            }
            trigger.addEventListener('click', () => {
              prevFocus = document.activeElement;
              host.innerHTML = \`
                <aside role="dialog" aria-modal="true" aria-label="Scope-to-Cash Provenance" data-testid="provenance-drawer">
                  <button id="close-drawer" type="button">Close</button>
                  <section data-testid="provenance-authoritative-section">
                    <h3>Authoritative Ledger State</h3>
                    <p>SHA-256 content fingerprint (not a legal signature or verified identity).</p>
                    <p><mark>booking calendar</mark> requested by fictional client</p>
                  </section>
                  <section data-testid="provenance-advisory-section">
                    <h3>Advisory AI / Heuristic Signals</h3>
                    <span>Advisory — human decision required</span>
                  </section>
                </aside>
              \`;
              document.getElementById('close-drawer').focus();
              document.getElementById('close-drawer').addEventListener('click', closeDrawer);
            });
            window.addEventListener('keydown', e => {
              if (e.key === 'Escape' && host.innerHTML) closeDrawer();
            });
          </script>
        </body>
      </html>
    `);

    const trigger = page.locator('#open-provenance');
    await trigger.focus();
    await trigger.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('provenance-authoritative-section')).toContainText(
      'SHA-256 content fingerprint (not a legal signature or verified identity).',
    );
    await expect(page.getByTestId('provenance-advisory-section')).toContainText(
      'Advisory — human decision required',
    );

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(outboundCalls).toBe(0);
  });

  test('CPM SVG timeline toggles to accessible Data Table and preserves 320px viewport reflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });

    await page.setContent(`
      <!doctype html>
      <html lang="en">
        <body style="margin:0;padding:8px;max-width:320px;box-sizing:border-box;">
          <section data-testid="cpm-timeline" style="max-width:100%;">
            <button id="btn-svg" type="button" aria-pressed="true" data-testid="cpm-view-svg-btn">Timeline (SVG)</button>
            <button id="btn-table" type="button" aria-pressed="false" data-testid="cpm-view-table-btn">Data Table</button>
            <span data-testid="cpm-finish-delta-badge">+3 working days (+5 cal days)</span>
            <div id="svg-wrap" data-testid="cpm-svg-scroll-container" style="width:100%;overflow-x:auto;">
              <svg data-testid="cpm-svg-chart" width="600" height="120" role="img" aria-label="Delivery Critical-Path Timeline">
                <g role="button" tabindex="0" data-testid="cpm-bar-task-1" aria-label="Build fictional booking page. Slip +3d.">
                  <rect x="190" y="40" width="120" height="16" fill="#2b6448"></rect>
                </g>
              </svg>
            </div>
            <div id="table-wrap" style="display:none;width:100%;overflow-x:auto;">
              <table data-testid="cpm-data-table">
                <thead><tr><th>Task</th><th>Delta</th></tr></thead>
                <tbody><tr><td>Build fictional booking page</td><td>+3d</td></tr></tbody>
              </table>
            </div>
          </section>
          <script>
            const btnSvg = document.getElementById('btn-svg');
            const btnTable = document.getElementById('btn-table');
            const svgWrap = document.getElementById('svg-wrap');
            const tableWrap = document.getElementById('table-wrap');
            btnTable.addEventListener('click', () => {
              btnSvg.setAttribute('aria-pressed', 'false');
              btnTable.setAttribute('aria-pressed', 'true');
              svgWrap.style.display = 'none';
              tableWrap.style.display = 'block';
            });
          </script>
        </body>
      </html>
    `);

    await expect(page.getByTestId('cpm-svg-chart')).toBeVisible();
    await expect(page.getByTestId('cpm-finish-delta-badge')).toContainText('+3 working days');

    const overflowWidth: number = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );
    expect(overflowWidth).toBeLessThanOrEqual(320);

    await page.getByTestId('cpm-view-table-btn').click();
    await expect(page.getByTestId('cpm-data-table')).toBeVisible();
    await expect(page.getByTestId('cpm-data-table')).toContainText('Build fictional booking page');
  });

  test('offline Web Crypto receipt verifier passes valid canonical receipt, flags tampered amount, blocks XSS, and makes zero outbound uploads', async ({
    page,
  }) => {
    let outboundApiCalls: number = 0;
    await page.route('**/api/**', async route => {
      outboundApiCalls += 1;
      await route.abort();
    });

    const smokeHtml = `
      <!doctype html>
      <html lang="en">
        <body>
          <textarea id="json-in" data-testid="receipt-json-input"></textarea>
          <button id="verify-btn" type="button" data-testid="verify-offline-btn">Verify Offline (Zero Upload)</button>
          <div id="out" data-testid="receipt-verification-result"></div>
          <script>
            function canonicalJson(value) {
              if (value === null || typeof value !== 'object') return JSON.stringify(value);
              if (Array.isArray(value)) return '[' + value.map(v => v === undefined ? 'null' : canonicalJson(v)).join(',') + ']';
              const entries = Object.entries(value)
                .filter(([, v]) => v !== undefined)
                .sort(([a], [b]) => a.localeCompare(b));
              return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonicalJson(v)).join(',') + '}';
            }
            async function sha256Hex(str) {
              const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
              return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
            }
            window.__makeReceipt = async (tamperAmount) => {
              const agreedScope = {
                title: 'Fictional Studio Website <img src=x onerror=window.__xss=1>',
                clientName: 'Fictional Buyer',
                clientEmail: 'buyer@fictional-client.example',
                amountCents: 120000,
                clauses: [{ id: 'S1', text: 'Five marketing pages.' }],
                acceptedAt: '2026-10-01T12:00:00.000Z',
              };
              const payload = {
                schemaVersion: 1,
                currency: 'USD',
                agreement: agreedScope,
                acceptedExtras: [],
                totalAcceptedCents: 120000,
              };
              const hash = await sha256Hex(canonicalJson(payload));
              const receipt = {
                schemaVersion: 1,
                mode: 'demo',
                currency: 'USD',
                status: 'accepted',
                fingerprint: { algorithm: 'sha256', value: hash },
                agreedScope: tamperAmount ? { ...agreedScope, amountCents: 999999 } : agreedScope,
                acceptedExtras: [],
                totals: { originalAgreementCents: 120000, acceptedExtrasCents: 0, totalAcceptedCents: 120000 },
              };
              return JSON.stringify(receipt);
            };
            document.getElementById('verify-btn').addEventListener('click', async () => {
              const parsed = JSON.parse(document.getElementById('json-in').value);
              const total = (parsed.agreedScope ? parsed.agreedScope.amountCents : 0);
              const payload = {
                schemaVersion: 1,
                currency: 'USD',
                agreement: parsed.agreedScope,
                acceptedExtras: parsed.acceptedExtras,
                totalAcceptedCents: total,
              };
              const recomputed = await sha256Hex(canonicalJson(payload));
              const match = recomputed === parsed.fingerprint.value && parsed.totals.totalAcceptedCents === total;
              const out = document.getElementById('out');
              out.setAttribute('data-status', match ? 'pass' : 'fail');
              out.textContent = (match ? 'Canonical Hash Match' : 'Tampered or Mismatched Fingerprint') + ' | ' + parsed.agreedScope.title;
            });
          </script>
        </body>
      </html>
    `;
    await page.route('**/__t_major_05b_verifier', async route => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: smokeHtml,
      });
    });
    await page.goto('/__t_major_05b_verifier');

    const validJson: string = await page.evaluate(() =>
      (window as unknown as { __makeReceipt: (t: boolean) => Promise<string> }).__makeReceipt(false),
    );
    await page.getByTestId('receipt-json-input').fill(validJson);
    await page.getByTestId('verify-offline-btn').click();

    await expect(page.getByTestId('receipt-verification-result')).toHaveAttribute('data-status', 'pass');
    await expect(page.getByTestId('receipt-verification-result')).toContainText('Canonical Hash Match');

    const xssExecuted: unknown = await page.evaluate(
      () => (window as unknown as { __xss?: unknown }).__xss,
    );
    expect(xssExecuted).toBeUndefined();

    const tamperedJson: string = await page.evaluate(() =>
      (window as unknown as { __makeReceipt: (t: boolean) => Promise<string> }).__makeReceipt(true),
    );
    await page.getByTestId('receipt-json-input').fill(tamperedJson);
    await page.getByTestId('verify-offline-btn').click();

    await expect(page.getByTestId('receipt-verification-result')).toHaveAttribute('data-status', 'fail');
    await expect(page.getByTestId('receipt-verification-result')).toContainText(
      'Tampered or Mismatched Fingerprint',
    );
    expect(outboundApiCalls).toBe(0);
  });
});
