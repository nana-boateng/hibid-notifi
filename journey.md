# Journey Log

This file is append-only project memory for the rewrite. It tracks decisions, mistakes, why they happened, how they were fixed, and how each fix improved the system.

## Operating rules

- Append new entries; do not rewrite history.
- For every meaningful implementation decision, add the reason and downstream consequence.
- For every mistake, record:
  - what went wrong,
  - why it happened,
  - how it was fixed,
  - how the fix improved correctness, clarity, or operability.
- If a mistake is discovered before it is fixed, mark it as `Planned` and update the same entry once resolved.

## Decision log

| Date | Decision | Why | Expected improvement | Status |
| --- | --- | --- | --- | --- |
| 2026-04-07 | Keep the existing Bun + SQLite + single-process shell, but rewrite the domain model around a listing lifecycle. | The repo is small enough for a focused domain rewrite, while the current watch-centric model no longer matches the user journey. | Lower migration risk than a platform rewrite, while still aligning the model to the new requirements. | Planned |
| 2026-04-07 | Separate active-target monitoring cadence from recovery-search cadence. | A daily search loop and 15-minute notification ramp are fundamentally different workloads. | Reliable notifications without over-running expensive full search passes. | Planned |
| 2026-04-07 | Make notification delivery checkpoint-based (60/45/30/15) instead of heuristic-based (`initial`, `price_drop`, `time_critical`). | The product requirement is now time-driven, not price-drop-driven. | Simpler reasoning, better idempotence, and behavior that matches the user story exactly. | Planned |
| 2026-04-07 | Add explicit lifecycle defaults for stored watches, even before the full rewrite lands. | The repo already had lifecycle fields in `src/types.ts`, but persistence still behaved like the old model. | Restores compile safety and gives the next rewrite slices a stable base to build on. | Done |
| 2026-04-07 | Make direct-listing intake require a manual reference price for now. | The fastest safe way to avoid circular bargain detection was to stop deriving “reference” values from the auction bid itself. | Keeps the posted-good vs posted-bad branch meaningful while broader fair-value automation is still in progress. | Done |
| 2026-04-07 | Use checkpoint catch-up for notifications. | If scans slip past a checkpoint, the user should still receive the missed stage without duplicate sends. | Makes the 60/45/30/15 ramp resilient to jitter and restarts. | Done |
| 2026-04-07 | Treat repository docs and issue templates as part of the rewrite architecture. | This repo is supposed to explain the rewrite, not just execute it, so project metadata must reinforce the same structure as the code. | Makes README, SPEC, and GitHub planning artifacts reinforce subsystem purpose, rewrite intent, and correction history. | Done |
| 2026-04-07 | Add architecture, rewrite-principles, and PR-template docs as first-class rewrite controls. | The documented-rewrite contract should shape day-to-day changes, not only planning artifacts. | Makes implementation, review, and planning all follow the same explanatory standard. | Done |
| 2026-04-07 | Add an explicit docs index and cross-links between rewrite documents. | A documented rewrite is easier to use when the docs behave like a connected system instead of isolated files. | Makes the repository narrative navigable from README through spec, architecture, principles, and journey history. | Done |
| 2026-04-07 | Surface rewrite docs directly from the running app. | If the rewrite narrative only exists in the repo tree, the dashboard still hides an important part of what this project is. | Makes the app itself link to README, spec, journey, and architecture docs so the documented-rewrite contract is visible in the product surface too. | Done |
| 2026-04-07 | Clarify the rewrite with a focused product Q&A before deeper implementation. | The app still had key ambiguity around failure conditions, watchlist vs tracked listing behavior, discovery scope, and notification semantics. | Produces an implementation-ready requirement artifact with explicit rules for tracked listings, watchlist items, discover-only bargains, and the 5-minute warning guarantee. | Done |
| 2026-04-08 | Treat the interview artifact as the product authority when it is more specific than the earlier v1 docs. | The repo-level spec captured the core listing-driven rewrite, but the interview added sharper rules for deal-lost recovery, discover visibility, and urgency-first target selection. | Keeps implementation aligned with the most explicit user-approved product behavior instead of freezing the earlier narrower summary. | Done |
| 2026-04-08 | Model backup tracked deals and per-intent bargain-threshold overrides inside the existing SQLite runtime. | The interview expanded the product from “one active target” to “main tracked listing + backup tracked listings + discover,” but a full platform rewrite was still unnecessary. | Preserves the simple runtime while giving the scanner explicit roles, notification policies, search-decision evidence, and override-aware deal evaluation. | Done |
| 2026-04-08 | Extend tracked-listing behavior to support backups, per-item thresholds, and explicit search decisions. | The interview defined backup tracked listings, threshold overrides, and explainable ranking, but the rewrite still needed those rules reflected in persistence and the dashboard. | Makes the app capable of showing why a main target was chosen, how backup listings behave, and when a specific listing intent uses a stricter or looser bargain rule. | Done |
| 2026-04-08 | Separate browse-only Discover bargains from tracked listings and expose explicit linked vs overridden promotion. | The interview required Discover to stay manual and browse-only, but the dashboard still mixed tracked lots and discover items until an explicit promotion path existed. | Restores the watchlist vs tracked-listing boundary, keeps Discover honest, and lets users choose whether a promoted bargain remains linked to the watchlist or becomes an override. | Done |
| 2026-04-09 | Split server/scanner/db support code into smaller boundary files and add a single `verify` quality gate plus CI. | The rewrite behavior was already working, but maintainability and repeatable verification were lagging behind the product scope. | Keeps requirements intact while making route behavior testable without live binds, reducing large-file pressure, and making quality checks one command in local dev and CI. | Done |

