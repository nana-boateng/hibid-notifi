# Architecture Overview

## Purpose

This document explains the intended architecture of the rewrite.

It exists to answer:

- what the major subsystems are,
- why each one exists,
- what data and control flow between them,
- and what boundaries should stay stable as the rewrite continues.

For project framing, see [`../README.md`](../README.md).  
For target product behavior, see [`../SPEC.md`](../SPEC.md).  
For rewrite history, mistakes, and corrections, see [`../journey.md`](../journey.md).  
For rewrite operating rules, see [`rewrite-principles.md`](./rewrite-principles.md).

## System intent

The system is evolving into a listing-driven Ontario HiBid assistant with two core behaviors:

1. **Classify and watch a posted listing** when it is already a good deal.
2. **Keep searching until a better listing is found** when the posted listing is not yet a good deal.

Once there is an active target worth watching, the system notifies the user on a time-based ramp.

## Architectural style

Current intended style:

- single Bun process
- SQLite persistence
- in-process scheduling/automation
- explicit subsystem boundaries
- repository-level documentation as part of the architecture

The goal is not maximum abstraction.  
The goal is a system that is:

- understandable,
- restart-safe,
- testable,
- and able to explain its own behavior.

## Major subsystems

### 1. API / Server

**Current home:** `src/server.ts`

**Why it exists**

- accepts user intent
- exposes dashboard state
- allows manual triggering and settings changes

**Boundary**

The server should orchestrate requests, not hide business rules in route handlers.

**Should know**

- request validation
- response shaping
- which service/module to call

**Should not own**

- deal evaluation rules
- search ranking rules
- notification timing policy

### 2. Persistence

**Current home:** `src/db.ts`

**Why it exists**

- stores lifecycle state across restarts
- preserves evidence for search, matching, and notifications
- owns schema migration behavior

**Boundary**

Persistence should store domain state and evidence, not invent domain meaning ad hoc.

**Examples of persisted meaning**

- posted listing
- active target
- lifecycle mode
- last search time
- match history
- notification checkpoint history

### 3. Automation / Scanner

**Current home:** `src/scanner.ts`

**Why it exists**

- runs the recovery search loop
- runs the active target monitoring loop
- applies lifecycle transitions
- triggers notification checkpoints

**Boundary**

This is where time-based automation lives.

It should decide:

- when search is due
- when a candidate should be promoted
- when a notification checkpoint is due

It should not be responsible for raw HTML parsing or HTTP route policy.

### 4. HiBid Scraping

**Current home:** `src/hibid.ts`

**Why it exists**

- turns HiBid pages into normalized lot data
- isolates page-structure drift from the rest of the app

**Boundary**

This module should hide page/query details and expose stable lot objects.

### 5. Product / Keyword Support

**Current home:** `src/product-resolver.ts`

**Why it exists**

- derives useful keywords from titles and external product pages
- supports current and future fair-value workflows

**Boundary**

This subsystem should help the domain reason about search language and pricing inputs, without taking over listing lifecycle control.

### 6. Notifications

**Current home:** `src/notify.ts`

**Why it exists**

- sends outbound notifications
- isolates transport details from timing/business rules

**Boundary**

Domain logic decides **when** a notification should happen.  
Notification transport decides **how** it gets delivered safely.

### 7. Frontend / Dashboard

**Current home:** `public/*`

**Why it exists**

- lets the user submit listings
- shows whether the system is searching or watching
- exposes enough state to explain system behavior

**Boundary**

The UI should make lifecycle state visible, not hide it behind ambiguous labels.

## Core data flow

### A. Posted listing flow

1. User submits a HiBid listing and reference price.
2. Server validates input.
3. Scraper resolves lot details if available.
4. Keyword support derives search keywords from the title.
5. Persistence stores the listing intent and lifecycle state.
6. Automation later decides whether the item stays in `searching` or moves to `watching`.

### B. Recovery search flow

1. Automation selects items currently in `searching`.
2. Search runs against Ontario HiBid.
3. Candidate lots are normalized.
4. Good candidates are ranked.
5. Best candidate becomes the main active target; other qualifying candidates can remain backup tracked listings.
6. Broader discover bargains stay in a separate browse-only lane until the user explicitly promotes them as linked or overridden tracking.
7. Persistence records the transition, search timing, and the reason the main target was chosen.

### C. Notification flow

1. Automation checks active watched targets.
2. If a checkpoint is due, it verifies what was already sent.
3. Backup tracked listings may emit a single 15-minute backup alert.
4. Notification transport sends the message.
5. Persistence records the checkpoint event.
6. Dashboard can later explain what happened.

## Stable boundaries to protect

As the rewrite continues, preserve these separations:

- scraping vs lifecycle logic
- transport vs notification policy
- persistence vs route handling
- product/title analysis vs auction workflow
- target behavior docs vs implementation history docs

## Documentation as architecture

In this repo, documentation is part of the architecture.

That means:

- `README.md` explains what the project is becoming
- `SPEC.md` explains intended behavior
- `journey.md` explains mistakes, decisions, and corrections
- issue/epic/PR templates reinforce the same rewrite contract

If those drift apart, the architecture is drifting too.

## Related docs

- [`README.md`](../README.md)
- [`SPEC.md`](../SPEC.md)
- [`journey.md`](../journey.md)
- [`rewrite-principles.md`](./rewrite-principles.md)
- [`README.md` in docs/](./README.md)
