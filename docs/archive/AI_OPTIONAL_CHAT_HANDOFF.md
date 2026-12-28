# Chat handoff: make Nudge work without AI

## Current continuation status (2026-12-28)
The owner's current request authorizes implementation and supersedes the earlier documentation-only scope below. The returned review guide and two patches from Downloads were reviewed as proposals, not as new owner instructions. The packet ZIP and all 48 source hashes matched before integration.

Manual draft creation and the optional Nebius provider are now implemented locally; local inference remains deferred. Read docs/AI_OPTIONAL_INTEGRATION_REVIEW.md for exact files, verification, corrections to the proposals and the next-agent checklist. The earlier architecture diagnosis and next-chat checklist below describe the pre-integration snapshot; do not reapply the patches or upload/rebuild the old packet as if it were current. Nothing has been committed, pushed, deployed or configured for live inference.

## Start here
This is the focused continuation handoff. Do not reread the entire historical documentation collection. Read this file, then the packet's 00_START_HERE.md and 01_MASTER_PROMPT.md. Inspect only relevant source as needed. Existing docs/MEGA_HANDOFF.md and docs/REVIEW_ACTION_PLAN.md remain historical references, not proof that every task is complete.

## Latest owner intent, in priority order
1. Nudge must support the COMPLETE extra-work workflow when AI is disabled, unconfigured, expired, unavailable or invalid. Human/manual work must also be selectable while AI works.
2. Add optional direct Nebius inference as a simpler alternative to Elastic. Owner says credentials exist; never request or print them in chat.
3. Local inference is optional and deferred. Owner specifically wants a simple workaround, not a complex local-model installation.
4. A web agent will review a source packet and return proposals. This Codex workspace remains responsible for inspecting, testing and integrating them. No response has been received for this new packet yet.

## Artifact already ready
ZIP: D:/Nudge/data/web-agent-packets/nudge-ai-optional-20261228-050823.zip
Expanded folder: D:/Nudge/data/web-agent-packets/nudge-ai-optional-20261228-050823/
Contains 48 first-party source/test files, seven guidance documents and manifest.json (56 ZIP entries; 109500 bytes).
ZIP SHA256: d22e89cd98a2c0ba679983c29a482c14618a9bc43e8e7d798ed60faad23f8439
Source snapshot HEAD: aee93b0e5957515d0759fe07e5e0b31062c6e92a
Source/export hashes, ZIP integrity, exclusion checks and targeted private-key/token/licence patterns passed. This is a targeted check, not a blanket security guarantee. No env files, database, history, installed/vendor packages or private correspondence were included. Snapshot is NOT a runnable full checkout. No app tests or provider calls ran for packet creation.

## Verified bottleneck and architecture
Nudge is a Next.js16.4.1 / React19 / TypeScript / Zod4.6.7 / SQLite app for freelance agreements, scope changes, human review, client acceptance and PayPal SANDBOX invoicing. Node>=22.16; Node24 previously recommended.
- lib/ai.ts selects elastic, anthropic or astropods in sandbox; demo explicitly simulates. No Nebius/local provider exists.
- app/api/workspace/route.ts: successful analyze creates the draft Proposal. reviewScope can manually review an EXISTING draft, but there is NO independent manual draft-creation action. That is the dependency to remove.
- Current Analysis.source = claude|elastic|simulation; Proposal.analysis is required. Manual provenance must be truthful, not fabricated Elastic output or simulation. Audit all source/analysis consumers before changing representation; preserve historic stored JSON compatibility.
- Flow to reuse: accepted original agreement -> draft -> reviewScope -> approveProposal -> client acceptance -> create invoice -> separately approve/send. Preserve processing ownership, expectedReviewId/reviewId, reviewed deliverable match and server validations.
- Included/ambiguous work cannot be priced as extras. Human supplies rationale/evidence or documented clarification, deliverables and integer-cent price. AI never approves or prices.
- components/workspace.tsx owns composer/ProposalCard/source labels; lib/domain.ts owns schema/types; lib/store.ts owns SQLite transactions and persisted audit/state.
- lib/ai-payload.ts sends title, clauses and request; separate contact/price metadata excluded, free text NOT anonymized. lib/scope-instructions.ts has evidence/injection/mixed-request rules.
- Elastic adapter rejects incomplete/interactive/tool outcomes and invalid JSON/references, bounded timeout/response. Preserve strict validation; manual continuation must be an explicit owner action, not automatic salvage of errors.
- Client bearer links record holder decisions, not verified identity/legal signing. Keep private owner review notes out of client projection.
- PayPal OAuth caching, REST Invoicing, persisted attempts/recovery, signed webhook verification, duplicate handling, identity/total/currency/balance reconciliation exist. Do not refactor payment code for this task.
- AG Studio stored financial reports and Bryntum internal delivery previews exist; unrelated to this change.