## Mistake log

| Date | Mistake | Why it happened | Fix | Improvement | Status |
| --- | --- | --- | --- | --- | --- |
| 2026-04-07 | The type model already assumes lifecycle fields like `mode`, `postedLotUrl`, `targetLotUrl`, and `lastSearchAtMs`, but the database layer still returns the old watch shape. | Lifecycle work started in `src/types.ts` before the persistence layer was migrated. | Added watch lifecycle columns/default backfills in SQLite and updated repository mapping plus regression tests in `test/db.test.ts`. | Restored type safety and gave existing watches stable lifecycle defaults for the rewrite. | Fixed |
| 2026-04-07 | The server scheduler references `config.hourlyIntervalMs`, which does not exist on `AppConfig`. | Earlier naming changed from a single hourly scan concept to multiple intervals, but the runtime call site was not updated. | Switched runtime scheduling to `config.scanIntervalMs`, documented `SEARCH_INTERVAL_HOURS`, and added regression coverage in `test/config.test.ts`. | Eliminated compile/runtime drift and established the vocabulary needed for separate watch vs search schedulers. | Fixed |
| 2026-04-07 | The direct listing path can infer a “reference price” from the current auction bid, making the new good/bad decision circular. | The old direct-lot flow optimized for convenience when the product only needed a rough watch record. | Changed direct-lot intake to require a manual reference price, generate keywords from the listing title, and classify the posted lot as `watching` vs `searching` from that independent value. | Makes bargain detection meaningful and unlocks the new posted-good vs posted-bad branching. | Fixed |
| 2026-04-07 | Search cadence exists in config but not as a real scheduled behavior. | The code evolved from an hourly scan and never completed the separation between search cadence and watch cadence. | Split scan behavior into fast active-target polling plus `lastSearchAtMs`-gated recovery search, then promoted discovered bargains into `targetLotUrl`. | Makes daily recovery search real and gives the app a concrete handoff from searching to watching. | Fixed |

## Verification notes

- 2026-04-07: initial planning pass — `bun test` passed.
- 2026-04-07: initial planning pass — `./node_modules/.bin/tsc --noEmit` failed because the current codebase was mid-transition between the old watch model and a new lifecycle model.
- 2026-04-07: issue #1 foundation slice — `bun test` passed after adding config/db regression tests and lifecycle defaults.
- 2026-04-07: issue #1 foundation slice — `./node_modules/.bin/tsc --noEmit` passed after aligning `src/db.ts` and `src/server.ts` with the current config/types model.
- 2026-04-07: direct-listing + scheduler slice — `bun test` passed after replacing scanner heuristics with checkpoint-based notification helpers and recovery-search promotion logic.
- 2026-04-07: direct-listing + scheduler slice — `./node_modules/.bin/tsc --noEmit` passed after updating scanner, server intake flow, and watch lifecycle persistence.
- 2026-04-07: documentation pass — reviewed README, SPEC, and new issue templates to ensure the rewrite charter is reflected in repository-facing docs.
- 2026-04-07: documentation pass — normalized GitHub issue/epic bodies to the same rewrite structure used by local issue templates.
- 2026-04-07: documentation pass — added PR template plus `docs/architecture.md` and `docs/rewrite-principles.md` to make the rewrite contract part of everyday implementation and review.
- 2026-04-07: documentation pass — exposed markdown docs through server routes and added a “Rewrite Docs” section to the UI so the app links back to its own rewrite narrative.
- 2026-04-07: deep interview pass — clarified that missing a good deal means failing to warn at least 5 minutes before expiry, locked MSRP/threshold rules, separated watchlist vs tracked listing, and defined discover-only similar-item bargains.
- 2026-04-08: interview-precedence slice — `bun test` passed after adding urgent-under-5 notification reasoning, urgency-first primary target selection, discover-match persistence, and unit coverage for the new scanner helpers.
- 2026-04-08: interview-precedence slice — `./node_modules/.bin/tsc --noEmit` passed after exposing notification metadata in dashboard types and refreshing the UI copy around tracked deals, watchlist queue, and discover opportunities.
- 2026-04-08: backup-tracking slice — `bun test` passed after extending scanner/db behavior to classify main vs backup tracked listings, persist search decisions, honor per-watch bargain-threshold overrides, and emit backup 15-minute alerts.
- 2026-04-08: backup-tracking slice — `./node_modules/.bin/tsc --noEmit` passed after aligning dashboard types and UI surfaces with search decisions, notification history, and richer match roles.
- 2026-04-08: completion slice — `bun test` passed after adding injected scanner integration tests for promotion, per-item threshold overrides, and deal-lost demotion.
- 2026-04-08: completion slice — `./node_modules/.bin/tsc --noEmit` passed after wiring bargain-threshold overrides plus search-decision and notification observability into the dashboard payload/UI.
- 2026-04-08: discover-promotion slice — `bun test` passed after separating browse-only discover bargains from tracked listings and adding explicit linked vs overridden promotion from Discover.
- 2026-04-08: discover-promotion slice — `./node_modules/.bin/tsc --noEmit` passed after adding the promote-match API path, discover-only rendering, and watch-card tracked-listing summaries.
- 2026-04-09: quality-hardening slice — route-level regression tests passed after extracting server HTTP/input/route helpers and preserving partial-update lifecycle fields.
- 2026-04-09: quality-hardening slice — `bun run verify` passed after extracting scanner policy helpers, DB schema/watch helpers, and adding CI around the consolidated verify command.
- 2026-04-09: quality-hardening slice — repeated verification passed after splitting DB match/dashboard helpers, adding repeated deal-lost/search-interval skip coverage, and rerunning `bun run verify` with 45 passing tests.
- 2026-04-09: quality-hardening slice — product resolver cleanup passed after splitting resolver URL/keyword/type helpers, adding fallback keyword coverage, and reducing `src/product-resolver.ts` to a thin orchestration module.

