import type { WatchMode, WatchProduct } from './types';

export interface RawWatchRow {
  id: number;
  title: string;
  reference_price_cents: number;
  price_source: 'auto' | 'manual';
  bargain_threshold: number | null;
  mode: WatchMode | null;
  active: number;
  created_at_ms: number;
  updated_at_ms: number;
  posted_lot_url: string | null;
  target_lot_url: string | null;
  last_search_at_ms: number | null;
}

export interface UpsertWatchInput {
  id?: number;
  title: string;
  referencePriceCents: number;
  priceSource: 'auto' | 'manual';
  sourceUrls: string[];
  hibidUrls: string[];
  keywords: string[];
  bargainThreshold?: number | null;
  mode?: WatchMode;
  postedLotUrl?: string | null;
  targetLotUrl?: string | null;
  lastSearchAtMs?: number | null;
  active?: boolean;
}

function defaultWatchMode(hibidUrls: string[]): WatchMode {
  return hibidUrls.length > 0 ? 'watching' : 'searching';
}

export function deriveWatchLifecycle(input: UpsertWatchInput): {
  mode: WatchMode;
  postedLotUrl: string | null;
  targetLotUrl: string | null;
  lastSearchAtMs: number | null;
} {
  const firstHibidUrl = input.hibidUrls[0] ?? null;
  const hasPostedLotUrl = 'postedLotUrl' in input;
  const hasTargetLotUrl = 'targetLotUrl' in input;
  const hasLastSearchAtMs = 'lastSearchAtMs' in input;

  return {
    mode: input.mode ?? defaultWatchMode(input.hibidUrls),
    postedLotUrl: hasPostedLotUrl ? input.postedLotUrl ?? null : firstHibidUrl,
    targetLotUrl: hasTargetLotUrl ? input.targetLotUrl ?? null : firstHibidUrl,
    lastSearchAtMs: hasLastSearchAtMs ? input.lastSearchAtMs ?? null : null,
  };
}

export function mapWatchRow(input: {
  row: RawWatchRow;
  keywords: string[];
  sourceUrls: string[];
  hibidUrls: string[];
}): WatchProduct {
  const mode = input.row.mode ?? defaultWatchMode(input.hibidUrls);
  const postedLotUrl = input.row.posted_lot_url ?? input.hibidUrls[0] ?? null;

  return {
    id: input.row.id,
    title: input.row.title,
    referencePriceCents: input.row.reference_price_cents,
    priceSource: input.row.price_source,
    bargainThreshold: input.row.bargain_threshold,
    mode,
    active: input.row.active === 1,
    createdAtMs: input.row.created_at_ms,
    updatedAtMs: input.row.updated_at_ms,
    sourceUrls: input.sourceUrls,
    hibidUrls: input.hibidUrls,
    keywords: input.keywords,
    postedLotUrl,
    targetLotUrl: input.row.target_lot_url ?? (mode === 'watching' ? postedLotUrl : null),
    lastSearchAtMs: input.row.last_search_at_ms,
  };
}
