# Nudge

**Agreed work. Paid work.** Nudge is a single-owner, human-in-the-loop scope-to-cash workspace for independent freelancers and small studios. It turns fixed-price project agreements, client change requests, deterministic schedule impact, canonical SHA-256 acceptance receipts, and PayPal sandbox invoicing into one verifiable local-first workflow—fully operable offline with zero AI keys and zero paid accounts.

## Architecture

```mermaid
flowchart LR
  Owner["Owner Workspace (/ /delivery /analytics /demo)"] -->|POST + sameOrigin + optimistic version| API["Next.js App Router API (Node 24)"]
  Client["Private Client Portal (/client/[token])"] -->|Strict public projection (no drafts/AI/errors)| API
  API --> SQLite["SQLite (node:sqlite + FTS5)"]
  API -->|SSE /api/events| Owner
  API -->|Optional advisory AI (opt-in)| AI["Localhost LLM / Claude / Elastic / Nebius / Sarvam"]
  API -->|Double-opt-in sandbox only| PayPal["PayPal Sandbox Invoicing & Webhooks"]
```

## 3-Minute Quickstart (Zero Keys, Zero Paid Accounts)

**Prerequisites:** Node.js `>= 22.16.0` (tested on Node `24.12.0`).

```bash
npm ci
NUDGE_MODE=demo NUDGE_AI_ENABLED=false npm run dev
```

On Windows PowerShell:

```powershell
npm.cmd ci
$env:NUDGE_MODE='demo'; $env:NUDGE_AI_ENABLED='false'; npm.cmd run dev
```

Open:
- **Owner Workspace:** `http://127.0.0.1:3000`
- **Live Split-Screen Owner ↔ Client Demo:** `http://127.0.0.1:3000/demo`
- **Internal Delivery Plan:** `http://127.0.0.1:3000/delivery`
- **Owner Analytics:** `http://127.0.0.1:3000/analytics`

In `demo` mode with `NUDGE_AI_ENABLED=false`, the entire workflow runs locally against disposable SQLite storage with fictional data—no external network calls, no AI keys, and no PayPal credentials required.

## Key Differentiators

- **Integer-minor-unit ledger:** All currency totals, invoice balances, collections funnels, and analytics use exact integer cents (`Number.isSafeInteger`)—never floating-point arithmetic.
- **Zero-AI core workflow + deterministic intelligence:** Manual scope drafts, clause-aware scope hints, collections & cashflow intelligence, uninvoiced scope tracking, and reminder drafts work 100% without AI.
- **Deterministic CPM delivery impact simulator:** Working-day, holiday, and finish-to-start dependency calculations let owners stage, preview, and apply internal schedule changes before committing—payments never auto-reschedule work.
- **Canonical SHA-256 acceptance receipt & offline verifier:** Generates a deterministic content fingerprint of accepted scope and change quotes for transparent auditability. Acceptance records the decision of the person holding the private link and is explicitly **not** a legal signature or verified identity.
- **Human-in-the-loop optional AI:** Supports strict loopback local LLMs as well as optional BYO adapters (Claude, Elastic, Nebius, Sarvam). Advisory outputs are schema-validated against agreement clauses and never set prices, approve quotes, or send invoices.
- **PayPal sandbox double-opt-in & crash recovery:** Draft creation, sending, reminders, webhook verification, and interrupted-action recovery (`ProcessingRecovery`) require explicit owner confirmation and never silently replay uncertain remote calls.
- **Live Split-Screen Demo (`/demo`):** Side-by-side Owner ↔ Client studio view backed by SSE (`/api/events`) with automatic visibility-aware 5-second polling fallback and typed error recovery (`409 VERSION_CONFLICT`, `429 RATE_LIMITED` with `Retry-After`, `LEASE_ACTIVE`).

## Security & Privacy Posture

- **Strict client/owner boundary:** Client routes (`/api/client/[token]`) return an explicit public projection and never expose `draft` agreements/proposals, `DRAFT`/`example` invoices, raw `request`, `analysis`, `scopeReview`, `draftProvenance`, or `integrationError`.
- **Non-seeding reads:** Unauthenticated or missing-resource `GET`/`POST` requests return `401`/`404` and never auto-seed rows into SQLite.
- **Defense-in-depth request guards:** `sameOrigin` CSRF checks, sliding-window rate limits (`429` + `Retry-After`), bounded request bodies (`413`), optimistic concurrency (`409 VERSION_CONFLICT`), `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY`.
- **Automated privacy hygiene:** `npm run privacy:check` inspects tracked/working files and local Git path history for sensitive paths, credentials, and real tokens.
- **Honest limitations:** Nudge is a single-owner, sandbox-only prototype—not a production payment processor, multi-tenant SaaS, or legally binding e-signature platform. See `.github/SECURITY.md` and `docs/PUBLICATION_SECURITY_REVIEW.md`.

## Verification Commands

```bash
npm run typecheck      # Strict TypeScript check (tsc --noEmit)
npm test               # Offline unit & API route tests (node:sqlite)
npm run build          # Production webpack build (next build --webpack)
npm run test:browser   # Playwright + axe-core browser E2E suite (demo mode, AI disabled)
npm run privacy:check  # Working-tree + Git path-inventory privacy review
```

Additional maintenance & release checks:
- `npm run privacy:history` — full local Git history & noreply-email audit (manual pre-release check)
- `npm run db:backup -- --source <path>` / `npm run db:verify -- --snapshot <dir>` — offline SQLite snapshot & verification

## Documentation

Active architecture, setup, and security docs live in `docs/`. See `DOCS_ARCHIVE_PLAN.md` for the structured index and archival plan for historical hackathon checkpoints and superseded vendor reviews.