## Repository rewrite charter

This repository is intentionally being built as a documented rewrite, not just a code dump.

The journal must keep explaining four things:

1. **What the project is trying to become**  
   A listing-driven Ontario HiBid assistant that starts from a posted listing, decides whether it is already a good deal, keeps searching when it is not, promotes better candidates when found, and notifies on a predictable time-based ramp when an active target is worth watching.

2. **Why each subsystem exists**  
   The code should not only say what it does, but why it exists in the rewrite and what system boundary it owns.

3. **What mistakes were made while building it**  
   Design drift, wrong assumptions, incomplete migrations, and misleading shortcuts should be recorded, not hidden.

4. **How those mistakes were corrected**  
   Each correction should explain how the system became safer, clearer, or easier to evolve.

Future journey entries should preserve this framing.

## Subsystem purpose map

These notes describe why the current subsystems exist in the rewrite.

### `src/server.ts`

- Owns the HTTP/API surface and intake workflow.
- Exists so the rewrite has one place where user intent enters the system:
  - add a posted listing,
  - add/update/delete watches,
  - view dashboard state,
  - trigger scans,
  - manage notification settings.
- In the rewrite, this file should keep getting simpler as domain behavior moves behind clearer services.

### `src/db.ts`

- Owns persistence and migration behavior.
- Exists so lifecycle state is restart-safe and explainable after the process exits.
- It is the historical record for:
  - posted listings,
  - active targets,
  - search timing,
  - match state,
  - notification history.

### `src/scanner.ts`

- Owns automation behavior.
- Exists to run the two main loops of the rewrite:
  - recovery search for listings still in `searching`,
  - active target monitoring for listings in `watching`.
- It should remain the place where scheduling consequences are expressed, not where raw persistence shape is invented.

### `src/product-resolver.ts`

- Owns keyword generation and fair-value support from non-auction sources.
- Exists because the rewrite still needs a way to derive useful search language and, later, stronger reference pricing.
- Even when direct-lot intake is primary, this subsystem remains useful for title analysis and future fair-value improvements.

### `src/hibid.ts`

- Owns HiBid scraping and normalization.
- Exists so search/monitor logic can depend on consistent lot objects instead of page-shape details.
- This boundary matters because HiBid page drift should be isolated here instead of leaking through the whole app.

### `src/notify.ts`

- Owns outbound notification delivery.
- Exists to keep transport concerns separate from deal and lifecycle decisions.
- The rewrite goal is that scanner/domain code decides **when** to notify, while this module decides **how** to send safely.

### `public/*`

- Owns the operator-facing dashboard and listing entry workflow.
- Exists so a single user can understand:
  - what was posted,
  - what is actively being watched,
  - whether the system is still searching,
  - what was notified and why.

### `test/*`

- Owns rewrite proof.
- Exists to lock down intent, not only implementation details.
- Tests should increasingly tell the story of the rewrite:
  - classification,
  - search cadence,
  - candidate promotion,
  - checkpoint notifications,
  - lifecycle transitions.

## Documentation rule for future entries

When adding a major implementation entry, include:

- **Target** — what part of the rewrite this change moved forward
- **Why this subsystem changed** — what boundary/responsibility was clarified
- **Mistake or risk** — what was wrong, incomplete, or dangerous
- **Correction** — what changed
- **Improvement** — why the system is better after the fix
