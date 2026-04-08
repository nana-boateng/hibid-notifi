# Rewrite Principles

## Purpose

These principles define how this repository should be rewritten.

Related docs:

- [`../README.md`](../README.md)
- [`../SPEC.md`](../SPEC.md)
- [`../journey.md`](../journey.md)
- [`architecture.md`](./architecture.md)
- [`README.md` in docs/](./README.md)

They are not generic style advice.  
They exist to keep the rewrite:

- explainable,
- historically honest,
- architecturally coherent,
- and safer to continue.

## Principle 1: Explain the target state

Each meaningful change should help future readers understand what the project is trying to become.

Good signs:

- code boundaries match product behavior
- docs describe intended direction, not only current implementation
- issues/PRs talk about target shape, not only local edits

## Principle 2: Preserve subsystem purpose

Each subsystem should have a clear reason to exist.

When changing code, ask:

- why does this module exist?
- is this change clarifying that boundary or blurring it?

Prefer changes that make subsystem purpose more obvious.

## Principle 3: Record mistakes honestly

This rewrite should not pretend it was linear.

If something was wrong:

- record the mistake,
- explain why it happened,
- explain what was changed,
- explain why the system is better now.

That belongs in `journey.md`.

## Principle 4: Prefer correction over concealment

Do not paper over drift with more drift.

If a type, schema, scheduler, or workflow disagrees with the intended model:

- fix the disagreement directly when practical,
- or document it clearly as unresolved.

## Principle 5: Keep behavior testable

A rewrite is only trustworthy if its behavior can be proven.

Prefer:

- explicit states,
- deterministic ranking rules,
- persisted evidence,
- checkpoint-based behavior,
- tests that describe domain intent.

## Principle 6: Keep history attached to architecture

Docs are not optional commentary in this repository.

The rewrite contract is spread across:

- `README.md`
- `SPEC.md`
- `journey.md`
- GitHub issues/epics
- PR descriptions

If the code changes but those do not, the rewrite is incomplete.

## Principle 7: Make the system explain itself after restart

A user should be able to inspect the app later and understand:

- what listing was posted,
- what listing is currently being watched,
- whether the system is searching or watching,
- what notifications were sent,
- and why transitions happened.

This is why persistence and visible state matter so much.

## Principle 8: Separate timing policy from delivery mechanics

Notification logic should say **when** something is due.  
Transport code should say **how** it is sent.

Do not bury timing rules inside delivery details.

## Principle 9: Separate scraping details from domain decisions

HiBid page structure is unstable.  
Lifecycle rules should not depend directly on DOM/query details.

Keep page-shape fragility isolated in the scraping layer.

## Principle 10: Prefer simple runtime, explicit model

The rewrite should not reach for distributed complexity before the domain is clear.

Prefer:

- one process
- explicit state
- small clear services
- migration-safe persistence

Complexity should be earned by evidence, not by habit.

## Working checklist for future changes

Before calling a rewrite slice done, check:

- [ ] Does this help explain what the project is becoming?
- [ ] Did subsystem boundaries get clearer?
- [ ] If a mistake was found, was it recorded in `journey.md`?
- [ ] Were target-behavior docs updated if behavior changed?
- [ ] Is the result verifiable?
