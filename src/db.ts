import { Database } from 'bun:sqlite';
import type {
  DashboardState,
  MatchNotificationPolicy,
  MatchRole,
  NtfySettings,
  ScanSummary,
  WatchMode,
  WatchProduct,
} from './types';

interface RawWatchRow {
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

export class AppDb {
  private readonly db: Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
    this.seedSettings();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS watch_products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        reference_price_cents INTEGER NOT NULL,
        price_source TEXT NOT NULL CHECK(price_source IN ('auto','manual')),
        bargain_threshold REAL,
        mode TEXT CHECK(mode IN ('searching','watching')),
        active INTEGER NOT NULL DEFAULT 1,
        created_at_ms INTEGER NOT NULL,
        updated_at_ms INTEGER NOT NULL,
        posted_lot_url TEXT,
        target_lot_url TEXT,
        last_search_at_ms INTEGER
      );

      CREATE TABLE IF NOT EXISTS watch_source_urls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch_id INTEGER NOT NULL,
        url TEXT NOT NULL,
        FOREIGN KEY (watch_id) REFERENCES watch_products(id) ON DELETE CASCADE,
        UNIQUE (watch_id, url)
      );

      CREATE TABLE IF NOT EXISTS watch_hibid_urls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch_id INTEGER NOT NULL,
        url TEXT NOT NULL,
        FOREIGN KEY (watch_id) REFERENCES watch_products(id) ON DELETE CASCADE,
        UNIQUE (watch_id, url)
      );

      CREATE TABLE IF NOT EXISTS watch_keywords (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch_id INTEGER NOT NULL,
        keyword TEXT NOT NULL,
        FOREIGN KEY (watch_id) REFERENCES watch_products(id) ON DELETE CASCADE,
        UNIQUE (watch_id, keyword)
      );

      CREATE TABLE IF NOT EXISTS hibid_lots (
        lot_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        current_bid_cents INTEGER NOT NULL,
        minutes_remaining INTEGER,
        end_at_ms INTEGER,
        updated_at_ms INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch_id INTEGER NOT NULL,
        lot_id TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'discover' CHECK(role IN ('primary','secondary','discover')),
        qualifies INTEGER NOT NULL DEFAULT 0,
        linked_watchlist INTEGER NOT NULL DEFAULT 1,
        notification_policy TEXT NOT NULL DEFAULT 'none' CHECK(notification_policy IN ('primary_checkpoints','secondary_final','none')),
        selection_reason TEXT,
        ratio REAL NOT NULL,
        minutes_remaining INTEGER,
        first_matched_at_ms INTEGER NOT NULL,
        last_matched_at_ms INTEGER NOT NULL,
        last_notified_bid_cents INTEGER,
        last_notification_reason TEXT,
        notification_count INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (watch_id) REFERENCES watch_products(id) ON DELETE CASCADE,
        FOREIGN KEY (lot_id) REFERENCES hibid_lots(lot_id) ON DELETE CASCADE,
        UNIQUE (watch_id, lot_id)
      );

      CREATE TABLE IF NOT EXISTS notification_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id INTEGER NOT NULL,
        reason TEXT NOT NULL,
        bid_cents INTEGER NOT NULL,
        created_at_ms INTEGER NOT NULL,
        FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS search_decisions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watch_id INTEGER NOT NULL,
        searched_at_ms INTEGER NOT NULL,
        candidate_count INTEGER NOT NULL,
        promoted_lot_id TEXT,
        decision_reason TEXT NOT NULL,
        FOREIGN KEY (watch_id) REFERENCES watch_products(id) ON DELETE CASCADE,
        FOREIGN KEY (promoted_lot_id) REFERENCES hibid_lots(lot_id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS scan_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at_ms INTEGER NOT NULL,
        finished_at_ms INTEGER,
        total_lots INTEGER NOT NULL DEFAULT 0,
        total_candidates INTEGER NOT NULL DEFAULT 0,
        total_notified INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok',
        error_message TEXT
      );
    `);

    this.ensureWatchProductColumns();
    this.ensureMatchColumns();

    // Migration: drop legacy columns if they exist (from v1 amazon-only schema)
    try {
      const cols = this.db
        .query("PRAGMA table_info('watch_products')")
        .all() as Array<{ name: string }>;
      const colNames = cols.map((col) => col.name);
      if (colNames.includes('amazon_url') || colNames.includes('asin')) {
        // Old schema detected — move data to new tables then rebuild
        this.migrateFromV1();
      }
    } catch {
      // table doesn't exist yet, that's fine
    }
  }

  private ensureWatchProductColumns(): void {
    const cols = this.db
      .query("PRAGMA table_info('watch_products')")
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((col) => col.name));

    if (!colNames.has('mode')) {
      this.db.exec(
        "ALTER TABLE watch_products ADD COLUMN mode TEXT CHECK(mode IN ('searching','watching'))",
      );
    }

    if (!colNames.has('posted_lot_url')) {
      this.db.exec('ALTER TABLE watch_products ADD COLUMN posted_lot_url TEXT');
    }

    if (!colNames.has('target_lot_url')) {
      this.db.exec('ALTER TABLE watch_products ADD COLUMN target_lot_url TEXT');
    }

    if (!colNames.has('last_search_at_ms')) {
      this.db.exec('ALTER TABLE watch_products ADD COLUMN last_search_at_ms INTEGER');
    }

    if (!colNames.has('bargain_threshold')) {
      this.db.exec('ALTER TABLE watch_products ADD COLUMN bargain_threshold REAL');
    }

    this.backfillWatchLifecycleDefaults();
  }

  private ensureMatchColumns(): void {
    const cols = this.db
      .query("PRAGMA table_info('matches')")
      .all() as Array<{ name: string }>;
    const colNames = new Set(cols.map((col) => col.name));

    if (!colNames.has('role')) {
      this.db.exec(
        "ALTER TABLE matches ADD COLUMN role TEXT NOT NULL DEFAULT 'discover' CHECK(role IN ('primary','secondary','discover'))",
      );
    }

    if (!colNames.has('qualifies')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN qualifies INTEGER NOT NULL DEFAULT 0');
    }

    if (!colNames.has('linked_watchlist')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN linked_watchlist INTEGER NOT NULL DEFAULT 1');
    }

    if (!colNames.has('notification_policy')) {
      this.db.exec(
        "ALTER TABLE matches ADD COLUMN notification_policy TEXT NOT NULL DEFAULT 'none' CHECK(notification_policy IN ('primary_checkpoints','secondary_final','none'))",
      );
    }

    if (!colNames.has('selection_reason')) {
      this.db.exec('ALTER TABLE matches ADD COLUMN selection_reason TEXT');
    }
  }

  private backfillWatchLifecycleDefaults(): void {
    this.db.exec(`
      UPDATE watch_products
      SET mode = CASE
          WHEN EXISTS (
            SELECT 1
            FROM watch_hibid_urls
            WHERE watch_hibid_urls.watch_id = watch_products.id
          ) THEN 'watching'
          ELSE 'searching'
        END
      WHERE mode IS NULL
    `);

    this.db.exec(`
      UPDATE watch_products
      SET posted_lot_url = (
        SELECT url
        FROM watch_hibid_urls
        WHERE watch_hibid_urls.watch_id = watch_products.id
        ORDER BY id
        LIMIT 1
      )
      WHERE posted_lot_url IS NULL
        AND EXISTS (
          SELECT 1
          FROM watch_hibid_urls
          WHERE watch_hibid_urls.watch_id = watch_products.id
        )
    `);

    this.db.exec(`
      UPDATE watch_products
      SET target_lot_url = COALESCE(target_lot_url, posted_lot_url)
      WHERE target_lot_url IS NULL
        AND posted_lot_url IS NOT NULL
    `);
  }

  private deriveWatchLifecycle(input: UpsertWatchInput): {
    mode: WatchMode;
    postedLotUrl: string | null;
    targetLotUrl: string | null;
    lastSearchAtMs: number | null;
  } {
    const firstHibidUrl = input.hibidUrls[0] ?? null;

    return {
      mode: input.mode ?? (firstHibidUrl ? 'watching' : 'searching'),
      postedLotUrl: input.postedLotUrl ?? firstHibidUrl,
      targetLotUrl: input.targetLotUrl ?? firstHibidUrl,
      lastSearchAtMs: input.lastSearchAtMs ?? null,
    };
  }

  private migrateFromV1(): void {
    // Check if watch_source_urls already has data (migration already ran)
    const count = this.db
      .query('SELECT COUNT(*) AS cnt FROM watch_source_urls')
      .get() as { cnt: number } | null;
    if (count && count.cnt > 0) return;

    // Copy amazon_url into watch_source_urls for existing watches
    try {
      this.db.exec(`
        INSERT OR IGNORE INTO watch_source_urls (watch_id, url)
        SELECT id, amazon_url FROM watch_products WHERE amazon_url IS NOT NULL AND amazon_url != ''
      `);
    } catch {
      // Column doesn't exist — nothing to migrate
    }
  }

  private seedSettings(): void {
    const defaults: Record<string, string> = {
      ntfy_server: Bun.env.NTFY_SERVER ?? 'https://ntfy.sh',
      ntfy_topic: Bun.env.NTFY_TOPIC ?? 'hibid-alerts',
      ntfy_token: Bun.env.NTFY_TOKEN ?? '',
      default_bargain_threshold: Bun.env.BARGAIN_THRESHOLD ?? '0.7',
    };

    const stmt = this.db.prepare(
      'INSERT OR IGNORE INTO settings (key, value) VALUES ($key, $value)',
    );

    for (const [key, value] of Object.entries(defaults)) {
      stmt.run({ $key: key, $value: value });
    }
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

    return rows.map((row) => {
      const keywords = (keywordStmt.all(row.id) as Array<{ keyword: string }>).map(
        (entry) => entry.keyword,
      );

      const sourceUrls = (urlStmt.all(row.id) as Array<{ url: string }>).map(
        (entry) => entry.url,
      );
      const hibidUrls = (hibidUrlStmt.all(row.id) as Array<{ url: string }>).map(
        (entry) => entry.url,
      );

      return {
        id: row.id,
        title: row.title,
        referencePriceCents: row.reference_price_cents,
        priceSource: row.price_source,
        bargainThreshold: row.bargain_threshold,
        mode: row.mode ?? (hibidUrls.length > 0 ? 'watching' : 'searching'),
        active: row.active === 1,
        createdAtMs: row.created_at_ms,
        updatedAtMs: row.updated_at_ms,
        sourceUrls,
        hibidUrls,
        keywords,
        postedLotUrl: row.posted_lot_url ?? hibidUrls[0] ?? null,
        targetLotUrl:
          row.target_lot_url ??
          ((row.mode ?? (hibidUrls.length > 0 ? 'watching' : 'searching')) === 'watching'
            ? row.posted_lot_url ?? hibidUrls[0] ?? null
            : null),
        lastSearchAtMs: row.last_search_at_ms,
      } satisfies WatchProduct;
    });
  }

  listActiveWatches(): WatchProduct[] {
    return this.listWatches().filter((watch) => watch.active);
  }

  upsertWatch(input: UpsertWatchInput): WatchProduct {
    const now = Date.now();
    const lifecycle = this.deriveWatchLifecycle(input);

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
    const row = this.db
      .prepare(
        `
          SELECT id, last_notified_bid_cents, last_notification_reason, notification_count
          FROM matches
          WHERE watch_id = ? AND lot_id = ?
        `,
      )
      .get(watchId, lotId) as
      | {
          id: number;
          last_notified_bid_cents: number | null;
          last_notification_reason: string | null;
          notification_count: number;
        }
      | null;

    if (!row) {
      return null;
    }

    return {
      id: row.id,
      lastNotifiedBidCents: row.last_notified_bid_cents,
      lastReason: row.last_notification_reason,
      notificationCount: row.notification_count,
    };
  }

  touchMatch(input: {
    watchId: number;
    lotId: string;
    ratio: number;
    minutesRemaining: number | null;
  }): number {
    const now = Date.now();
    this.db
      .prepare(
        `
          INSERT INTO matches
            (watch_id, lot_id, ratio, minutes_remaining, first_matched_at_ms, last_matched_at_ms)
          VALUES
            ($watch_id, $lot_id, $ratio, $minutes_remaining, $now, $now)
          ON CONFLICT(watch_id, lot_id) DO UPDATE SET
            ratio = excluded.ratio,
            minutes_remaining = excluded.minutes_remaining,
            last_matched_at_ms = $now
        `,
      )
      .run({
        $watch_id: input.watchId,
        $lot_id: input.lotId,
        $ratio: input.ratio,
        $minutes_remaining: input.minutesRemaining,
        $now: now,
      });

    const row = this.db
      .prepare('SELECT id FROM matches WHERE watch_id = ? AND lot_id = ?')
      .get(input.watchId, input.lotId) as { id: number } | null;

    if (!row) {
      throw new Error('Failed to touch match state');
    }
    return row.id;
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
    this.db
      .prepare(
        `
          UPDATE matches
          SET role = $role,
              qualifies = $qualifies,
              linked_watchlist = COALESCE($linked_watchlist, linked_watchlist),
              notification_policy = $notification_policy,
              selection_reason = $selection_reason
          WHERE watch_id = $watch_id
            AND lot_id = $lot_id
        `,
      )
      .run({
        $watch_id: input.watchId,
        $lot_id: input.lotId,
        $role: input.role,
        $qualifies: input.qualifies ? 1 : 0,
        $linked_watchlist:
          input.linkedWatchlist === undefined ? null : input.linkedWatchlist === false ? 0 : 1,
        $notification_policy: input.notificationPolicy,
        $selection_reason: input.selectionReason,
      });
  }

  setMatchLinkedWatchlist(matchId: number, linkedWatchlist: boolean): void {
    this.db
      .prepare(
        `
          UPDATE matches
          SET linked_watchlist = $linked_watchlist
          WHERE id = $id
        `,
      )
      .run({
        $id: matchId,
        $linked_watchlist: linkedWatchlist ? 1 : 0,
      });
  }

  getMatchById(matchId: number): {
    matchId: number;
    watchId: number;
    lotId: string;
    lotUrl: string;
    qualifies: boolean;
    role: MatchRole;
  } | null {
    const row = this.db
      .prepare(
        `
          SELECT
            m.id AS match_id,
            m.watch_id AS watch_id,
            m.lot_id AS lot_id,
            m.qualifies AS qualifies,
            m.role AS role,
            l.url AS lot_url
          FROM matches m
          JOIN hibid_lots l ON l.lot_id = m.lot_id
          WHERE m.id = ?
        `,
      )
      .get(matchId) as
      | {
          match_id: number;
          watch_id: number;
          lot_id: string;
          qualifies: number;
          role: MatchRole;
          lot_url: string;
        }
      | null;

    if (!row) {
      return null;
    }

    return {
      matchId: row.match_id,
      watchId: row.watch_id,
      lotId: row.lot_id,
      lotUrl: row.lot_url,
      qualifies: row.qualifies === 1,
      role: row.role,
    };
  }

  promoteMatchToPrimary(matchId: number, linkedWatchlist: boolean): {
    watchId: number;
    lotUrl: string;
  } | null {
    const match = this.getMatchById(matchId);
    if (!match || !match.qualifies) {
      return null;
    }

    this.db
      .prepare(
        `
          UPDATE matches
          SET role = CASE
                WHEN id = $match_id THEN 'primary'
                WHEN watch_id = $watch_id
                  AND qualifies = 1
                  AND id != $match_id
                  AND role IN ('primary', 'secondary', 'discover') THEN 'secondary'
                ELSE role
              END,
              notification_policy = CASE
                WHEN id = $match_id THEN 'primary_checkpoints'
                WHEN watch_id = $watch_id
                  AND qualifies = 1
                  AND id != $match_id
                  AND role IN ('primary', 'secondary', 'discover') THEN 'secondary_final'
                ELSE notification_policy
              END,
              linked_watchlist = CASE
                WHEN id = $match_id THEN $linked_watchlist
                ELSE linked_watchlist
              END,
              selection_reason = CASE
                WHEN id = $match_id THEN 'explicit_user_promotion'
                WHEN watch_id = $watch_id
                  AND qualifies = 1
                  AND id != $match_id
                  AND role IN ('primary', 'secondary', 'discover') THEN 'qualifying_backup_listing'
                ELSE selection_reason
              END
          WHERE watch_id = $watch_id
        `,
      )
      .run({
        $match_id: match.matchId,
        $watch_id: match.watchId,
        $linked_watchlist: linkedWatchlist ? 1 : 0,
      });

    this.updateWatchLifecycle({
      id: match.watchId,
      mode: 'watching',
      targetLotUrl: match.lotUrl,
    });

    return {
      watchId: match.watchId,
      lotUrl: match.lotUrl,
    };
  }

  recordSearchDecision(input: {
    watchId: number;
    searchedAtMs: number;
    candidateCount: number;
    promotedLotId: string | null;
    decisionReason: string;
  }): void {
    this.db
      .prepare(
        `
          INSERT INTO search_decisions
            (watch_id, searched_at_ms, candidate_count, promoted_lot_id, decision_reason)
          VALUES
            ($watch_id, $searched_at_ms, $candidate_count, $promoted_lot_id, $decision_reason)
        `,
      )
      .run({
        $watch_id: input.watchId,
        $searched_at_ms: input.searchedAtMs,
        $candidate_count: input.candidateCount,
        $promoted_lot_id: input.promotedLotId,
        $decision_reason: input.decisionReason,
      });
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
    return this.db
      .query(
        `
          SELECT
            m.id AS matchId,
            w.id AS watchId,
            w.title AS watchTitle,
            w.reference_price_cents AS referencePriceCents,
            w.bargain_threshold AS bargainThreshold,
            m.lot_id AS lotId,
            l.url AS lotUrl,
            m.role AS role,
            m.notification_policy AS notificationPolicy
          FROM matches m
          JOIN watch_products w ON w.id = m.watch_id
          JOIN hibid_lots l ON l.lot_id = m.lot_id
          WHERE w.active = 1
            AND m.qualifies = 1
            AND m.role IN ('primary', 'secondary')
          ORDER BY w.id ASC, m.role ASC, m.last_matched_at_ms DESC
        `,
      )
      .all() as Array<{
      matchId: number;
      watchId: number;
      watchTitle: string;
      referencePriceCents: number;
      bargainThreshold: number | null;
      lotId: string;
      lotUrl: string;
      role: MatchRole;
      notificationPolicy: MatchNotificationPolicy;
    }>;
  }

  recordNotification(matchId: number, reason: string, bidCents: number): void {
    const now = Date.now();

    this.db
      .prepare(
        `
          UPDATE matches
          SET last_notified_bid_cents = $bid,
              last_notification_reason = $reason,
              notification_count = notification_count + 1
          WHERE id = $id
        `,
      )
      .run({
        $id: matchId,
        $bid: bidCents,
        $reason: reason,
      });

    this.db
      .prepare(
        'INSERT INTO notification_events (match_id, reason, bid_cents, created_at_ms) VALUES (?, ?, ?, ?)',
      )
      .run(matchId, reason, bidCents, now);
  }

  listNotificationReasons(matchId: number): string[] {
    return (
      this.db
        .prepare(
          `
            SELECT reason
            FROM notification_events
            WHERE match_id = ?
            ORDER BY created_at_ms ASC
          `,
        )
        .all(matchId) as Array<{ reason: string }>
    ).map((row) => row.reason);
  }

  getDashboardState(): DashboardState {
    const bargainThresholdSetting = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get('default_bargain_threshold') as { value: string } | null;
    const notificationReasonStmt = this.db.prepare(
      `
        SELECT reason
        FROM notification_events
        WHERE match_id = ?
        ORDER BY created_at_ms ASC
      `,
    );
    const recentMatches = this.db
      .query(
        `
          SELECT
            w.id AS watch_id,
            w.title AS watch_title,
            m.id AS match_id,
            m.role AS role,
            m.qualifies AS qualifies,
            m.linked_watchlist AS linked_watchlist,
            m.notification_policy AS notification_policy,
            m.selection_reason AS selection_reason,
            l.title AS lot_title,
            l.url AS lot_url,
            l.current_bid_cents AS bid_cents,
            m.ratio AS ratio,
            l.minutes_remaining AS minutes_remaining,
            m.last_matched_at_ms AS updated_at_ms,
            m.last_notification_reason AS last_notification_reason,
            m.notification_count AS notification_count
          FROM matches m
          JOIN watch_products w ON w.id = m.watch_id
          JOIN hibid_lots l ON l.lot_id = m.lot_id
          ORDER BY m.last_matched_at_ms DESC
          LIMIT 30
        `,
      )
      .all() as Array<{
        watch_id: number;
        watch_title: string;
        match_id: number;
        role: MatchRole;
        qualifies: number;
        linked_watchlist: number;
        notification_policy: MatchNotificationPolicy;
        selection_reason: string | null;
        lot_title: string;
        lot_url: string;
        bid_cents: number;
        ratio: number;
        minutes_remaining: number | null;
        updated_at_ms: number;
        last_notification_reason: string | null;
        notification_count: number;
      }>;
    const recentSearchDecisions = this.db
      .query(
        `
          SELECT
            s.watch_id AS watch_id,
            w.title AS watch_title,
            s.searched_at_ms AS searched_at_ms,
            s.candidate_count AS candidate_count,
            l.url AS promoted_lot_url,
            l.title AS promoted_lot_title,
            s.decision_reason AS decision_reason
          FROM search_decisions s
          JOIN watch_products w ON w.id = s.watch_id
          LEFT JOIN hibid_lots l ON l.lot_id = s.promoted_lot_id
          ORDER BY s.searched_at_ms DESC
          LIMIT 20
        `,
      )
      .all() as Array<{
      watch_id: number;
      watch_title: string;
      searched_at_ms: number;
      candidate_count: number;
      promoted_lot_url: string | null;
      promoted_lot_title: string | null;
      decision_reason: string;
    }>;
    const recentNotifications = this.db
      .query(
        `
          SELECT
            w.id AS watch_id,
            w.title AS watch_title,
            l.title AS lot_title,
            l.url AS lot_url,
            n.reason AS reason,
            n.bid_cents AS bid_cents,
            n.created_at_ms AS created_at_ms
          FROM notification_events n
          JOIN matches m ON m.id = n.match_id
          JOIN watch_products w ON w.id = m.watch_id
          JOIN hibid_lots l ON l.lot_id = m.lot_id
          ORDER BY n.created_at_ms DESC
          LIMIT 30
        `,
      )
      .all() as Array<{
      watch_id: number;
      watch_title: string;
      lot_title: string;
      lot_url: string;
      reason: string;
      bid_cents: number;
      created_at_ms: number;
    }>;

    return {
      defaults: {
        bargainThreshold: Number(bargainThresholdSetting?.value ?? 0.7),
      },
      watches: this.listWatches(),
      recentMatches: recentMatches.map((row) => ({
        matchId: row.match_id,
        watchId: row.watch_id,
        watchTitle: row.watch_title,
        role: row.role,
        qualifies: row.qualifies === 1,
        linkedWatchlist: row.linked_watchlist === 1,
        notificationPolicy: row.notification_policy,
        selectionReason: row.selection_reason,
        lotTitle: row.lot_title,
        lotUrl: row.lot_url,
        bidCents: row.bid_cents,
        ratio: row.ratio,
        minutesRemaining: row.minutes_remaining,
        updatedAtMs: row.updated_at_ms,
        lastNotificationReason: row.last_notification_reason,
        notificationCount: row.notification_count,
        notificationReasons: (
          notificationReasonStmt.all(row.match_id) as Array<{ reason: string }>
        ).map((entry) => entry.reason),
      })),
      recentSearchDecisions: recentSearchDecisions.map((row) => ({
        watchId: row.watch_id,
        watchTitle: row.watch_title,
        searchedAtMs: row.searched_at_ms,
        candidateCount: row.candidate_count,
        promotedLotUrl: row.promoted_lot_url,
        promotedLotTitle: row.promoted_lot_title,
        decisionReason: row.decision_reason,
      })),
      recentNotifications: recentNotifications.map((row) => ({
        watchId: row.watch_id,
        watchTitle: row.watch_title,
        lotTitle: row.lot_title,
        lotUrl: row.lot_url,
        reason: row.reason,
        bidCents: row.bid_cents,
        createdAtMs: row.created_at_ms,
      })),
      latestRun: this.getLatestScan(),
      ntfy: this.getNtfySettings(),
    };
  }
}
