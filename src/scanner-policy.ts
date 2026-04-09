import type { AppConfig } from './config';
import { extractMatchTokensFromTitle, extractModelFromTitle } from './product-resolver';
import type { HibidLot, WatchProduct } from './types';

export const NOTIFICATION_CHECKPOINTS = [60, 45, 30, 15] as const;
export const URGENT_FINAL_WARNING_MINUTES = 5;
export const SECONDARY_FINAL_WARNING_MINUTES = 15;
export const DEAL_LOST_REASON = 'deal_lost';
export const URGENT_FINAL_WARNING_REASON = 'urgent_under_5';
export const SECONDARY_FINAL_REASON = 'secondary_15';

function sharedTokenCount(left: string[], right: string[]): number {
  const rightSet = new Set(right);
  return left.filter((token) => rightSet.has(token)).length;
}

export function keywordMatch(watch: WatchProduct, lotTitle: string): boolean {
  const loweredTitle = lotTitle.toLowerCase();
  return watch.keywords.some((keyword) => loweredTitle.includes(keyword.toLowerCase()));
}

export function lotMatchesWatchIntent(watch: WatchProduct, lotTitle: string): boolean {
  const watchTokens = extractMatchTokensFromTitle(watch.title);
  const lotTokens = extractMatchTokensFromTitle(lotTitle);

  const watchModel = extractModelFromTitle(watch.title)?.toLowerCase() ?? null;
  const lotModel = extractModelFromTitle(lotTitle)?.toLowerCase() ?? null;
  const overlapCount = sharedTokenCount(watchTokens, lotTokens);

  if (watchModel && lotModel) {
    const brandOverlap = overlapCount >= 1;
    return watchModel === lotModel && brandOverlap;
  }

  return overlapCount >= 2;
}

function scoreCandidate(watch: WatchProduct, lot: HibidLot): number {
  const urgencyScore = lot.minutesRemaining ?? Number.MAX_SAFE_INTEGER;
  const ratio = lot.currentBidCents / watch.referencePriceCents;
  return urgencyScore * 1_000_000 + ratio;
}

export function sortLotsByCandidatePriority(watch: WatchProduct, lots: HibidLot[]): HibidLot[] {
  return [...lots].sort((left, right) => scoreCandidate(watch, left) - scoreCandidate(watch, right));
}

export function bargainThresholdForWatch(watch: WatchProduct, config: AppConfig): number {
  return watch.bargainThreshold ?? config.bargainThreshold;
}

export function isGoodDeal(input: {
  bidCents: number;
  referencePriceCents: number;
  bargainThreshold: number;
}): boolean {
  return input.referencePriceCents > 0 && input.bidCents / input.referencePriceCents < input.bargainThreshold;
}

function notificationReasonForCheckpoint(checkpoint: (typeof NOTIFICATION_CHECKPOINTS)[number]): string {
  return `checkpoint_${checkpoint}`;
}

export function dueNotificationCheckpoints(input: {
  minutesRemaining: number | null;
  sentReasons: string[];
}): Array<(typeof NOTIFICATION_CHECKPOINTS)[number]> {
  if (input.minutesRemaining === null) {
    return [];
  }

  const minutesRemaining = input.minutesRemaining;
  const sent = new Set(input.sentReasons);
  return NOTIFICATION_CHECKPOINTS.filter(
    (checkpoint) =>
      minutesRemaining <= checkpoint && !sent.has(notificationReasonForCheckpoint(checkpoint)),
  );
}

export function dueNotificationReasons(input: {
  minutesRemaining: number | null;
  sentReasons: string[];
}): string[] {
  if (input.minutesRemaining === null) {
    return [];
  }

  if (
    input.minutesRemaining < URGENT_FINAL_WARNING_MINUTES &&
    !input.sentReasons.some((reason) => reason.startsWith('checkpoint_')) &&
    !input.sentReasons.includes(URGENT_FINAL_WARNING_REASON)
  ) {
    return [URGENT_FINAL_WARNING_REASON];
  }

  return dueNotificationCheckpoints(input).map((checkpoint) =>
    notificationReasonForCheckpoint(checkpoint),
  );
}

export function pickPrimaryCandidate(watch: WatchProduct, lots: HibidLot[]): HibidLot | null {
  return sortLotsByCandidatePriority(watch, lots)[0] ?? null;
}

function notificationPriorityForCheckpoint(checkpoint: number): '3' | '4' {
  return checkpoint <= 15 ? '4' : '3';
}

export function notificationTitleForReason(reason: string): string {
  if (reason === URGENT_FINAL_WARNING_REASON) {
    return 'HiBid last-minute deal alert';
  }

  if (reason === SECONDARY_FINAL_REASON) {
    return 'HiBid backup deal ending soon';
  }

  if (reason === DEAL_LOST_REASON) {
    return 'HiBid deal lost';
  }

  if (reason.startsWith('checkpoint_')) {
    const checkpoint = reason.replace('checkpoint_', '');
    return `HiBid ${checkpoint}m deal alert`;
  }

  return 'HiBid deal alert';
}

export function notificationPriorityForReason(reason: string): '3' | '4' {
  if (
    reason === URGENT_FINAL_WARNING_REASON ||
    reason === SECONDARY_FINAL_REASON ||
    reason === DEAL_LOST_REASON
  ) {
    return '4';
  }

  if (reason.startsWith('checkpoint_')) {
    const checkpoint = Number(reason.replace('checkpoint_', ''));
    return notificationPriorityForCheckpoint(checkpoint);
  }

  return '3';
}

export function targetUrlForWatch(watch: WatchProduct): string | null {
  return watch.targetLotUrl ?? watch.hibidUrls[0] ?? null;
}

export function selectionReasonForCandidate(args: {
  role: 'primary' | 'secondary' | 'discover';
  qualifies: boolean;
  discoverOnly?: boolean;
}): string {
  if (args.role === 'primary') {
    return 'lowest_minutes_then_discount';
  }

  if (args.role === 'secondary') {
    return 'qualifying_backup_listing';
  }

  if (args.discoverOnly && args.qualifies) {
    return 'similar_item_discover_candidate';
  }

  return args.qualifies ? 'qualifies_but_not_promoted' : 'matching_listing_not_yet_good_deal';
}
