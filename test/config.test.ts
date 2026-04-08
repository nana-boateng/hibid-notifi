import { afterEach, describe, expect, test } from 'bun:test';
import { loadConfig } from '../src/config';

const originalEnv = {
  PORT: Bun.env.PORT,
  SCAN_INTERVAL_MINUTES: Bun.env.SCAN_INTERVAL_MINUTES,
  SEARCH_INTERVAL_HOURS: Bun.env.SEARCH_INTERVAL_HOURS,
};

afterEach(() => {
  if (originalEnv.PORT === undefined) delete Bun.env.PORT;
  else Bun.env.PORT = originalEnv.PORT;

  if (originalEnv.SCAN_INTERVAL_MINUTES === undefined) delete Bun.env.SCAN_INTERVAL_MINUTES;
  else Bun.env.SCAN_INTERVAL_MINUTES = originalEnv.SCAN_INTERVAL_MINUTES;

  if (originalEnv.SEARCH_INTERVAL_HOURS === undefined) delete Bun.env.SEARCH_INTERVAL_HOURS;
  else Bun.env.SEARCH_INTERVAL_HOURS = originalEnv.SEARCH_INTERVAL_HOURS;
});

describe('loadConfig', () => {
  test('exposes separate scan and search intervals', () => {
    Bun.env.PORT = '4567';
    Bun.env.SCAN_INTERVAL_MINUTES = '15';
    Bun.env.SEARCH_INTERVAL_HOURS = '12';

    const config = loadConfig();

    expect(config.port).toBe(4567);
    expect(config.scanIntervalMs).toBe(15 * 60 * 1000);
    expect(config.searchIntervalMs).toBe(12 * 60 * 60 * 1000);
  });
});
