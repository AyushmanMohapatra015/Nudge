# AI-optional scope workflow: integration review

Current owner priority: complete manual scope changes first, optional Nebius second, local inference deferred. This continuation implements necessary reversible changes; it does not authorize paid inference, sending live messages, deployment or real money. User-provided patch documents were reviewed as proposals. No credentials were requested or printed.

## Implemented behavior

After the original agreement is owner-approved and client-accepted, use **Record a client request** in Overview or Project. Enter the request and proposed deliverables, then choose **Create manual draft (no AI)**. Manual creation never invokes an AI adapter or payment API and works independently of provider settings. A draft has explicit manual origin, zero price and no invented analysis or classification. Historical AI records without an origin field retain their required analysis; TypeScript distinguishes these from manual drafts without a storage migration.

Choose a classification, supply rationale and supporting clause IDs or documented clarification, and record the decision. Included and ambiguous work cannot be priced as an extra. Additional work still requires the current review ID, unchanged reviewed deliverables, integer-cent owner pricing and explicit quote approval. Client acceptance then enables invoice creation; invoice sending requires its own action. The existing client projection excludes private rationale, clarification, request, origin and submission keys. Existing payment implementation is unchanged.

Manual creation checks owner authorization, same origin, body/action bounds, original acceptance, processing ownership and workspace version. A submission key remains recorded in audit history after dismissal. Replaying a key cannot create another draft; deliberate new submissions can reuse request text with a fresh key. An uncertain network response keeps composer values/key for safe reconciliation and retry. Overview keys the latest proposal form by proposal ID so a new draft cannot inherit the previous draft's unsaved quote edits.

**Compare with agreement** remains the optional AI action so existing browser scripts keep their selectors. An AI failure remains an error; manual continuation requires an explicit owner action. The UI distinguishes simulation, manual entry and provider analysis.

## Reviewed proposal corrections

- Normalized HTML entities in both downloaded diffs before their apply checks. The packet ZIP SHA256 matched the handoff, and all 48 manifest source hashes matched the current files before editing.
- Tightened the proposed optional-analysis type into a union: manual drafts cannot contain synthetic AI analysis, and legacy/AI drafts require analysis. Manual identity is determined by explicit origin.
- Replaced the provider patch's over-escaped clause-ID JSON Schema pattern with `^S[0-9]+$` and added a behavior check for it.
- Restricted Nebius routing to the documented Token Factory host; did not accept the proposal's speculative wildcard regional hosts.
- Replaced the separate smoke transport with reuse of the app's adapter. It now has the same response byte cap, timeout, single terminal completion requirement, five-field schema, clause checks and sanitized errors. Malformed tool-call data is rejected.
- Preserved the existing comparison button selector, updated paused-AI browser assertions, and changed the keyboard journey to exercise manual creation through simulated payment.
- Isolated browser runs with a fresh disposable DB and explicit empty provider/payment credentials, preventing local `.env` settings from affecting test expectations.
- Audited source consumers outside the packet: analytics and delivery do not dereference proposal analysis; evaluation scoring and source-count reports now recognize Nebius. The Elastic-specific challenge harness remains deliberately Elastic-specific.

## Optional Nebius setup

Provider routing and UI/audit attribution are implemented. No settings or `.env` files were changed, and no live provider requests were made. Configure these server-side only when appropriate:

```dotenv
NUDGE_AI_PROVIDER=nebius
NUDGE_AI_ENABLED=false
NEBIUS_API_KEY=<Token Factory inference key>
NEBIUS_MODEL=<entitled model ID>
NEBIUS_RESPONSE_FORMAT=json_schema
```

`npm run nebius:check` performs offline syntax/configuration validation using the local environment file; it cannot prove key validity, model entitlement or allowance. Supported explicitly selected formats are `json_schema` (default), `json_object` and `none`; all outputs still undergo strict local validation. There is no automatic retry or format/provider fallback. The optional `--live-smoke` requires provider selection and AI enablement and makes one bounded request through the same adapter. Do not run it until the owner has confirmed the key product, model entitlement, structured-output capability and allowance and explicitly authorized that call. Credentials themselves stay local.

