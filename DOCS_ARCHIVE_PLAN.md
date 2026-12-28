# `docs/` Cleanup & Archive Plan

This plan categorizes all **137** existing Markdown files currently stored flat in `docs/` (`DOCS_INDEX.md`) without deleting any file in this patch. Execute the `git mv` commands below in a dedicated cleanup commit after maintainer review.

## Summary Counts

- **Keep in `docs/`:** 24 files (active architecture, security contracts, setup, runbooks, and notices)
- **Move to `docs/archive/`:** 65 files (superseded AG Studio/Bryntum vendor reviews, historical agent prompts, and point-in-time handoffs)
- **Review / Merge:** 48 files (overlapping verification/status/rehearsal notes to consolidate before archiving)
- **Total accounted for:** 137 / 137 files

## 1. Keep in `docs/` (Active Reference)

| File | Reason |
| --- | --- |
| `docs/AI_AUTHORITY_BOUNDARY.md` | Normative human-in-the-loop AI boundary contract |
| `docs/AI_DATA_HANDLING.md` | AI payload redaction & privacy contract (linked from SECURITY.md) |
| `docs/AI_ERROR_PRIVACY.md` | Safe AI error classification & privacy rules |
| `docs/ARCHITECTURE_REVIEW.md` | Core system architecture reference |
| `docs/CLIENT_ACCESS.md` | Client token & projection boundary spec (linked from SECURITY.md) |
| `docs/CLIENT_CHANGE_EXPLANATION.md` | Client-facing scope explanation contract |
| `docs/DATABASE_RECOVERY.md` | SQLite backup, verify, and offline restore runbook |
| `docs/DATA_LIFECYCLE_REVIEW.md` | Retention and local-data lifecycle boundaries |
| `docs/DEPLOY_LAUNCH_CHECKLIST.md` | Active deployment verification checklist |
| `docs/HUMAN_SCOPE_REVIEW.md` | Zero-AI manual scope review contract |
| `docs/JUDGE_SETUP.md` | Judge evaluation setup instructions |
| `docs/OWNER_SESSIONS.md` | Owner session cookie & CSRF security model |
| `docs/PAYMENT_INTEGRITY.md` | Integer-cent ledger & PayPal double-opt-in invariants |
| `docs/PAYPAL_AUTH_RECOVERY.md` | PayPal sandbox auth recovery runbook |
| `docs/PROCESSING_RECOVERY.md` | Interrupted-action lease recovery contract |
| `docs/PROVIDER_ERROR_PRIVACY.md` | External provider error sanitization rules |
| `docs/PUBLICATION_READINESS.md` | Public release gate checklist (linked from SECURITY.md) |
| `docs/PUBLICATION_SECURITY_REVIEW.md` | Security review baseline (linked from SECURITY.md) |
| `docs/PUBLIC_REQUEST_CONTROLS.md` | Rate-limit, origin, and payload-size guard spec |
| `docs/README.md` | Docs directory entry index |
| `docs/RENDER_DEPLOYMENT.md` | Render deployment configuration guide |
| `docs/SCOPE_DECISION_RULES.md` | Scope classification and clause-reference rules |
| `docs/THIRD_PARTY_NOTICES.md` | Active open-source license notices |
| `docs/WEBHOOK_VERIFICATION.md` | PayPal webhook signature verification contract |

## 2. Move to `docs/archive/` (Superseded / Historical)

