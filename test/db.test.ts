import { describe, expect, test } from 'bun:test';
import { AppDb } from '../src/db';

describe('AppDb watch lifecycle defaults', () => {
  test('defaults keyword-only watches to searching mode', () => {
    const db = new AppDb(':memory:');

    const watch = db.upsertWatch({
      title: 'Ninja Air Fryer',
      referencePriceCents: 12999,
      priceSource: 'manual',
      sourceUrls: ['https://example.com/product'],
      hibidUrls: [],
      keywords: ['ninja', 'air fryer'],
    });

    expect(watch.mode).toBe('searching');
    expect(watch.postedLotUrl).toBeNull();
    expect(watch.targetLotUrl).toBeNull();
    expect(watch.lastSearchAtMs).toBeNull();
  });

  test('defaults direct HiBid watches to watching mode and seeds lot urls', () => {
    const db = new AppDb(':memory:');
    const lotUrl = 'https://ontario.hibid.com/lot/123456789/demo-lot';

    const watch = db.upsertWatch({
      title: 'Demo Lot',
      referencePriceCents: 49999,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [lotUrl],
      keywords: [],
    });

    expect(watch.mode).toBe('watching');
    expect(watch.postedLotUrl).toBe(lotUrl);
    expect(watch.targetLotUrl).toBe(lotUrl);
    expect(watch.lastSearchAtMs).toBeNull();
  });

  test('can promote a discover bargain into overridden tracking', () => {
    const db = new AppDb(':memory:');
    const lotUrl = 'https://ontario.hibid.com/lot/777/discover-bargain';
    const watch = db.upsertWatch({
      title: 'Milwaukee Drill',
      referencePriceCents: 35000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['milwaukee', 'drill'],
    });

    db.upsertLot({
      lotId: '777',
      title: 'Milwaukee Cordless Drill',
      url: lotUrl,
      currentBidCents: 14000,
      minutesRemaining: 22,
      endAtMs: null,
    });

    const matchId = db.touchMatch({
      watchId: watch.id,
      lotId: '777',
      ratio: 14000 / 35000,
      minutesRemaining: 22,
    });

    db.classifyMatch({
      watchId: watch.id,
      lotId: '777',
      role: 'discover',
      qualifies: true,
      notificationPolicy: 'none',
      selectionReason: 'similar_item_discover_candidate',
    });

    const promoted = db.promoteMatchToPrimary(matchId, false);
    expect(promoted).not.toBeNull();

    const updatedWatch = db.listWatches().find((entry) => entry.id === watch.id);
    if (!updatedWatch) throw new Error('expected updated watch');
    expect(updatedWatch.mode).toBe('watching');
    expect(updatedWatch.targetLotUrl).toBe(lotUrl);

    const dashboard = db.getDashboardState();
    const promotedMatch = dashboard.recentMatches.find((entry) => entry.matchId === matchId);
    if (!promotedMatch) throw new Error('expected promoted match');
    expect(promotedMatch.role).toBe('primary');
    expect(promotedMatch.linkedWatchlist).toBe(false);
    expect(promotedMatch.notificationPolicy).toBe('primary_checkpoints');
  });
});
