import { describe, expect, test } from 'bun:test';
import {
  dueNotificationCheckpoints,
  dueNotificationReasons,
  isGoodDeal,
  lotMatchesWatchIntent,
  pickPrimaryCandidate,
} from '../src/scanner';
import type { HibidLot, WatchProduct } from '../src/types';

describe('isGoodDeal', () => {
  test('accepts bids below the bargain threshold', () => {
    expect(
      isGoodDeal({
        bidCents: 6000,
        referencePriceCents: 10000,
        bargainThreshold: 0.7,
      }),
    ).toBe(true);
  });

  test('rejects bids at or above the bargain threshold', () => {
    expect(
      isGoodDeal({
        bidCents: 7000,
        referencePriceCents: 10000,
        bargainThreshold: 0.7,
      }),
    ).toBe(false);
  });
});

describe('dueNotificationCheckpoints', () => {
  test('returns no checkpoints when time remaining is unknown', () => {
    expect(
      dueNotificationCheckpoints({
        minutesRemaining: null,
        sentReasons: [],
      }),
    ).toEqual([]);
  });

  test('returns the first due checkpoint at one hour', () => {
    expect(
      dueNotificationCheckpoints({
        minutesRemaining: 60,
        sentReasons: [],
      }),
    ).toEqual([60]);
  });

  test('catches up missed checkpoints and skips already-sent ones', () => {
    expect(
      dueNotificationCheckpoints({
        minutesRemaining: 28,
        sentReasons: ['checkpoint_60'],
      }),
    ).toEqual([45, 30]);
  });

  test('returns only the final checkpoint when earlier ones were already sent', () => {
    expect(
      dueNotificationCheckpoints({
        minutesRemaining: 12,
        sentReasons: ['checkpoint_60', 'checkpoint_45', 'checkpoint_30'],
      }),
    ).toEqual([15]);
  });
});

describe('dueNotificationReasons', () => {
  test('uses a single urgent alert when a deal is first discovered with under five minutes left', () => {
    expect(
      dueNotificationReasons({
        minutesRemaining: 4,
        sentReasons: [],
      }),
    ).toEqual(['urgent_under_5']);
  });

  test('keeps normal checkpoint flow once checkpoint notifications have started', () => {
    expect(
      dueNotificationReasons({
        minutesRemaining: 12,
        sentReasons: ['checkpoint_60', 'checkpoint_45', 'checkpoint_30'],
      }),
    ).toEqual(['checkpoint_15']);
  });
});

describe('pickPrimaryCandidate', () => {
  const watch: WatchProduct = {
    id: 1,
    title: 'Nintendo Switch OLED',
    referencePriceCents: 45000,
    priceSource: 'manual',
    bargainThreshold: null,
    mode: 'searching',
    active: true,
    createdAtMs: 1,
    updatedAtMs: 1,
    sourceUrls: [],
    hibidUrls: [],
    keywords: ['nintendo', 'switch'],
    postedLotUrl: null,
    targetLotUrl: null,
    lastSearchAtMs: null,
  };

  test('prefers the soonest-ending qualifying lot before a slightly cheaper later one', () => {
    const chosen = pickPrimaryCandidate(watch, [
      {
        lotId: 'later-cheaper',
        title: 'Nintendo Switch OLED bundle',
        url: 'https://example.com/later-cheaper',
        currentBidCents: 14000,
        minutesRemaining: 40,
        endAtMs: null,
      },
      {
        lotId: 'sooner-still-good',
        title: 'Nintendo Switch OLED console',
        url: 'https://example.com/sooner',
        currentBidCents: 18000,
        minutesRemaining: 12,
        endAtMs: null,
      },
    ]);

    expect(chosen?.lotId).toBe('sooner-still-good');
  });

  test('breaks ties on time remaining by picking the bigger discount', () => {
    const chosen = pickPrimaryCandidate(watch, [
      {
        lotId: 'higher-ratio',
        title: 'Nintendo Switch OLED console',
        url: 'https://example.com/higher-ratio',
        currentBidCents: 22000,
        minutesRemaining: 15,
        endAtMs: null,
      },
      {
        lotId: 'lower-ratio',
        title: 'Nintendo Switch OLED white',
        url: 'https://example.com/lower-ratio',
        currentBidCents: 17000,
        minutesRemaining: 15,
        endAtMs: null,
      },
    ]);

    expect(chosen?.lotId).toBe('lower-ratio');
  });

  test('returns null when no candidates are available', () => {
    expect(pickPrimaryCandidate(watch, [] as HibidLot[])).toBeNull();
  });
});

describe('lotMatchesWatchIntent', () => {
  const watch: WatchProduct = {
    id: 2,
    title: 'Makita XFD10 Drill Driver',
    referencePriceCents: 20000,
    priceSource: 'manual',
    bargainThreshold: null,
    mode: 'searching',
    active: true,
    createdAtMs: 1,
    updatedAtMs: 1,
    sourceUrls: [],
    hibidUrls: [],
    keywords: ['makita', 'xfd10', 'drill'],
    postedLotUrl: null,
    targetLotUrl: null,
    lastSearchAtMs: null,
  };

  test('prefers brand + model matches when both titles expose a model number', () => {
    expect(lotMatchesWatchIntent(watch, 'Makita XFD10 cordless drill driver set')).toBe(true);
    expect(lotMatchesWatchIntent(watch, 'Makita XPH14 hammer drill')).toBe(false);
  });

  test('falls back to title similarity when the listing lacks a model number', () => {
    const modelLessWatch = {
      ...watch,
      title: 'Dyson cordless vacuum',
      keywords: ['dyson', 'cordless', 'vacuum'],
    };

    expect(lotMatchesWatchIntent(modelLessWatch, 'Dyson cordless stick vacuum')).toBe(true);
    expect(lotMatchesWatchIntent(modelLessWatch, 'Shark upright vacuum cleaner')).toBe(false);
  });
});