| File | Reason |
| --- | --- |
| `docs/AGENT_RESPONSE_REVIEW.md` | Historical agent coordination prompt / audit handoff |
| `docs/AG_DASHBOARD_PLAN.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/AG_SPONSOR_SETUP.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/AG_STUDIO_INTEGRATION.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/AG_STUDIO_PRODUCT_REVIEW.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/AI_OPTIONAL_CHAT_HANDOFF.md` | Point-in-time session handoff superseded by current repo state |
| `docs/ANTIGRAVITY_PROGRESS.md` | Historical agent coordination prompt / audit handoff |
| `docs/ANTIGRAVITY_RESUME_PROMPT.md` | Historical agent coordination prompt / audit handoff |
| `docs/ANTIGRAVITY_REVIEW_SETUP.md` | Historical agent coordination prompt / audit handoff |
| `docs/ASTROPODS_SETUP.md` | Historical sponsor/integration checkpoint or research note |
| `docs/BRYNTUM_ARIA_REPRODUCTION.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/BRYNTUM_BACKEND_CONTRACT.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/BRYNTUM_EVALUATION_PERMISSION.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/BRYNTUM_JUDGE_SETUP.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/BRYNTUM_LOCAL_EVALUATION.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/BRYNTUM_PACKAGE_REVIEW.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/BRYNTUM_PLAN.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/CORE_READINESS_CHECKPOINT.md` | Historical milestone checkpoint or draft submission note |
| `docs/CURRENT_WEBSITE_DESIGN_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/ELASTIC_AGENT_INSTRUCTIONS.md` | Historical sponsor/integration checkpoint or research note |
| `docs/ELASTIC_EXTERNAL_REVIEW.md` | Historical sponsor/integration checkpoint or research note |
| `docs/ELASTIC_INTEGRATION.md` | Historical sponsor/integration checkpoint or research note |
| `docs/ELASTIC_LIVE_CHECKPOINT.md` | Historical sponsor/integration checkpoint or research note |
| `docs/ELASTIC_VERIFICATION.md` | Historical sponsor/integration checkpoint or research note |
| `docs/ELASTIC_WEBSITE_REHEARSAL.md` | Historical sponsor/integration checkpoint or research note |
| `docs/FLAGSHIP_AGENT_BRIEF.md` | Historical agent coordination prompt / audit handoff |
| `docs/FLAGSHIP_AUDIT_REVIEW.md` | Historical agent coordination prompt / audit handoff |
| `docs/FLAGSHIP_TERMINAL_ASSIGNMENT_ADDENDUM.md` | Historical agent coordination prompt / audit handoff |
| `docs/FLAGSHIP_WEB_AGENT_FOLLOWUP.md` | Historical agent coordination prompt / audit handoff |
| `docs/FRONTEND_AGENT_A_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_AGENT_A_REVISION_PROMPT.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_AGENT_A_REVISION_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_AGENT_B_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_AGENT_B_REVISION_PROMPT.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_DESIGN_PLAN.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_DESIGN_RESET.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_DESIGN_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_MAKEOVER_BRIEF.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_REFERENCE_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_REFINEMENT_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_REVISION_PROMPT.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/FRONTEND_REVISION_REVIEW.md` | Historical frontend agent review / revision prompt superseded by Phase 2 makeover |
| `docs/HANDOFF.md` | Point-in-time session handoff superseded by current repo state |
| `docs/ISSUE_CHECKPOINTS.md` | Historical milestone checkpoint or draft submission note |
| `docs/JUDGING_MAINTENANCE.md` | Historical milestone checkpoint or draft submission note |
| `docs/MEGA_HANDOFF.md` | Point-in-time session handoff superseded by current repo state |
| `docs/PARALLEL_AGENT_TASKS.md` | Historical agent coordination prompt / audit handoff |
| `docs/PROJECT_HANDOFF.md` | Point-in-time session handoff superseded by current repo state |
| `docs/REVIEW_ACTION_PLAN.md` | Historical milestone checkpoint or draft submission note |
| `docs/SPONSOR_ATTRIBUTION.md` | Historical hackathon sponsor coordination / attribution log |
| `docs/SPONSOR_CHECKPOINTS.md` | Historical hackathon sponsor coordination / attribution log |
| `docs/SPONSOR_CONTRIBUTION_REVIEW.md` | Historical hackathon sponsor coordination / attribution log |
| `docs/SPONSOR_RESOURCES.md` | Historical hackathon sponsor coordination / attribution log |
| `docs/SPONSOR_SECOND_OPINION.md` | Historical hackathon sponsor coordination / attribution log |
| `docs/SPONSOR_SUPPORT_REQUESTS.md` | Historical hackathon sponsor coordination / attribution log |
| `docs/STUDIO_ACCESSIBILITY_REVIEW.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/STUDIO_AGENT_BRIDGE.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/STUDIO_AGENT_PREPARATION.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/STUDIO_AGENT_TRANSPORT.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/STUDIO_ALLOWANCE_VISIBILITY.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/STUDIO_EXPORT_REVIEW.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/STUDIO_REQUEST_ALLOWANCE.md` | Superseded AG Studio vendor integration / bridge doc (vendor removed in T-VENDOR-01) |
| `docs/SUBMISSION_DRAFT.md` | Historical milestone checkpoint or draft submission note |
| `docs/THIRD_PARTY_BRYNTUM_NOTICES.md` | Superseded Bryntum Gantt vendor doc (vendor removed in T-VENDOR-01) |
| `docs/ZAPIER_RESEARCH.md` | Historical sponsor/integration checkpoint or research note |

