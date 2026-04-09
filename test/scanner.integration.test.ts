import { describe, expect, test } from 'bun:test';
import type { AppConfig } from '../src/config';
import { AppDb } from '../src/db';
import { ScanService } from '../src/scanner';
import type { HibidLot } from '../src/types';

const config: AppConfig = {
  host: '127.0.0.1',
  port: 3000,
  dbPath: ':memory:',
  hibidBaseUrl: 'https://ontario.hibid.com/lots',
  scrapeTimeoutMs: 1000,
  scanIntervalMs: 5 * 60 * 1000,
  searchIntervalMs: 24 * 60 * 60 * 1000,
  bargainThreshold: 0.7,
  maxEndingMinutes: 60,
  bigTicketMinCents: 10000,
};

describe('ScanService integration', () => {
  test('promotes the most urgent qualifying candidate and records search evidence', async () => {
    const db = new AppDb(':memory:');
    db.upsertWatch({
      title: 'Nintendo Switch OLED',
      referencePriceCents: 45000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['nintendo', 'switch'],
    });

    const searchLots: HibidLot[] = [
      {
        lotId: 'later-better-discount',
        title: 'Nintendo Switch OLED bundle',
        url: 'https://ontario.hibid.com/lot/111/later-better-discount',
        currentBidCents: 14000,
        minutesRemaining: 40,
        endAtMs: null,
      },
      {
        lotId: 'earlier-main-target',
        title: 'Nintendo Switch OLED console',
        url: 'https://ontario.hibid.com/lot/222/earlier-main-target',
        currentBidCents: 18000,
        minutesRemaining: 12,
        endAtMs: null,
      },
    ];
    const earlierMainTarget = searchLots[1];
    if (!earlierMainTarget) throw new Error('expected primary candidate fixture');

    const service = new ScanService(db, config, {
      scrapeLotsByDirectUrls: async () => [],
      scrapeLotsByKeywords: async () => searchLots,
      sendNotification: async () => undefined,
    });

    await service.runScan();

    const [watch] = db.listWatches();
    if (!watch) throw new Error('expected watch to exist');
    expect(watch.mode).toBe('watching');
    expect(watch.targetLotUrl).toBe(earlierMainTarget.url);

    const dashboard = db.getDashboardState();
    expect(dashboard.recentMatches).toHaveLength(2);
    const firstDecision = dashboard.recentSearchDecisions[0];
    if (!firstDecision) throw new Error('expected a recorded search decision');
    expect(firstDecision).toMatchObject({
      watchTitle: 'Nintendo Switch OLED',
      candidateCount: 2,
      promotedLotUrl: earlierMainTarget.url,
      decisionReason: 'promoted_primary_target_by_lowest_minutes_then_discount',
    });
  });

  test('uses a per-watch bargain threshold override instead of the global default', async () => {
    const db = new AppDb(':memory:');
    db.upsertWatch({
      title: 'Dyson Vacuum',
      referencePriceCents: 50000,
      priceSource: 'manual',
      bargainThreshold: 0.5,
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['dyson', 'vacuum'],
    });

    const service = new ScanService(db, config, {
      scrapeLotsByDirectUrls: async () => [],
      scrapeLotsByKeywords: async () => [
        {
          lotId: 'dyson-too-expensive-for-override',
          title: 'Dyson Vacuum',
          url: 'https://ontario.hibid.com/lot/333/dyson-too-expensive',
          currentBidCents: 28000,
          minutesRemaining: 20,
          endAtMs: null,
        },
      ],
      sendNotification: async () => undefined,
    });

    await service.runScan();

    const [watch] = db.listWatches();
    if (!watch) throw new Error('expected watch to exist');
    expect(watch.mode).toBe('searching');

    const dashboard = db.getDashboardState();
    const firstDecision = dashboard.recentSearchDecisions[0];
    if (!firstDecision) throw new Error('expected a recorded search decision');
    expect(firstDecision).toMatchObject({
      candidateCount: 0,
      decisionReason: 'matching_candidates_found_but_none_qualified',
    });
  });

  test('keeps broader similar-item bargains browse-only until manually promoted', async () => {
    const db = new AppDb(':memory:');
    db.upsertWatch({
      title: 'Dyson V15 Detect',
      referencePriceCents: 90000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['dyson', 'vacuum', 'cordless'],
    });

    const service = new ScanService(db, config, {
      scrapeLotsByDirectUrls: async () => [],
      scrapeLotsByKeywords: async () => [
        {
          lotId: 'discover-only-bargain',
          title: 'Dyson cordless stick vacuum',
          url: 'https://ontario.hibid.com/lot/555/discover-only-bargain',
          currentBidCents: 24000,
          minutesRemaining: 25,
          endAtMs: null,
        },
      ],
      sendNotification: async () => undefined,
    });

    await service.runScan();

    const [watch] = db.listWatches();
    if (!watch) throw new Error('expected watch to exist');
    expect(watch.mode).toBe('searching');

    const dashboard = db.getDashboardState();
    const discoverMatch = dashboard.recentMatches[0];
    if (!discoverMatch) throw new Error('expected a discover match');
    expect(discoverMatch.role).toBe('discover');
    expect(discoverMatch.qualifies).toBe(true);
    expect(discoverMatch.notificationPolicy).toBe('none');

    const firstDecision = dashboard.recentSearchDecisions[0];
    if (!firstDecision) throw new Error('expected a recorded search decision');
    expect(firstDecision).toMatchObject({
      candidateCount: 1,
      decisionReason: 'discover_candidates_found_waiting_for_manual_promotion',
    });
  });

  test('sends a deal-lost notification and demotes the watch back to searching', async () => {
    const db = new AppDb(':memory:');
    const lotUrl = 'https://ontario.hibid.com/lot/444/demo-target';
    db.upsertWatch({
      title: 'Makita Drill',
      referencePriceCents: 30000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [lotUrl],
      keywords: ['makita', 'drill'],
    });

    const notifications: Array<{ title: string; message: string }> = [];
    const service = new ScanService(db, config, {
      scrapeLotsByKeywords: async () => [],
      scrapeLotsByDirectUrls: async () => [
        {
          lotId: '444',
          title: 'Makita Drill',
          url: lotUrl,
          currentBidCents: 26000,
          minutesRemaining: 18,
          endAtMs: null,
        },
      ],
      sendNotification: async (input) => {
        notifications.push({ title: input.title, message: input.message });
      },
    });

    await service.runScan();

    const [watch] = db.listWatches();
    if (!watch) throw new Error('expected watch to exist');
    expect(watch.mode).toBe('searching');
    expect(watch.targetLotUrl).toBeNull();
    expect(watch.lastSearchAtMs).toBeNull();

    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.title).toBe('HiBid deal lost');

    const dashboard = db.getDashboardState();
    const firstNotification = dashboard.recentNotifications[0];
    if (!firstNotification) throw new Error('expected a recorded notification');
    expect(firstNotification).toMatchObject({
      watchTitle: 'Makita Drill',
      reason: 'deal_lost',
    });
  });

  test('keeps additional qualifying lots as backup tracked deals and alerts once near fifteen minutes', async () => {
    const db = new AppDb(':memory:');
    db.upsertWatch({
      title: 'DeWalt Impact Driver DCF887',
      referencePriceCents: 25000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['dewalt', 'dcf887', 'impact'],
    });

    const trackedLots: HibidLot[] = [
      {
        lotId: 'primary-1',
        title: 'DeWalt DCF887 impact driver kit',
        url: 'https://ontario.hibid.com/lot/555/primary',
        currentBidCents: 9000,
        minutesRemaining: 10,
        endAtMs: null,
      },
      {
        lotId: 'backup-1',
        title: 'DeWalt DCF887 impact driver bare tool',
        url: 'https://ontario.hibid.com/lot/556/backup',
        currentBidCents: 8000,
        minutesRemaining: 14,
        endAtMs: null,
      },
    ];

    const notifications: string[] = [];
    const service = new ScanService(db, config, {
      scrapeLotsByKeywords: async () => trackedLots,
      scrapeLotsByDirectUrls: async () => trackedLots,
      sendNotification: async (input) => {
        notifications.push(input.title);
      },
    });

    await service.runScan();

    const dashboard = db.getDashboardState();
    const primary = dashboard.recentMatches.find((match) => match.role === 'primary');
    const secondary = dashboard.recentMatches.find((match) => match.role === 'secondary');

    expect(primary?.lotUrl).toBe('https://ontario.hibid.com/lot/555/primary');
    expect(secondary?.lotUrl).toBe('https://ontario.hibid.com/lot/556/backup');
    expect(secondary?.notificationPolicy).toBe('secondary_final');
    expect(notifications).toContain('HiBid backup deal ending soon');
  });

  test('skips recovery search when the last search is still inside the configured interval', async () => {
    const db = new AppDb(':memory:');
    db.upsertWatch({
      title: 'Pressure Washer',
      referencePriceCents: 30000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [],
      keywords: ['washer'],
      mode: 'searching',
      lastSearchAtMs: Date.now(),
    });

    let searchCalls = 0;
    const service = new ScanService(db, config, {
      scrapeLotsByDirectUrls: async () => [],
      scrapeLotsByKeywords: async () => {
        searchCalls += 1;
        return [];
      },
      sendNotification: async () => undefined,
    });

    await service.runScan();

    expect(searchCalls).toBe(0);
    const dashboard = db.getDashboardState();
    expect(dashboard.recentSearchDecisions).toHaveLength(0);
  });

  test('sends the deal-lost notification only once across repeated scans', async () => {
    const db = new AppDb(':memory:');
    const lotUrl = 'https://ontario.hibid.com/lot/600/repeated-loss';
    db.upsertWatch({
      title: 'Router Table',
      referencePriceCents: 40000,
      priceSource: 'manual',
      sourceUrls: [],
      hibidUrls: [lotUrl],
      keywords: ['router', 'table'],
    });

    const notifications: string[] = [];
    const service = new ScanService(db, config, {
      scrapeLotsByKeywords: async () => [],
      scrapeLotsByDirectUrls: async () => [
        {
          lotId: '600',
          title: 'Router Table',
          url: lotUrl,
          currentBidCents: 35000,
          minutesRemaining: 12,
          endAtMs: null,
        },
      ],
      sendNotification: async (input) => {
        notifications.push(input.title);
      },
    });

    await service.runScan();
    await service.runScan();

    expect(notifications.filter((title) => title === 'HiBid deal lost')).toHaveLength(1);
  });
});
