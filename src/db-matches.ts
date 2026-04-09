import type { Database } from 'bun:sqlite';
import type { MatchNotificationPolicy, MatchRole, WatchMode } from './types';

export interface MatchState {
  id: number;
  lastNotifiedBidCents: number | null;
  lastReason: string | null;
  notificationCount: number;
}

export interface TrackedMatchRow {
  matchId: number;
  watchId: number;
  watchTitle: string;
  referencePriceCents: number;
  bargainThreshold: number | null;
  lotId: string;
  lotUrl: string;
  role: MatchRole;
  notificationPolicy: MatchNotificationPolicy;
}

export interface MatchByIdRow {
  matchId: number;
  watchId: number;
  lotId: string;
  lotUrl: string;
  qualifies: boolean;
  role: MatchRole;
}

export function getMatchState(db: Database, watchId: number, lotId: string): MatchState | null {
  const row = db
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

export function touchMatch(
  db: Database,
  input: {
    watchId: number;
    lotId: string;
    ratio: number;
    minutesRemaining: number | null;
  },
): number {
  const now = Date.now();
  db.prepare(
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
  ).run({
    $watch_id: input.watchId,
    $lot_id: input.lotId,
    $ratio: input.ratio,
    $minutes_remaining: input.minutesRemaining,
    $now: now,
  });

  const row = db
    .prepare('SELECT id FROM matches WHERE watch_id = ? AND lot_id = ?')
    .get(input.watchId, input.lotId) as { id: number } | null;

  if (!row) {
    throw new Error('Failed to touch match state');
  }
  return row.id;
}

export function classifyMatch(
  db: Database,
  input: {
    watchId: number;
    lotId: string;
    role: MatchRole;
    qualifies: boolean;
    linkedWatchlist?: boolean;
    notificationPolicy: MatchNotificationPolicy;
    selectionReason: string | null;
  },
): void {
  db.prepare(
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
  ).run({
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

export function setMatchLinkedWatchlist(db: Database, matchId: number, linkedWatchlist: boolean): void {
  db.prepare(
    `
      UPDATE matches
      SET linked_watchlist = $linked_watchlist
      WHERE id = $id
    `,
  ).run({
    $id: matchId,
    $linked_watchlist: linkedWatchlist ? 1 : 0,
  });
}

export function getMatchById(db: Database, matchId: number): MatchByIdRow | null {
  const row = db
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

export function promoteMatchToPrimary(
  db: Database,
  input: {
    matchId: number;
    linkedWatchlist: boolean;
    updateWatchLifecycle: (payload: {
      id: number;
      mode: WatchMode;
      postedLotUrl?: string | null;
      targetLotUrl?: string | null;
      lastSearchAtMs?: number | null;
    }) => void;
  },
): { watchId: number; lotUrl: string } | null {
  const match = getMatchById(db, input.matchId);
  if (!match || !match.qualifies) {
    return null;
  }

  db.prepare(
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
  ).run({
    $match_id: match.matchId,
    $watch_id: match.watchId,
    $linked_watchlist: input.linkedWatchlist ? 1 : 0,
  });

  input.updateWatchLifecycle({
    id: match.watchId,
    mode: 'watching',
    targetLotUrl: match.lotUrl,
  });

  return {
    watchId: match.watchId,
    lotUrl: match.lotUrl,
  };
}

export function recordSearchDecision(
  db: Database,
  input: {
    watchId: number;
    searchedAtMs: number;
    candidateCount: number;
    promotedLotId: string | null;
    decisionReason: string;
  },
): void {
  db.prepare(
    `
      INSERT INTO search_decisions
        (watch_id, searched_at_ms, candidate_count, promoted_lot_id, decision_reason)
      VALUES
        ($watch_id, $searched_at_ms, $candidate_count, $promoted_lot_id, $decision_reason)
    `,
  ).run({
    $watch_id: input.watchId,
    $searched_at_ms: input.searchedAtMs,
    $candidate_count: input.candidateCount,
    $promoted_lot_id: input.promotedLotId,
    $decision_reason: input.decisionReason,
  });
}

export function listTrackedMatches(db: Database): TrackedMatchRow[] {
  return db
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
    .all() as TrackedMatchRow[];
}

export function recordNotification(db: Database, matchId: number, reason: string, bidCents: number): void {
  const now = Date.now();

  db.prepare(
    `
      UPDATE matches
      SET last_notified_bid_cents = $bid,
          last_notification_reason = $reason,
          notification_count = notification_count + 1
      WHERE id = $id
    `,
  ).run({
    $id: matchId,
    $bid: bidCents,
    $reason: reason,
  });

  db.prepare(
    'INSERT INTO notification_events (match_id, reason, bid_cents, created_at_ms) VALUES (?, ?, ?, ?)',
  ).run(matchId, reason, bidCents, now);
}

export function listNotificationReasons(db: Database, matchId: number): string[] {
  return (
    db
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
