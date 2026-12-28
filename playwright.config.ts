import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const browserPath = process.env.NUDGE_BROWSER_PATH || (process.platform === 'win32' ? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' : undefined);
export default defineConfig({
  testDir: './tests/browser', fullyParallel: false, workers: 1, timeout: 90000,
  // This fixture needs its own sandbox server/token; use scripts/check-delivery-browser.mjs.
  testIgnore: '**/delivery-owner.spec.ts',
  use: { baseURL: 'http://127.0.0.1:3100', browserName: 'chromium', launchOptions: browserPath ? { executablePath: browserPath } : {}, trace: 'retain-on-failure' },
  webServer: { command: `${npmCommand} run dev -- --port 3100`, url: 'http://127.0.0.1:3100', reuseExistingServer: false, timeout: 120000, env: { NUDGE_MODE: 'demo', NUDGE_DB_PATH: `./data/browser-test-${randomUUID()}.sqlite`, NUDGE_AI_ENABLED: 'false', NUDGE_AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: '', ANTHROPIC_MODEL: '', PAYPAL_CLIENT_ID: '', PAYPAL_CLIENT_SECRET: '', PAYPAL_MERCHANT_EMAIL: '', PAYPAL_WEBHOOK_ID: '' } },
});
