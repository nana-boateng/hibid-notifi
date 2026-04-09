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

  test('respects explicit searching lifecycle overrides for direct-lot intake', () => {
    const db = new AppDb(':memory:');
    const lotUrl = 'https://ontario.hibid.com/lot/555555/demo-lot';

    const watch = db.upsertWatch({
      title: 'Posted But Not Yet Bargain',
      referencePriceCents: 49999,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [lotUrl],
      keywords: ['posted', 'lot'],
      mode: 'searching',
      postedLotUrl: lotUrl,
      targetLotUrl: null,
      lastSearchAtMs: 12345,
    });

    expect(watch.mode).toBe('searching');
    expect(watch.postedLotUrl).toBe(lotUrl);
    expect(watch.targetLotUrl).toBeNull();
    expect(watch.lastSearchAtMs).toBe(12345);
  });

  test('replaces related urls and keywords on watch update instead of appending', () => {
    const db = new AppDb(':memory:');
    const existing = db.upsertWatch({
      title: 'Shop Vac',
      referencePriceCents: 15000,
      priceSource: 'manual',
      sourceUrls: ['https://example.com/original'],
      hibidUrls: ['https://ontario.hibid.com/lot/111/original'],
      keywords: ['shop', 'vac'],
      mode: 'searching',
      postedLotUrl: 'https://ontario.hibid.com/lot/111/original',
      targetLotUrl: null,
      lastSearchAtMs: 888,
    });

    const updated = db.upsertWatch({
      id: existing.id,
      title: 'Shop Vac Updated',
      referencePriceCents: existing.referencePriceCents,
      priceSource: existing.priceSource,
      sourceUrls: ['https://example.com/replaced'],
      hibidUrls: ['https://ontario.hibid.com/lot/222/replaced'],
      keywords: ['replacement'],
      mode: existing.mode,
      postedLotUrl: existing.postedLotUrl,
      targetLotUrl: existing.targetLotUrl,
      lastSearchAtMs: existing.lastSearchAtMs,
      active: existing.active,
    });

    expect(updated.sourceUrls).toEqual(['https://example.com/replaced']);
    expect(updated.hibidUrls).toEqual(['https://ontario.hibid.com/lot/222/replaced']);
    expect(updated.keywords).toEqual(['replacement']);
  });

  test('promotes one qualifying discover match to primary and demotes others to secondary', () => {
    const db = new AppDb(':memory:');
    const watch = db.upsertWatch({
      title: 'Cordless Drill',
      referencePriceCents: 30000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['drill'],
    });

    db.upsertLot({
      lotId: 'primary-lot',
      title: 'Cordless Drill Kit',
      url: 'https://ontario.hibid.com/lot/900/primary',
      currentBidCents: 10000,
      minutesRemaining: 15,
      endAtMs: null,
    });
    db.upsertLot({
      lotId: 'secondary-lot',
      title: 'Cordless Drill Bare Tool',
      url: 'https://ontario.hibid.com/lot/901/secondary',
      currentBidCents: 12000,
      minutesRemaining: 18,
      endAtMs: null,
    });

    const primaryMatchId = db.touchMatch({
      watchId: watch.id,
      lotId: 'primary-lot',
      ratio: 10000 / 30000,
      minutesRemaining: 15,
    });
    db.classifyMatch({
      watchId: watch.id,
      lotId: 'primary-lot',
      role: 'discover',
      qualifies: true,
      notificationPolicy: 'none',
      selectionReason: 'similar_item_discover_candidate',
    });

    db.touchMatch({
      watchId: watch.id,
      lotId: 'secondary-lot',
      ratio: 12000 / 30000,
      minutesRemaining: 18,
    });
    db.classifyMatch({
      watchId: watch.id,
      lotId: 'secondary-lot',
      role: 'discover',
      qualifies: true,
      notificationPolicy: 'none',
      selectionReason: 'similar_item_discover_candidate',
    });

    db.promoteMatchToPrimary(primaryMatchId, true);

    const dashboard = db.getDashboardState();
    const primary = dashboard.recentMatches.find((entry) => entry.lotUrl.endsWith('/primary'));
    const secondary = dashboard.recentMatches.find((entry) => entry.lotUrl.endsWith('/secondary'));

    if (!primary || !secondary) throw new Error('expected promoted matches');
    expect(primary.role).toBe('primary');
    expect(primary.notificationPolicy).toBe('primary_checkpoints');
    expect(secondary.role).toBe('secondary');
    expect(secondary.notificationPolicy).toBe('secondary_final');
  });

  test('returns notification reasons in chronological order', () => {
    const db = new AppDb(':memory:');
    const watch = db.upsertWatch({
      title: 'Table Saw',
      referencePriceCents: 50000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['saw'],
    });

    db.upsertLot({
      lotId: 'chronology',
      title: 'Table Saw',
      url: 'https://ontario.hibid.com/lot/902/chronology',
      currentBidCents: 15000,
      minutesRemaining: 40,
      endAtMs: null,
    });

    const matchId = db.touchMatch({
      watchId: watch.id,
      lotId: 'chronology',
      ratio: 15000 / 50000,
      minutesRemaining: 40,
    });

    db.recordNotification(matchId, 'checkpoint_60', 15000);
    db.recordNotification(matchId, 'checkpoint_45', 16000);

    expect(db.listNotificationReasons(matchId)).toEqual(['checkpoint_60', 'checkpoint_45']);

    const dashboardMatch = db.getDashboardState().recentMatches.find((entry) => entry.matchId === matchId);
    if (!dashboardMatch) throw new Error('expected dashboard match');
    expect(dashboardMatch.notificationReasons).toEqual(['checkpoint_60', 'checkpoint_45']);
  });
});
