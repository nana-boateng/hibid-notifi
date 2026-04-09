import { describe, expect, test } from 'bun:test';
import type { AppConfig } from '../src/config';
import { AppDb } from '../src/db';
import { buildRoutes, type AppRoutes } from '../src/server-routes';
import type { HibidLot, ScanSummary } from '../src/types';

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

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

function createJsonRequest(path: string, method: HttpMethod, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function invokeRoute(args: {
  routes: AppRoutes;
  path: string;
  method?: HttpMethod;
  body?: unknown;
  params?: Record<string, string>;
}): Promise<Response> {
  const method = args.method ?? 'GET';
  const route = args.routes[args.path];

  if (!route) {
    throw new Error(`Route not found for ${args.path}`);
  }

  const request = createJsonRequest(args.path, method, args.body) as Request & {
    params?: Record<string, string>;
  };
  request.params = args.params;

  if (typeof route === 'function') {
    return await route(request);
  }

  const handler = route[method];
  if (!handler) {
    throw new Error(`Handler not found for ${method} ${args.path}`);
  }

  return await handler(request);
}

async function readJson(response: Response): Promise<unknown> {
  return await response.json();
}

describe('buildRoutes', () => {
  test('rejects invalid direct HiBid lot URLs', async () => {
    const db = new AppDb(':memory:');
    const routes = buildRoutes({
      config,
      db,
      scanner: {
        runScan: async (): Promise<ScanSummary> => {
          throw new Error('not expected');
        },
      },
    });

    const response = await invokeRoute({
      routes,
      path: '/api/watches/direct-lot',
      method: 'POST',
      body: {
        lotUrl: 'https://example.com/not-hibid',
        manualReferencePrice: 400,
      },
    });

    expect(response.status).toBe(400);
    expect(await readJson(response)).toEqual({
      error: 'Provide a valid HiBid lot URL',
    });
  });

  test('stores direct posted bargains as watching targets', async () => {
    const db = new AppDb(':memory:');
    const lot: HibidLot = {
      lotId: '123',
      title: 'Makita Drill Driver Kit',
      url: 'https://ontario.hibid.com/lot/123/makita-kit',
      currentBidCents: 12000,
      minutesRemaining: 25,
      endAtMs: null,
    };
    const routes = buildRoutes({
      config,
      db,
      scanner: {
        runScan: async (): Promise<ScanSummary> => {
          throw new Error('not expected');
        },
      },
      scrapeDirectLots: async () => [lot],
    });

    const response = await invokeRoute({
      routes,
      path: '/api/watches/direct-lot',
      method: 'POST',
      body: {
        lotUrl: lot.url,
        manualReferencePrice: 300,
      },
    });

    expect(response.status).toBe(201);

    const [watch] = db.listWatches();
    if (!watch) throw new Error('expected created watch');
    expect(watch.mode).toBe('watching');
    expect(watch.postedLotUrl).toBe(lot.url);
    expect(watch.targetLotUrl).toBe(lot.url);
    expect(watch.keywords).toContain('makita drill driver');
  });

  test('stores non-qualifying direct posted lots in searching mode', async () => {
    const db = new AppDb(':memory:');
    const lot: HibidLot = {
      lotId: '987',
      title: 'Milwaukee Hammer Drill',
      url: 'https://ontario.hibid.com/lot/987/milwaukee-drill',
      currentBidCents: 29000,
      minutesRemaining: 40,
      endAtMs: null,
    };
    const routes = buildRoutes({
      config,
      db,
      scanner: {
        runScan: async (): Promise<ScanSummary> => {
          throw new Error('not expected');
        },
      },
      scrapeDirectLots: async () => [lot],
    });

    const response = await invokeRoute({
      routes,
      path: '/api/watches/direct-lot',
      method: 'POST',
      body: {
        lotUrl: lot.url,
        manualReferencePrice: 350,
      },
    });

    expect(response.status).toBe(201);

    const [watch] = db.listWatches();
    if (!watch) throw new Error('expected created watch');
    expect(watch.mode).toBe('searching');
    expect(watch.postedLotUrl).toBe(lot.url);
    expect(watch.targetLotUrl).toBeNull();
  });

  test('runs scans through the run-now endpoint', async () => {
    const db = new AppDb(':memory:');
    const summary: ScanSummary = {
      runId: 1,
      startedAtMs: 100,
      finishedAtMs: 200,
      totalLots: 3,
      totalCandidates: 2,
      totalNotified: 1,
      status: 'ok',
      errorMessage: null,
    };
    let runCount = 0;

    const routes = buildRoutes({
      config,
      db,
      scanner: {
        runScan: async (): Promise<ScanSummary> => {
          runCount += 1;
          return summary;
        },
      },
    });

    const response = await invokeRoute({
      routes,
      path: '/api/run-now',
      method: 'POST',
    });

    expect(response.status).toBe(202);
    expect(runCount).toBe(1);
    expect(await readJson(response)).toEqual(summary);
  });

  test('preserves lifecycle fields and existing arrays when patching a watch with partial input', async () => {
    const db = new AppDb(':memory:');
    const existing = db.upsertWatch({
      title: 'Ridgid Wet Dry Vac',
      referencePriceCents: 18000,
      priceSource: 'manual',
      sourceUrls: ['https://example.com/ridgid'],
      hibidUrls: ['https://ontario.hibid.com/lot/456/ridgid-vac'],
      keywords: ['ridgid', 'vac'],
      mode: 'searching',
      postedLotUrl: 'https://ontario.hibid.com/lot/456/ridgid-vac',
      targetLotUrl: null,
      lastSearchAtMs: 123456,
    });

    const routes = buildRoutes({
      config,
      db,
      scanner: {
        runScan: async (): Promise<ScanSummary> => {
          throw new Error('not expected');
        },
      },
    });

    const response = await invokeRoute({
      routes,
      path: '/api/watches/:id',
      method: 'PATCH',
      params: { id: String(existing.id) },
      body: { title: 'Ridgid Wet Dry Vac 16 Gallon' },
    });

    expect(response.status).toBe(200);

    const updated = db.listWatches().find((watch) => watch.id === existing.id);
    if (!updated) throw new Error('expected updated watch');
    expect(updated.title).toBe('Ridgid Wet Dry Vac 16 Gallon');
    expect(updated.mode).toBe('searching');
    expect(updated.postedLotUrl).toBe(existing.postedLotUrl);
    expect(updated.targetLotUrl).toBeNull();
    expect(updated.lastSearchAtMs).toBe(123456);
    expect(updated.sourceUrls).toEqual(existing.sourceUrls);
    expect(updated.hibidUrls).toEqual(existing.hibidUrls);
    expect(updated.keywords).toEqual(existing.keywords);
  });
});
