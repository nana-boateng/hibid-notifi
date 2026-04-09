import type { Database } from 'bun:sqlite';
import type {
  DashboardState,
  MatchNotificationPolicy,
  MatchRole,
  NtfySettings,
  ScanSummary,
  WatchProduct,
} from './types';

export function getDashboardState(args: {
  db: Database;
  listWatches: () => WatchProduct[];
  getLatestScan: () => ScanSummary | null;
  getNtfySettings: () => NtfySettings;
}): DashboardState {
  const bargainThresholdSetting = args.db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .get('default_bargain_threshold') as { value: string } | null;
  const notificationReasonStmt = args.db.prepare(
    `
      SELECT reason
      FROM notification_events
      WHERE match_id = ?
      ORDER BY created_at_ms ASC
    `,
  );
  const recentMatches = args.db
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
  const recentSearchDecisions = args.db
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
  const recentNotifications = args.db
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
    watches: args.listWatches(),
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
      notificationReasons: (notificationReasonStmt.all(row.match_id) as Array<{ reason: string }>).map(
        (entry) => entry.reason,
      ),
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
    latestRun: args.getLatestScan(),
    ntfy: args.getNtfySettings(),
  };
}