Official sources checked during integration: [Token Factory quickstart](https://docs.tokenfactory.nebius.com/quickstart) documents the OpenAI-compatible endpoint and inference key; [structured output documentation](https://docs.tokenfactory.nebius.com/ai-models-inference/json) documents JSON Schema/JSON object modes and model-dependent support. Account-specific entitlement and actual adapter interoperability remain unverified.

## Changed files

Application: `app/api/workspace/route.ts`, `components/workspace.tsx`, `lib/domain.ts`, `lib/ai.ts`, `lib/ai-access.ts`, `lib/scope-instructions.ts`, new `lib/nebius-ai.ts`.

Tooling/evaluation: `package.json`, new `scripts/check-nebius-config.mjs`, `evaluation/score-scope.ts`, `evaluation/compare-scope-runs.ts`, `playwright.config.ts`.

Tests: new `tests/manual-scope-workflow.test.ts`, new `tests/nebius-ai.test.ts`, new `tests/browser/manual-scope-workflow.spec.ts`, `tests/browser/ai-access.spec.ts`, `tests/browser/keyboard-journey.spec.ts`, `tests/elastic-ai.test.ts`, `tests/scope-evaluation.test.ts`, `tests/scope-run-comparison.test.ts`.

Documentation: `docs/AI_OPTIONAL_CHAT_HANDOFF.md` and this file. The handoff was already untracked at task start.

Pre-existing edits preserved byte-for-byte: `scripts/check-elastic-website-live.mjs`, `scripts/elastic-one-attempt-guard.cjs`, `tests/elastic-attempt-guard.test.ts`. Hash comparisons passed after integration. Nothing staged or committed.

## Verification

Installed Next.js route-handler and server/client component guides were consulted before code changes. Node 24.12.0; installed dependencies only. No packages installed.

- Typecheck passed after the application and new test changes.
- Focused server/evaluation run: 48 passed, 0 failed, 1 skipped for platform symlink permissions (49 tests). This includes zero-network manual entry when paused/unconfigured and while AI is enabled, explicit continuation after expired/malformed/offline AI responses, auth/origin/limits/locks/stale/duplicate guards, review and price gates, historical records, private projection, client acceptance, mocked PayPal sandbox creation and separate sending, and Nebius transport/config tests.
- Full unit run: 281 passed, 2 failed, 2 skipped (285 tests). Both failures are Windows `EPERM` creating symlink fixtures in `tests/database-lifecycle.test.ts` and `tests/render-database.test.ts`. Their assertions were not removed or weakened. These are unresolved environment-limited checks, not a completely green suite.
- Three focused browser scenarios passed individually using installed Chrome: paused-AI manual availability, the full manual keyboard journey through client consent and simulated payment, and the existing AI/simulation workflow. Edge failed to launch in this sandbox before any test step. Chrome with a writable workspace temp directory resolved browser launch.
- Production `npm run build` passed, including its TypeScript check and route generation. AI was paused and a disposable DB path selected for this build.
- `npm run privacy:check` reviewed 401 candidate text files with zero findings; this bounded scan did not inspect history contents or remote sources.
- Expanded browser regression through Playwright's normal loader: all 18 selected scenarios passed individually, 0 failed, including contrast, narrow layouts, forced colors, keyboard/manual workflow, lost-response replay and new-draft form isolation. An earlier run had a harness error (`__name is not defined`) caused by invoking Playwright through an unnecessary `tsx` loader; the normal loader resolves it. The Windows test-server cleanup stalled after all result lines, so the owning command was cancelled; a clean browser-runner shutdown exit is not established.

Local ignored logs: `data/ai-optional-integration/focused-final.log`, `tests-final.log`, `browser-verified.log`, `browser-regression.log`, `browser-standard.log`, and `build.log`. Browser tests use disposable SQLite databases; production workspace DB and environment configuration were not modified. Browser server shutdown may require cancelling the owning command in this Windows sandbox after all test result lines because its child cleanup can stall; do not kill unrelated servers.

## Next-agent checklist / review prompt

Read this file and current Git status first. Preserve all existing edits; no reset, broad staging or live calls. Do not reapply downloaded patches or reread historical docs by default. The old packet is a pre-integration snapshot.

1. Review the manual action, provenance union, UI request/review forms and their tests. Confirm explicit owner choice and no inference path during manual creation. Check the latest-proposal React key and lost-response replay coverage.
2. Reproduce the two symlink-dependent maintenance tests on a Windows environment allowed to create symlinks or another supported environment. Do not weaken path-boundary assertions to make this sandbox green.
3. Review optional Nebius separately. Confirm Token Factory key type, model ID, structured-output support and allowance locally without exposing credentials. A live smoke request requires explicit bounded owner authorization. No local runtime installation is needed.
4. Review client consent/privacy and sandbox invoice gates through existing tests. Live PayPal messages, payment, webhook delivery and deployed hosting were not validated in this task.
5. A rollback must preserve any newly stored manual drafts; reverting to the old code that assumes every proposal has analysis can break those records. Prefer fixing forward or designing an explicit compatible rollback, never resetting the DB.
6. Report measured checks and limitations. No commit/push/deployment has been authorized by this continuation.


## Reproduction commands

From `D:\Nudge`, use `npm.cmd run typecheck`, `npm.cmd test`, and `npm.cmd run build` for the ordinary checks. Full unit results still include the two symlink-fixture failures described above on this sandbox. Do not enable inference to reproduce offline tests.

For browser checks on this machine, select installed Chrome with `$env:NUDGE_BROWSER_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'` and use a writable workspace directory for `TEMP` and `TMP`. Run the regular Playwright command (no extra `tsx` loader):

```powershell
node node_modules/@playwright/test/cli.js test tests/browser/ai-access.spec.ts tests/browser/workflow.spec.ts tests/browser/manual-scope-workflow.spec.ts tests/browser/accessibility.spec.ts tests/browser/keyboard-journey.spec.ts --grep-invert 'keyboard reaches'
```

The excluded keyboard scenario concerns unrelated interactive Studio widgets. The manual keyboard journey remains included. The config supplies a unique test DB and paused/empty provider settings; no real inference or PayPal request is needed.
