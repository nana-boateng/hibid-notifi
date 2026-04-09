# HiBid Bargain Radar

HiBid Bargain Radar is being built as a **documented rewrite**.

This repository is not just meant to hold working code. It is meant to explain:

- what the product is trying to become,
- why each subsystem exists,
- what mistakes were made during the rewrite,
- and how those mistakes were corrected.

If you want the running rewrite narrative, read `journey.md`.

## Documentation map

- [`SPEC.md`](./SPEC.md) — target behavior
- [`journey.md`](./journey.md) — rewrite history, mistakes, and fixes
- [`docs/README.md`](./docs/README.md) — documentation index
- [`docs/architecture.md`](./docs/architecture.md) — subsystem architecture and data flow
- [`docs/rewrite-principles.md`](./docs/rewrite-principles.md) — rewrite operating principles

## What this project is trying to become

A single-user Ontario HiBid assistant that starts from a **posted listing**, not a generic product watch.

Target behavior:

1. User posts a HiBid listing and provides an independent reference price.
2. App decides whether the posted listing is already a good deal.
3. If it is good, the app watches that listing directly.
4. If it is not good, the app generates keywords from the listing title, matches by brand/model or title similarity, and searches Ontario HiBid at least once per day until a better deal is found.
5. When one or more better deals are found, the app promotes one main tracked target, keeps qualifying backups tracked, and surfaces discover bargains separately as browse-only opportunities until the user explicitly promotes them.
6. The app sends notifications when the active target reaches:
   - 60 minutes remaining,
   - 45 minutes remaining,
   - 30 minutes remaining,
   - 15 minutes remaining.
7. Additional same-product qualifying listings remain tracked as backups and can send a single 15-minute backup alert.
8. If a tracked target stops qualifying as a bargain, the app sends a deal-lost alert and returns that intent to the search queue.
9. Thresholds support both a global default and per-item overrides.
10. Manual promotion from Discover supports both linked tracking and overridden tracking behavior.

## Why the rewrite exists

The earlier codebase shape was product-watch-centric and heuristic-heavy.

The rewrite is moving the system toward:

- an explicit listing lifecycle,
- clear separation between search cadence and watch cadence,
- predictable checkpoint-based notifications,
- persistence that explains why the system is searching, watching, discovering, or notifying.

## Current subsystem map

### `src/server.ts`
- HTTP entry point
- intake and dashboard API surface
- should express user intent clearly and keep orchestration thin

### `src/db.ts`
- SQLite migrations and persistence boundary
- stores lifecycle state, search timing, matches, and notification history

### `src/scanner.ts`
- automation engine
- runs recovery search for `searching` items
- monitors active targets for `watching` items

### `src/hibid.ts`
- HiBid scraping + normalization boundary
- isolates page-shape changes from the rest of the app

### `src/product-resolver.ts`
- keyword generation and future fair-value support
- still useful even though direct-lot intake is now primary

### `src/notify.ts`
- outbound notification transport
- separates delivery mechanics from deal/lifecycle decisions

### `public/*`
- operator dashboard and intake UI
- should show what is actively tracked, what is still searching in the watchlist queue, what was discovered, and what was notified

### `test/*`
- rewrite proof
- should increasingly describe lifecycle behavior, not only isolated helpers

## Current rewrite principles

- Model the user journey explicitly.
- Prefer explanation over hidden magic.
- Persist enough state to explain behavior after restart.
- Record mistakes instead of burying them.
- Keep the runtime simple unless complexity is proven necessary.

## Run

```bash
bun install
bun run dev
```

Open `http://localhost:3000`.

Default bind address is `127.0.0.1`.

Quality gate:

```bash
bun run verify
```

## Environment

Copy `.env.example` to `.env`.

Important settings:

- `SCAN_INTERVAL_MINUTES` — active watch polling cadence
- `SEARCH_INTERVAL_HOURS` — recovery search cadence
- `BARGAIN_THRESHOLD` — good-deal threshold
- `MAX_ENDING_MINUTES` — active notification window

Per-item bargain-threshold overrides are supported from the UI and API; leaving them blank uses the global default.

## API overview

- `GET /api/dashboard` — watches, recent matches, recent search decisions, recent notifications, defaults, latest run, ntfy settings
- `POST /api/analyze-urls` — resolve retailer product pages into title/reference-price/keyword suggestions
- `POST /api/watches` — add a search-oriented watch using source URLs + keywords
- `PATCH /api/watches/:id` — update title, active, keywords, or reference price
- `DELETE /api/watches/:id` — remove watch
- `POST /api/watches/direct-lot` — add a posted HiBid listing with a manual reference price and optional per-item threshold override
- `POST /api/matches/:id/promote` — manually promote a qualifying Discover bargain into linked or overridden tracking
- `GET /api/settings/ntfy` / `PUT /api/settings/ntfy` — ntfy config
- `POST /api/run-now` — trigger scan immediately

## Rewrite documentation contract

When changing this repository:

- update `journey.md` for major decisions and fixes,
- keep `README.md` aligned with what the app is becoming,
- keep `SPEC.md` aligned with intended behavior,
- keep the docs index and architecture/principles docs aligned when boundaries or process expectations change,
- prefer code that explains subsystem purpose through boundaries and naming.