## 3. Review / Merge (Consolidate Before Archiving)

| File | Consolidation Action |
| --- | --- |
| `docs/ACCESSIBILITY_MANUAL_CHECKLIST.md` | Merge checklist and review into one docs/ACCESSIBILITY.md |
| `docs/ACCESSIBILITY_REVIEW.md` | Merge checklist and review into one docs/ACCESSIBILITY.md |
| `docs/AI_EVALUATION.md` | Consolidate AI evaluation benchmarks into one docs/AI_EVALUATION.md |
| `docs/AI_EVIDENCE_REVIEW.md` | Consolidate AI evaluation benchmarks into one docs/AI_EVALUATION.md |
| `docs/AI_OPTIONAL_INTEGRATION_REVIEW.md` | Consolidate AI evaluation benchmarks into one docs/AI_EVALUATION.md |
| `docs/BACKEND_RELEASE_REVIEW.md` | Merge active roadmap/status items into README.md or archive after release |
| `docs/BASELINE_EVALUATION.md` | Consolidate AI evaluation benchmarks into one docs/AI_EVALUATION.md |
| `docs/BRIEF_EXTRACTION.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/BROWSER_ARTIFACT_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/CLEAN_CHECKOUT_VERIFICATION.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/CONNECTION_RECOVERY_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/DELIVERY_ACCESSIBILITY_REVIEW.md` | Consolidate overlapping delivery reviews into one docs/DELIVERY.md guide |
| `docs/DELIVERY_API_REVIEW.md` | Consolidate overlapping delivery reviews into one docs/DELIVERY.md guide |
| `docs/DELIVERY_BACKEND_REVIEW.md` | Consolidate overlapping delivery reviews into one docs/DELIVERY.md guide |
| `docs/DELIVERY_IMPACT_REHEARSAL.md` | Consolidate overlapping delivery reviews into one docs/DELIVERY.md guide |
| `docs/DELIVERY_PLANNING_REVIEW.md` | Consolidate overlapping delivery reviews into one docs/DELIVERY.md guide |
| `docs/DELIVERY_VIEW_REVIEW.md` | Consolidate overlapping delivery reviews into one docs/DELIVERY.md guide |
| `docs/DEMO_STORYBOARD.md` | Consolidate demo scripts and rehearsal kits into one docs/DEMO_GUIDE.md |
| `docs/DEMO_VIDEO_SCRIPT.md` | Consolidate demo scripts and rehearsal kits into one docs/DEMO_GUIDE.md |
| `docs/EVALUATION_COMPARISON_GUIDE.md` | Consolidate AI evaluation benchmarks into one docs/AI_EVALUATION.md |
| `docs/FREELANCER_VALIDATION.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/FRESH_PAYMENT_WEBHOOK_TEST.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/HELPER_OUTPUT_PRIVACY.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/INVOICE_CHECKS_WIDGET_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/POSTMAN_DELIVERY_VERIFICATION.md` | Consolidate Postman verification/judge guides into one docs/POSTMAN.md reference |
| `docs/POSTMAN_JUDGE_GUIDE.md` | Consolidate Postman verification/judge guides into one docs/POSTMAN.md reference |
| `docs/POSTMAN_SHARING_REVIEW.md` | Consolidate Postman verification/judge guides into one docs/POSTMAN.md reference |
| `docs/POSTMAN_VERIFICATION.md` | Consolidate Postman verification/judge guides into one docs/POSTMAN.md reference |
| `docs/POSTMAN_WORKFLOW_VERIFICATION.md` | Consolidate Postman verification/judge guides into one docs/POSTMAN.md reference |
| `docs/PROJECT_PLAN.md` | Merge active roadmap/status items into README.md or archive after release |
| `docs/PROJECT_STATUS.md` | Merge active roadmap/status items into README.md or archive after release |
| `docs/PUBLIC_HISTORY_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/PUBLIC_SOURCE_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/READINESS_STATE_REVIEW.md` | Merge active roadmap/status items into README.md or archive after release |
| `docs/READ_LIFECYCLE_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/RECONCILIATION_CONCURRENCY_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/RENDER_COST_PLAN.md` | Merge Render signup/cost notes into docs/RENDER_DEPLOYMENT.md |
| `docs/RENDER_SIGNUP.md` | Merge Render signup/cost notes into docs/RENDER_DEPLOYMENT.md |
| `docs/ROUTE_PERFORMANCE_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/SANDBOX_FIXTURE_PRIVACY.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/SANDBOX_REHEARSAL_PLAN.md` | Consolidate demo scripts and rehearsal kits into one docs/DEMO_GUIDE.md |
| `docs/SAVED_AI_COMPARISON.md` | Consolidate AI evaluation benchmarks into one docs/AI_EVALUATION.md |
| `docs/SCOPE_CHALLENGE_VERIFICATION.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/STORAGE_RECOVERY_ADDENDUM.md` | Overlap with active architecture/security docs; fold remaining facts then archive |
| `docs/TESTING_CHECKPOINT.md` | Merge active roadmap/status items into README.md or archive after release |
| `docs/THURSDAY_DEMO_RUNBOOK.md` | Consolidate demo scripts and rehearsal kits into one docs/DEMO_GUIDE.md |
| `docs/VALIDATION_SESSION_KIT.md` | Consolidate demo scripts and rehearsal kits into one docs/DEMO_GUIDE.md |
| `docs/WEBHOOK_CONCURRENCY_REVIEW.md` | Overlap with active architecture/security docs; fold remaining facts then archive |

