import { Database } from 'bun:sqlite';
import { getDashboardState as buildDashboardState } from './db-dashboard';
import {
  classifyMatch as classifyMatchRow,
  getMatchState as getStoredMatchState,
  listNotificationReasons as listStoredNotificationReasons,
  listTrackedMatches as listStoredTrackedMatches,
  promoteMatchToPrimary as promoteStoredMatchToPrimary,
  recordNotification as recordStoredNotification,
  recordSearchDecision as recordStoredSearchDecision,
  setMatchLinkedWatchlist as setStoredMatchLinkedWatchlist,
  touchMatch as touchStoredMatch,
} from './db-matches';
import { migrateDatabase, seedSettings } from './db-schema';
import {
  deriveWatchLifecycle,
  mapWatchRow,
  type RawWatchRow,
  type UpsertWatchInput,
} from './db-watches';
import type {
  DashboardState,
  MatchNotificationPolicy,
  MatchRole,
  NtfySettings,
  ScanSummary,
  WatchMode,
  WatchProduct,
} from './types';
export type { UpsertWatchInput } from './db-watches';

export class AppDb {
  private readonly db: Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    migrateDatabase(this.db);
    seedSettings(this.db);
  }

  listWatches(): WatchProduct[] {
    const rows = this.db
      .query('SELECT * FROM watch_products ORDER BY created_at_ms DESC')
      .all() as RawWatchRow[];

    const keywordStmt = this.db.prepare(
      'SELECT keyword FROM watch_keywords WHERE watch_id = ? ORDER BY keyword',
    );

    const urlStmt = this.db.prepare(
      'SELECT url FROM watch_source_urls WHERE watch_id = ? ORDER BY id',
    );
    const hibidUrlStmt = this.db.prepare(
      'SELECT url FROM watch_hibid_urls WHERE watch_id = ? ORDER BY id',
    );

    return rows.map((row) =>
      mapWatchRow({
        row,
        keywords: (keywordStmt.all(row.id) as Array<{ keyword: string }>).map(
          (entry) => entry.keyword,
        ),
        sourceUrls: (urlStmt.all(row.id) as Array<{ url: string }>).map((entry) => entry.url),
        hibidUrls: (hibidUrlStmt.all(row.id) as Array<{ url: string }>).map((entry) => entry.url),
      }),
    );
  }

  listActiveWatches(): WatchProduct[] {
    return this.listWatches().filter((watch) => watch.active);
  }

  upsertWatch(input: UpsertWatchInput): WatchProduct {
    const now = Date.now();
    const lifecycle = deriveWatchLifecycle(input);

    if (input.id) {
      this.db
        .prepare(
          `
            UPDATE watch_products
            SET title = $title,
                reference_price_cents = $reference_price_cents,
                price_source = $price_source,
                bargain_threshold = $bargain_threshold,
                mode = $mode,
                active = $active,
                posted_lot_url = $posted_lot_url,
                target_lot_url = $target_lot_url,
                last_search_at_ms = $last_search_at_ms,
                updated_at_ms = $updated_at_ms
            WHERE id = $id
          `,
        )
        .run({
          $id: input.id,
          $title: input.title,
          $reference_price_cents: input.referencePriceCents,
          $price_source: input.priceSource,
          $bargain_threshold: input.bargainThreshold ?? null,
          $mode: lifecycle.mode,
          $active: input.active === false ? 0 : 1,
          $posted_lot_url: lifecycle.postedLotUrl,
          $target_lot_url: lifecycle.targetLotUrl,
          $last_search_at_ms: lifecycle.lastSearchAtMs,
          $updated_at_ms: now,
        });

      this.db.prepare('DELETE FROM watch_keywords WHERE watch_id = ?').run(input.id);
      this.db.prepare('DELETE FROM watch_source_urls WHERE watch_id = ?').run(input.id);
      this.db.prepare('DELETE FROM watch_hibid_urls WHERE watch_id = ?').run(input.id);

      this.insertKeywords(input.id, input.keywords);
      this.insertSourceUrls(input.id, input.sourceUrls);
      this.insertHibidUrls(input.id, input.hibidUrls);

      const watch = this.listWatches().find((entry) => entry.id === input.id);
      if (!watch) {
        throw new Error('Failed to update watch');
      }
      return watch;
    }

    const result = this.db
      .prepare(
        `
          INSERT INTO watch_products
            (
              title,
              reference_price_cents,
              price_source,
              bargain_threshold,
              mode,
              active,
              created_at_ms,
              updated_at_ms,
              posted_lot_url,
              target_lot_url,
              last_search_at_ms
            )
          VALUES
            (
              $title,
              $reference_price_cents,
              $price_source,
              $bargain_threshold,
              $mode,
              1,
              $created_at_ms,
              $updated_at_ms,
              $posted_lot_url,
              $target_lot_url,
              $last_search_at_ms
            )
        `,
      )
      .run({
        $title: input.title,
        $reference_price_cents: input.referencePriceCents,
        $price_source: input.priceSource,
        $bargain_threshold: input.bargainThreshold ?? null,
        $mode: lifecycle.mode,
        $created_at_ms: now,
        $updated_at_ms: now,
        $posted_lot_url: lifecycle.postedLotUrl,
        $target_lot_url: lifecycle.targetLotUrl,
        $last_search_at_ms: lifecycle.lastSearchAtMs,
      });

    const watchId = Number(result.lastInsertRowid);
    this.insertKeywords(watchId, input.keywords);
    this.insertSourceUrls(watchId, input.sourceUrls);
    this.insertHibidUrls(watchId, input.hibidUrls);

    const watch = this.listWatches().find((entry) => entry.id === watchId);
    if (!watch) {
      throw new Error('Failed to create watch');
    }
    return watch;
  }

  private insertKeywords(watchId: number, keywords: string[]): void {
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO watch_keywords (watch_id, keyword) VALUES (?, ?)',
    );
    for (const keyword of keywords) {
      stmt.run(watchId, keyword.toLowerCase());
    }
  }

  private insertSourceUrls(watchId: number, urls: string[]): void {
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO watch_source_urls (watch_id, url) VALUES (?, ?)',
    );
    for (const url of urls) {
      stmt.run(watchId, url);
    }
  }

  private insertHibidUrls(watchId: number, urls: string[]): void {
    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO watch_hibid_urls (watch_id, url) VALUES (?, ?)',
    );
    for (const url of urls) {
      stmt.run(watchId, url);
    }
  }

  deleteWatch(id: number): void {
    this.db.prepare('DELETE FROM watch_products WHERE id = ?').run(id);
  }

  updateWatchLifecycle(input: {
    id: number;
    mode: WatchMode;
    postedLotUrl?: string | null;
    targetLotUrl?: string | null;
    lastSearchAtMs?: number | null;
  }): void {
    this.db
      .prepare(
        `
          UPDATE watch_products
          SET mode = $mode,
              posted_lot_url = COALESCE($posted_lot_url, posted_lot_url),
              target_lot_url = $target_lot_url,
              last_search_at_ms = COALESCE($last_search_at_ms, last_search_at_ms),
              updated_at_ms = $updated_at_ms
          WHERE id = $id
        `,
      )
      .run({
        $id: input.id,
        $mode: input.mode,
        $posted_lot_url: input.postedLotUrl ?? null,
        $target_lot_url: input.targetLotUrl ?? null,
        $last_search_at_ms: input.lastSearchAtMs ?? null,
        $updated_at_ms: Date.now(),
      });
  }

  getNtfySettings(): NtfySettings {
    const rows = this.db.query('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;

    const map = new Map(rows.map((row) => [row.key, row.value]));
    return {
      server: map.get('ntfy_server') ?? 'https://ntfy.sh',
      topic: map.get('ntfy_topic') ?? 'hibid-alerts',
      token: map.get('ntfy_token') ?? '',
    };
  }

  setNtfySettings(settings: NtfySettings): NtfySettings {
    const upsert = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );

    upsert.run('ntfy_server', settings.server);
    upsert.run('ntfy_topic', settings.topic);
    upsert.run('ntfy_token', settings.token);
    return this.getNtfySettings();
  }

  startScanRun(startedAtMs: number): number {
    const result = this.db
      .prepare('INSERT INTO scan_runs (started_at_ms) VALUES (?)')
      .run(startedAtMs);
    return Number(result.lastInsertRowid);
  }

  finishScanRun(summary: ScanSummary): void {
    this.db
      .prepare(
        `
          UPDATE scan_runs
          SET finished_at_ms = $finished,
              total_lots = $lots,
              total_candidates = $candidates,
              total_notified = $notified,
              status = $status,
              error_message = $error
          WHERE id = $id
        `,
      )
      .run({
        $id: summary.runId,
        $finished: summary.finishedAtMs,
        $lots: summary.totalLots,
        $candidates: summary.totalCandidates,
        $notified: summary.totalNotified,
        $status: summary.status,
        $error: summary.errorMessage,
      });
  }

  getLatestScan(): ScanSummary | null {
    const row = this.db
      .query('SELECT * FROM scan_runs ORDER BY started_at_ms DESC LIMIT 1')
      .get() as
      | {
          id: number;
          started_at_ms: number;
          finished_at_ms: number | null;
          total_lots: number;
          total_candidates: number;
          total_notified: number;
          status: 'ok' | 'error';
          error_message: string | null;
        }
      | null;

    if (!row || row.finished_at_ms === null) {
      return null;
    }

    return {
      runId: row.id,
      startedAtMs: row.started_at_ms,
      finishedAtMs: row.finished_at_ms,
      totalLots: row.total_lots,
      totalCandidates: row.total_candidates,
      totalNotified: row.total_notified,
      status: row.status,
      errorMessage: row.error_message,
    };
  }

  upsertLot(input: {
    lotId: string;
    title: string;
    url: string;
    currentBidCents: number;
    minutesRemaining: number | null;
    endAtMs: number | null;
  }): void {
    this.db
      .prepare(
        `
          INSERT INTO hibid_lots
            (lot_id, title, url, current_bid_cents, minutes_remaining, end_at_ms, updated_at_ms)
          VALUES
            ($lot_id, $title, $url, $current_bid_cents, $minutes_remaining, $end_at_ms, $updated_at_ms)
          ON CONFLICT(lot_id) DO UPDATE SET
            title = excluded.title,
            url = excluded.url,
            current_bid_cents = excluded.current_bid_cents,
            minutes_remaining = excluded.minutes_remaining,
            end_at_ms = excluded.end_at_ms,
            updated_at_ms = excluded.updated_at_ms
        `,
      )
      .run({
        $lot_id: input.lotId,
        $title: input.title,
        $url: input.url,
        $current_bid_cents: input.currentBidCents,
        $minutes_remaining: input.minutesRemaining,
        $end_at_ms: input.endAtMs,
        $updated_at_ms: Date.now(),
      });
  }

  getMatchState(watchId: number, lotId: string): {
    id: number;
    lastNotifiedBidCents: number | null;
    lastReason: string | null;
    notificationCount: number;
  } | null {
    return getStoredMatchState(this.db, watchId, lotId);
  }

  touchMatch(input: {
    watchId: number;
    lotId: string;
    ratio: number;
    minutesRemaining: number | null;
  }): number {
    return touchStoredMatch(this.db, input);
  }

  classifyMatch(input: {
    watchId: number;
    lotId: string;
    role: MatchRole;
    qualifies: boolean;
    linkedWatchlist?: boolean;
    notificationPolicy: MatchNotificationPolicy;
    selectionReason: string | null;
  }): void {
    classifyMatchRow(this.db, input);
  }

  setMatchLinkedWatchlist(matchId: number, linkedWatchlist: boolean): void {
    setStoredMatchLinkedWatchlist(this.db, matchId, linkedWatchlist);
  }

  promoteMatchToPrimary(matchId: number, linkedWatchlist: boolean): {
    watchId: number;
    lotUrl: string;
  } | null {
    return promoteStoredMatchToPrimary(this.db, {
      matchId,
      linkedWatchlist,
      updateWatchLifecycle: (payload) => this.updateWatchLifecycle(payload),
    });
  }

  recordSearchDecision(input: {
    watchId: number;
    searchedAtMs: number;
    candidateCount: number;
    promotedLotId: string | null;
    decisionReason: string;
  }): void {
    recordStoredSearchDecision(this.db, input);
  }

  listTrackedMatches(): Array<{
    matchId: number;
    watchId: number;
    watchTitle: string;
    referencePriceCents: number;
    bargainThreshold: number | null;
    lotId: string;
    lotUrl: string;
    role: MatchRole;
    notificationPolicy: MatchNotificationPolicy;
  }> {
    return listStoredTrackedMatches(this.db);
  }

  recordNotification(matchId: number, reason: string, bidCents: number): void {
    recordStoredNotification(this.db, matchId, reason, bidCents);
  }

  listNotificationReasons(matchId: number): string[] {
    return listStoredNotificationReasons(this.db, matchId);
  }

  getDashboardState(): DashboardState {
    return buildDashboardState({
      db: this.db,
      listWatches: () => this.listWatches(),
      getLatestScan: () => this.getLatestScan(),
      getNtfySettings: () => this.getNtfySettings(),
    });
  }
}
