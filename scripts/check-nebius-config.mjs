#!/usr/bin/env node
// Offline by default. The optional live check uses the same bounded adapter as the app.
import { analyzeWithNebius, resolveNebiusOrigin, resolveNebiusResponseFormat, validateNebiusModel } from '../lib/nebius-ai.ts';

try {
  const args = process.argv.slice(2);
  if (args.some(arg => arg !== '--live-smoke') || args.length > 1) throw Error('Use no arguments for offline validation, or --live-smoke for one explicitly enabled request.');
  const live = args.includes('--live-smoke');
  const key = process.env.NEBIUS_API_KEY;
  if (!key || /\s/.test(key)) throw Error('Configure NEBIUS_API_KEY locally with a Token Factory inference key.');
  validateNebiusModel(process.env.NEBIUS_MODEL);
  resolveNebiusOrigin(process.env.NEBIUS_API_BASE_URL);
  resolveNebiusResponseFormat(process.env.NEBIUS_RESPONSE_FORMAT);
  const selected = process.env.NUDGE_AI_PROVIDER === 'nebius';
  const enabled = process.env.NUDGE_AI_ENABLED === 'true';
  console.log(JSON.stringify({ configurationValid: true, providerSelected: selected, aiEnabled: enabled, mode: live ? 'live-smoke' : 'offline' }));
  if (!live) {
    console.log('Offline syntax check passed; key validity, model entitlement and allowance remain unverified. No network call made.');
  } else {
    if (!selected || !enabled) throw Error('Live check requires NUDGE_AI_PROVIDER=nebius and NUDGE_AI_ENABLED=true after confirming allowance.');
    const started = Date.now();
    const result = await analyzeWithNebius('Please add an appointment booking page with available time slots.', {
      title: 'Fictional website', clientName: 'Fictional Buyer', clientEmail: 'buyer@example.com', amountCents: 120000,
      clauses: [{ id: 'S1', text: 'Build five marketing pages.' }, { id: 'S2', text: 'Booking systems are excluded.' }],
    });
    console.log(JSON.stringify({ ok: true, source: result.source, elapsedMs: Date.now() - started }));
  }
} catch (error) {
  console.error(error instanceof Error && error.constructor === Error ? error.message : 'Nebius configuration check failed.');
  process.exitCode = 1;
}