## 4. Terminal Execution Script (`git mv` — Run Only After Review)

```bash
mkdir -p docs/archive
git mv docs/AGENT_RESPONSE_REVIEW.md docs/archive/AGENT_RESPONSE_REVIEW.md
git mv docs/AG_DASHBOARD_PLAN.md docs/archive/AG_DASHBOARD_PLAN.md
git mv docs/AG_SPONSOR_SETUP.md docs/archive/AG_SPONSOR_SETUP.md
git mv docs/AG_STUDIO_INTEGRATION.md docs/archive/AG_STUDIO_INTEGRATION.md
git mv docs/AG_STUDIO_PRODUCT_REVIEW.md docs/archive/AG_STUDIO_PRODUCT_REVIEW.md
git mv docs/AI_OPTIONAL_CHAT_HANDOFF.md docs/archive/AI_OPTIONAL_CHAT_HANDOFF.md
git mv docs/ANTIGRAVITY_PROGRESS.md docs/archive/ANTIGRAVITY_PROGRESS.md
git mv docs/ANTIGRAVITY_RESUME_PROMPT.md docs/archive/ANTIGRAVITY_RESUME_PROMPT.md
git mv docs/ANTIGRAVITY_REVIEW_SETUP.md docs/archive/ANTIGRAVITY_REVIEW_SETUP.md
git mv docs/ASTROPODS_SETUP.md docs/archive/ASTROPODS_SETUP.md
git mv docs/BRYNTUM_ARIA_REPRODUCTION.md docs/archive/BRYNTUM_ARIA_REPRODUCTION.md
git mv docs/BRYNTUM_BACKEND_CONTRACT.md docs/archive/BRYNTUM_BACKEND_CONTRACT.md
git mv docs/BRYNTUM_EVALUATION_PERMISSION.md docs/archive/BRYNTUM_EVALUATION_PERMISSION.md
git mv docs/BRYNTUM_JUDGE_SETUP.md docs/archive/BRYNTUM_JUDGE_SETUP.md
git mv docs/BRYNTUM_LOCAL_EVALUATION.md docs/archive/BRYNTUM_LOCAL_EVALUATION.md
git mv docs/BRYNTUM_PACKAGE_REVIEW.md docs/archive/BRYNTUM_PACKAGE_REVIEW.md
git mv docs/BRYNTUM_PLAN.md docs/archive/BRYNTUM_PLAN.md
git mv docs/CORE_READINESS_CHECKPOINT.md docs/archive/CORE_READINESS_CHECKPOINT.md
git mv docs/CURRENT_WEBSITE_DESIGN_REVIEW.md docs/archive/CURRENT_WEBSITE_DESIGN_REVIEW.md
git mv docs/ELASTIC_AGENT_INSTRUCTIONS.md docs/archive/ELASTIC_AGENT_INSTRUCTIONS.md
git mv docs/ELASTIC_EXTERNAL_REVIEW.md docs/archive/ELASTIC_EXTERNAL_REVIEW.md
git mv docs/ELASTIC_INTEGRATION.md docs/archive/ELASTIC_INTEGRATION.md
git mv docs/ELASTIC_LIVE_CHECKPOINT.md docs/archive/ELASTIC_LIVE_CHECKPOINT.md
git mv docs/ELASTIC_VERIFICATION.md docs/archive/ELASTIC_VERIFICATION.md
git mv docs/ELASTIC_WEBSITE_REHEARSAL.md docs/archive/ELASTIC_WEBSITE_REHEARSAL.md
git mv docs/FLAGSHIP_AGENT_BRIEF.md docs/archive/FLAGSHIP_AGENT_BRIEF.md
git mv docs/FLAGSHIP_AUDIT_REVIEW.md docs/archive/FLAGSHIP_AUDIT_REVIEW.md
git mv docs/FLAGSHIP_TERMINAL_ASSIGNMENT_ADDENDUM.md docs/archive/FLAGSHIP_TERMINAL_ASSIGNMENT_ADDENDUM.md
git mv docs/FLAGSHIP_WEB_AGENT_FOLLOWUP.md docs/archive/FLAGSHIP_WEB_AGENT_FOLLOWUP.md
git mv docs/FRONTEND_AGENT_A_REVIEW.md docs/archive/FRONTEND_AGENT_A_REVIEW.md
git mv docs/FRONTEND_AGENT_A_REVISION_PROMPT.md docs/archive/FRONTEND_AGENT_A_REVISION_PROMPT.md
git mv docs/FRONTEND_AGENT_A_REVISION_REVIEW.md docs/archive/FRONTEND_AGENT_A_REVISION_REVIEW.md
git mv docs/FRONTEND_AGENT_B_REVIEW.md docs/archive/FRONTEND_AGENT_B_REVIEW.md
git mv docs/FRONTEND_AGENT_B_REVISION_PROMPT.md docs/archive/FRONTEND_AGENT_B_REVISION_PROMPT.md
git mv docs/FRONTEND_DESIGN_PLAN.md docs/archive/FRONTEND_DESIGN_PLAN.md
git mv docs/FRONTEND_DESIGN_RESET.md docs/archive/FRONTEND_DESIGN_RESET.md
git mv docs/FRONTEND_DESIGN_REVIEW.md docs/archive/FRONTEND_DESIGN_REVIEW.md
git mv docs/FRONTEND_MAKEOVER_BRIEF.md docs/archive/FRONTEND_MAKEOVER_BRIEF.md
git mv docs/FRONTEND_REFERENCE_REVIEW.md docs/archive/FRONTEND_REFERENCE_REVIEW.md
git mv docs/FRONTEND_REFINEMENT_REVIEW.md docs/archive/FRONTEND_REFINEMENT_REVIEW.md
git mv docs/FRONTEND_REVISION_PROMPT.md docs/archive/FRONTEND_REVISION_PROMPT.md
git mv docs/FRONTEND_REVISION_REVIEW.md docs/archive/FRONTEND_REVISION_REVIEW.md
git mv docs/HANDOFF.md docs/archive/HANDOFF.md
git mv docs/ISSUE_CHECKPOINTS.md docs/archive/ISSUE_CHECKPOINTS.md
git mv docs/JUDGING_MAINTENANCE.md docs/archive/JUDGING_MAINTENANCE.md
git mv docs/MEGA_HANDOFF.md docs/archive/MEGA_HANDOFF.md
git mv docs/PARALLEL_AGENT_TASKS.md docs/archive/PARALLEL_AGENT_TASKS.md
git mv docs/PROJECT_HANDOFF.md docs/archive/PROJECT_HANDOFF.md
git mv docs/REVIEW_ACTION_PLAN.md docs/archive/REVIEW_ACTION_PLAN.md
git mv docs/SPONSOR_ATTRIBUTION.md docs/archive/SPONSOR_ATTRIBUTION.md
git mv docs/SPONSOR_CHECKPOINTS.md docs/archive/SPONSOR_CHECKPOINTS.md
git mv docs/SPONSOR_CONTRIBUTION_REVIEW.md docs/archive/SPONSOR_CONTRIBUTION_REVIEW.md
git mv docs/SPONSOR_RESOURCES.md docs/archive/SPONSOR_RESOURCES.md
git mv docs/SPONSOR_SECOND_OPINION.md docs/archive/SPONSOR_SECOND_OPINION.md
git mv docs/SPONSOR_SUPPORT_REQUESTS.md docs/archive/SPONSOR_SUPPORT_REQUESTS.md
git mv docs/STUDIO_ACCESSIBILITY_REVIEW.md docs/archive/STUDIO_ACCESSIBILITY_REVIEW.md
git mv docs/STUDIO_AGENT_BRIDGE.md docs/archive/STUDIO_AGENT_BRIDGE.md
git mv docs/STUDIO_AGENT_PREPARATION.md docs/archive/STUDIO_AGENT_PREPARATION.md
git mv docs/STUDIO_AGENT_TRANSPORT.md docs/archive/STUDIO_AGENT_TRANSPORT.md
git mv docs/STUDIO_ALLOWANCE_VISIBILITY.md docs/archive/STUDIO_ALLOWANCE_VISIBILITY.md
git mv docs/STUDIO_EXPORT_REVIEW.md docs/archive/STUDIO_EXPORT_REVIEW.md
git mv docs/STUDIO_REQUEST_ALLOWANCE.md docs/archive/STUDIO_REQUEST_ALLOWANCE.md
git mv docs/SUBMISSION_DRAFT.md docs/archive/SUBMISSION_DRAFT.md
git mv docs/THIRD_PARTY_BRYNTUM_NOTICES.md docs/archive/THIRD_PARTY_BRYNTUM_NOTICES.md
git mv docs/ZAPIER_RESEARCH.md docs/archive/ZAPIER_RESEARCH.md
```
