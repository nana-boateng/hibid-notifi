import type { Database } from 'bun:sqlite';

const SCHEMA_SQL = `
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
`;

export function migrateDatabase(db: Database): void {
  db.exec(SCHEMA_SQL);
  ensureWatchProductColumns(db);
  ensureMatchColumns(db);
  migrateFromV1(db);
}

export function seedSettings(db: Database): void {
  const defaults: Record<string, string> = {
    ntfy_server: Bun.env.NTFY_SERVER ?? 'https://ntfy.sh',
    ntfy_topic: Bun.env.NTFY_TOPIC ?? 'hibid-alerts',
    ntfy_token: Bun.env.NTFY_TOKEN ?? '',
    default_bargain_threshold: Bun.env.BARGAIN_THRESHOLD ?? '0.7',
  };

  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES ($key, $value)');

  for (const [key, value] of Object.entries(defaults)) {
    stmt.run({ $key: key, $value: value });
  }
}

function ensureWatchProductColumns(db: Database): void {
  const cols = db.query("PRAGMA table_info('watch_products')").all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((col) => col.name));

  if (!colNames.has('mode')) {
    db.exec("ALTER TABLE watch_products ADD COLUMN mode TEXT CHECK(mode IN ('searching','watching'))");
  }

  if (!colNames.has('posted_lot_url')) {
    db.exec('ALTER TABLE watch_products ADD COLUMN posted_lot_url TEXT');
  }

  if (!colNames.has('target_lot_url')) {
    db.exec('ALTER TABLE watch_products ADD COLUMN target_lot_url TEXT');
  }

  if (!colNames.has('last_search_at_ms')) {
    db.exec('ALTER TABLE watch_products ADD COLUMN last_search_at_ms INTEGER');
  }

  if (!colNames.has('bargain_threshold')) {
    db.exec('ALTER TABLE watch_products ADD COLUMN bargain_threshold REAL');
  }

  backfillWatchLifecycleDefaults(db);
}

function ensureMatchColumns(db: Database): void {
  const cols = db.query("PRAGMA table_info('matches')").all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((col) => col.name));

  if (!colNames.has('role')) {
    db.exec(
      "ALTER TABLE matches ADD COLUMN role TEXT NOT NULL DEFAULT 'discover' CHECK(role IN ('primary','secondary','discover'))",
    );
  }

  if (!colNames.has('qualifies')) {
    db.exec('ALTER TABLE matches ADD COLUMN qualifies INTEGER NOT NULL DEFAULT 0');
  }

  if (!colNames.has('linked_watchlist')) {
    db.exec('ALTER TABLE matches ADD COLUMN linked_watchlist INTEGER NOT NULL DEFAULT 1');
  }

  if (!colNames.has('notification_policy')) {
    db.exec(
      "ALTER TABLE matches ADD COLUMN notification_policy TEXT NOT NULL DEFAULT 'none' CHECK(notification_policy IN ('primary_checkpoints','secondary_final','none'))",
    );
  }

  if (!colNames.has('selection_reason')) {
    db.exec('ALTER TABLE matches ADD COLUMN selection_reason TEXT');
  }
}

function backfillWatchLifecycleDefaults(db: Database): void {
  db.exec(`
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

  db.exec(`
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

  db.exec(`
    UPDATE watch_products
    SET target_lot_url = COALESCE(target_lot_url, posted_lot_url)
    WHERE target_lot_url IS NULL
      AND posted_lot_url IS NOT NULL
  `);
}

function migrateFromV1(db: Database): void {
  try {
    const cols = db.query("PRAGMA table_info('watch_products')").all() as Array<{ name: string }>;
    const colNames = cols.map((col) => col.name);
    if (!colNames.includes('amazon_url') && !colNames.includes('asin')) {
      return;
    }
  } catch {
    return;
  }

  const count = db.query('SELECT COUNT(*) AS cnt FROM watch_source_urls').get() as { cnt: number } | null;
  if (count && count.cnt > 0) {
    return;
  }

  try {
    db.exec(`
      INSERT OR IGNORE INTO watch_source_urls (watch_id, url)
      SELECT id, amazon_url FROM watch_products WHERE amazon_url IS NOT NULL AND amazon_url != ''
    `);
  } catch {
    // Column doesn't exist — nothing to migrate
  }
}