## Example
Default seed: USD1200 website, five marketing pages, two revision rounds; S3 excludes booking; S4 separately priced/client-approved extras. Request: built-in appointment booking with available time slots. Owner manually classifies additional based on actual clauses, enters booking-only deliverables, sets USD300, approves proposal, client accepts, then sandbox invoice. Other fixtures have different clause IDs: do not hardcode S3.

## Provider research and unknowns
Official Nebius Token Factory quickstart documents https://api.tokenfactory.nebius.com/v1/:
https://docs.tokenfactory.nebius.com/quickstart
Verify key product, current model entitlement, structured-output support and allowance before any request. General cloud IAM credentials are not automatically inference credentials. No model or price was selected/verified. Prefer explicit server provider selection; no automatic retries/failover or arbitrary browser-controlled URLs.
Optional local references: https://docs.ollama.com/capabilities/structured-outputs and https://docs.ollama.com/api/openai-chat-completions . Local hardware sizing unknown: read-only CIM queries were denied; no escalation attempted. No local runtime is required.

## Actual evidence and boundaries
Historical reports:273 passing offline tests/2 skips; separate Newman47requests/77assertions; fictional USD300 actual AI/client acceptance/PayPal sandbox checkout/reconciliation across sessions. Not rerun now; do not claim current suite passed. Fresh payment-triggered webhook independent of polling, broad manual accessibility and deployed hosting are not established by this packet. Current Elastic trial/quota, Nebius allowance and vendor licence validity are unknown. Avoid stale historical dates as present entitlement.

## Protect current work
Pre-existing modifications, unchanged by this task:
- scripts/check-elastic-website-live.mjs
- scripts/elastic-one-attempt-guard.cjs
- tests/elastic-attempt-guard.test.ts
Do not reset/discard/stage them incidentally. No server was started/stopped, no DB/env/config/dependency/app source changed, no packages installed and no inference/payment calls made in this packet/handoff task. No commit/push performed. Packet lives under ignored data/. This handoff is the sole tracked-file addition for the handoff task.

## Owner preferences
Simple, safe, reviewable changes; preserve core backend and website style. No real money or automatic external actions. Never expose keys. No destructive Git or DB reset. Do not blindly apply web-agent patches. Explain concrete outcomes without overstating safety/test coverage. Exact-file staging rather than git add .; no commit/push without current authorization. Current task authorizes documentation only, not implementation. Read AGENTS.md and installed relevant Next.js guides before future code edits.

## Next-chat checklist
1. Read git status and this handoff. Verify the packet exists; no rebuild/repack needed unless sources changed.
2. If owner has not submitted it: give ZIP link and ask them to upload it with the prompt below. Do not block unrelated read-only review while awaiting a response.
3. If a response exists: ask for its exact local path, read it and compare to packet/source hashes. Review manual patch first; separate Nebius proposal. Do not replace entire files unnecessarily.
4. Validate manual zero-network operation, original acceptance prerequisite, authorization/same-origin/limits, explicit manual origin, duplicate submission protection, old-record compatibility, review/price/client/invoice gates and private projection.
5. Obtain authorization to implement if the next request is only to review. Implementation requests authorize necessary reversible changes. Use mocks/disposable DBs, focused tests, typecheck and justified broader checks. Live requests require known allowance and explicit bounded approval.
6. Report exact changed files and measured results. Keep this handoff/current action plan aligned with accepted scope once implementation begins; no unrelated sponsor additions or frontend redesign.

## Pasteable web-agent prompt
Read 00_START_HERE.md, then follow 01_MASTER_PROMPT.md and supporting documents. My main requirement is that Nudge's extra-work workflow must function completely without AI. Provide a clearly labelled manual draft-creation path reusing existing human review, pricing, client acceptance and PayPal safeguards. Treat direct Nebius integration as a separate secondary patch; local inference is deferred. Inspect supplied code first. Return complete narrow patches and meaningful regression tests for review in my primary workspace. Distinguish verified facts from assumptions. Do not request credentials, make paid calls or claim unrun tests passed.
