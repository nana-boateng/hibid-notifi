# HiBid Bargain Radar Spec

## Spec intent

This spec describes the **target behavior of the rewrite**, not just the current implementation.

It should answer:

- what the system is supposed to do,
- why the major subsystems exist,
- what state transitions the product must support,
- what behavior is mandatory even if the implementation is still catching up.

For project framing, see `README.md`.  
For implementation history and mistakes, see `journey.md`.  
For subsystem boundaries, see `docs/architecture.md`.  
For rewrite operating rules, see `docs/rewrite-principles.md`.

## Product goal

Build a single-user Ontario HiBid assistant that starts from a posted listing and keeps working until the user has a good auction target worth watching.

## Primary user story

> I post a HiBid listing.  
> If it is already a good deal, watch it for me.  
> If it is not a good deal yet, search Ontario HiBid daily until a better one appears.  
> Once there is a good target, notify me at one hour remaining and then every 15 minutes.  
> If the active deal stops being a bargain, tell me and put it back into search.

## Core domain model

### Listing intent

Represents the user’s intent to pursue a deal around a posted listing.

It exists so the system can keep a stable identity for:

- the original posted listing,
- the independent reference value,
- generated keywords,
- lifecycle state,
- active target selection history.

### Posted listing

The listing the user originally submitted.

It exists because the rewrite begins from a real auction listing, not from an abstract product concept.

### Active target

The listing currently being watched for notifications.

It exists because the active watched listing may differ from the originally posted listing after recovery search promotes a better candidate.

### Discover opportunities

Additional qualifying listings associated with the same listing intent.

They exist so the dashboard can surface good alternatives even when only one listing is the main tracked target.

### Recovery search

The daily Ontario HiBid search process used when the posted listing is not yet a good deal.

It exists to automate the “keep hunting until a good one is found” behavior.

### Notification checkpoints

Persisted delivery checkpoints tied to the active target.

They exist to make the notification ramp explicit, restart-safe, and deduplicated.

## Required lifecycle states

Minimum lifecycle states for the rewrite:

- `searching`
- `watching`

Likely future expansion:

- `closed`
- `paused`
- `archived`

## Core flow

1. User submits a HiBid listing.
2. User provides an independent reference price.
3. System scrapes or accepts the listing title.
4. System generates keywords from the title.
5. System classifies the posted listing:
   - **good deal** -> enter `watching`
   - **not good deal** -> enter `searching`
6. If in `searching`, system runs Ontario HiBid recovery search at least once per configured search interval.
7. If a qualifying candidate is found, system promotes it into the active target and enters or remains in `watching`.
8. Additional qualifying candidates remain visible as backup tracked listings, while broader discover bargains stay browse-only until manual promotion.
9. While in `watching`, system polls often enough to support checkpoint notifications.
10. System sends notifications at defined checkpoints without duplicates.
11. If the active target stops qualifying as a good deal, the system sends a deal-lost alert and returns to `searching`.

## Deal classification rules

A listing is a good deal when:

`currentBid / referencePrice < bargainThreshold`

Constraints:

- reference price must be independent of the auction bid
- current-bid-derived reference values are not acceptable for primary classification
- classification must be stable enough to persist and explain later

## Search behavior

When a listing is in `searching`:

- search Ontario HiBid only
- use generated keywords from the posted listing title
- prefer brand + model matches when both titles expose a model number
- fall back to title-similarity matching when a model number is missing
- run at least once per configured search interval
- persist:
  - last search time,
  - candidate results,
  - promotion decisions when applicable

## Candidate promotion behavior

When multiple good candidates are found:

- rank them deterministically
- choose one main active target
- keep additional qualifying listings tracked as backups
- keep discover bargains separate from tracked listings and require explicit promotion before they become tracked
- persist why the main target was chosen

At minimum, ranking should consider:

- remaining time / urgency fitness
- bargain ratio
- title relevance/confidence

Threshold evaluation should support:

- a global default bargain threshold
- per-listing-intent overrides when the user wants a stricter or looser standard
- explicit linked vs overridden promotion behavior when the user promotes a discover bargain into tracking

## Notification behavior

When a listing is in `watching` and still qualifies as a good deal:

- notify at 60 minutes remaining
- notify at 45 minutes remaining
- notify at 30 minutes remaining
- notify at 15 minutes remaining

Required properties:

- deduplicated across repeated scans
- resilient to restart
- capable of checkpoint catch-up if a scan crosses a threshold late
- if the deal is first discovered with under 5 minutes left, still emit a useful last-minute alert
- if the deal stops qualifying, emit a deal-lost alert exactly once before returning to search
- secondary tracked listings may emit a single 15-minute backup alert with links to sibling tracked listings

## Runtime shape

One Bun process:

- `Bun.serve` for HTTP/UI/API
- in-process automation loop(s)
- SQLite persistence via `bun:sqlite`

## Subsystem responsibilities

### API/server
- accept user intent
- expose current system state
- avoid hiding lifecycle rules in route handlers

### persistence
- store lifecycle and evidence
- support restart-safe automation
- preserve enough history to explain behavior

### scanner/automation
- run search cadence
- run watch cadence
- transition lifecycle state
- trigger notification checkpoints

### scraping
- convert HiBid pages into normalized lot records

### notifications
- deliver outbound messages safely
- remain separate from domain timing rules

### frontend
- show posted listing vs active target clearly
- show whether the system is searching or watching
- show discover opportunities separately from the main tracked target
- show enough timing/history to debug behavior

## Non-goals for this rewrite stage

- multi-user support
- distributed worker architecture
- highly sophisticated pricing intelligence
- broad marketplace aggregation beyond current source boundaries

## Documentation requirements

Any major change to behavior should update:

- `SPEC.md` for target behavior,
- `README.md` for project framing,
- `docs/architecture.md` when subsystem boundaries or data flow expectations change,
- `docs/rewrite-principles.md` when rewrite operating rules change,
- `journey.md` for decisions, mistakes, and fixes.
