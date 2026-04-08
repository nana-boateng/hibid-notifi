import type { AppConfig } from './config';
import type { AppDb } from './db';
import { extractLotIdFromUrl, scrapeLotsByDirectUrls, scrapeLotsByKeywords } from './hibid';
import { sendNtfyNotification } from './notify';
import { extractMatchTokensFromTitle, extractModelFromTitle } from './product-resolver';
import type { HibidLot, ScanSummary, WatchProduct } from './types';

const NOTIFICATION_CHECKPOINTS = [60, 45, 30, 15] as const;
const URGENT_FINAL_WARNING_MINUTES = 5;
const SECONDARY_FINAL_WARNING_MINUTES = 15;
const DEAL_LOST_REASON = 'deal_lost';
const URGENT_FINAL_WARNING_REASON = 'urgent_under_5';
const SECONDARY_FINAL_REASON = 'secondary_15';

function sharedTokenCount(left: string[], right: string[]): number {
  const rightSet = new Set(right);
  return left.filter((token) => rightSet.has(token)).length;
}

function keywordMatch(watch: WatchProduct, lotTitle: string): boolean {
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

  if (overlapCount >= 2) {
    return true;
  }

  return false;
}

function scoreCandidate(watch: WatchProduct, lot: HibidLot): number {
  const urgencyScore = lot.minutesRemaining ?? Number.MAX_SAFE_INTEGER;
  const ratio = lot.currentBidCents / watch.referencePriceCents;
  return urgencyScore * 1_000_000 + ratio;
}

function bargainThresholdForWatch(watch: WatchProduct, config: AppConfig): number {
  return watch.bargainThreshold ?? config.bargainThreshold;
}

export function isGoodDeal(input: {
  bidCents: number;
  referencePriceCents: number;
  bargainThreshold: number;
}): boolean {
  return input.referencePriceCents > 0 && input.bidCents / input.referencePriceCents < input.bargainThreshold;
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
  return (
    [...lots].sort((left, right) => scoreCandidate(watch, left) - scoreCandidate(watch, right))[0] ??
    null
  );
}

function notificationReasonForCheckpoint(checkpoint: (typeof NOTIFICATION_CHECKPOINTS)[number]): string {
  return `checkpoint_${checkpoint}`;
}

function notificationPriorityForCheckpoint(checkpoint: number): '3' | '4' {
  return checkpoint <= 15 ? '4' : '3';
}

function notificationTitleForReason(reason: string): string {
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

function notificationPriorityForReason(reason: string): '3' | '4' {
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

function targetUrlForWatch(watch: WatchProduct): string | null {
  return watch.targetLotUrl ?? watch.hibidUrls[0] ?? null;
}

function selectionReasonForCandidate(args: {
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

interface ScanServiceDeps {
  scrapeLotsByDirectUrls: typeof scrapeLotsByDirectUrls;
  scrapeLotsByKeywords: typeof scrapeLotsByKeywords;
  sendNotification: typeof sendNtfyNotification;
}

export class ScanService {
  private isRunning = false;
  private readonly deps: ScanServiceDeps;

  constructor(
    private readonly db: AppDb,
    private readonly config: AppConfig,
    deps?: Partial<ScanServiceDeps>,
  ) {
    this.deps = {
      scrapeLotsByDirectUrls,
      scrapeLotsByKeywords,
      sendNotification: sendNtfyNotification,
      ...deps,
    };
  }

  async runScan(): Promise<ScanSummary> {
    if (this.isRunning) {
      throw new Error('Scan already in progress');
    }
    this.isRunning = true;

    const startedAtMs = Date.now();
    const runId = this.db.startScanRun(startedAtMs);

    try {
      const watches = this.db
        .listActiveWatches()
        .filter((watch) => watch.referencePriceCents >= this.config.bigTicketMinCents);

      const watchingWatches = watches.filter((watch) => watch.mode === 'watching');
      const searchingWatches = watches.filter((watch) => watch.mode === 'searching');
      const watchesDueForSearch = searchingWatches.filter(
        (watch) =>
          watch.lastSearchAtMs === null ||
          startedAtMs - watch.lastSearchAtMs >= this.config.searchIntervalMs,
      );

      const searchKeywords = Array.from(
        new Set(
          watchesDueForSearch.flatMap((watch) => watch.keywords.map((keyword) => keyword.toLowerCase())),
        ),
      );

      const searchLots =
        searchKeywords.length > 0
          ? await this.deps.scrapeLotsByKeywords(this.config, searchKeywords)
          : [];

      const allLots = new Map<string, HibidLot>();
      for (const lot of searchLots) {
        allLots.set(lot.lotId, lot);
        this.db.upsertLot(lot);
      }

      let totalCandidates = 0;
      let totalNotified = 0;
      const ntfy = this.db.getNtfySettings();

      for (const watch of watchesDueForSearch) {
        const discoverLots = searchLots
          .filter((lot) => keywordMatch(watch, lot.title))
          .sort((left, right) => scoreCandidate(watch, left) - scoreCandidate(watch, right));
        const trackedMatchLots = discoverLots.filter((lot) => lotMatchesWatchIntent(watch, lot.title));

        const qualifyingTrackedLots = trackedMatchLots.filter((lot) =>
          isGoodDeal({
            bidCents: lot.currentBidCents,
            referencePriceCents: watch.referencePriceCents,
            bargainThreshold: bargainThresholdForWatch(watch, this.config),
          }),
        );
        const trackedLotIds = new Set(trackedMatchLots.map((lot) => lot.lotId));
        const qualifyingDiscoverLots = discoverLots.filter(
          (lot) =>
            !trackedLotIds.has(lot.lotId) &&
            isGoodDeal({
              bidCents: lot.currentBidCents,
              referencePriceCents: watch.referencePriceCents,
              bargainThreshold: bargainThresholdForWatch(watch, this.config),
            }),
        );

        const primaryCandidate = pickPrimaryCandidate(watch, qualifyingTrackedLots);
        const primaryLotId = primaryCandidate?.lotId ?? null;
        const qualifyingTrackedLotIds = new Set(qualifyingTrackedLots.map((lot) => lot.lotId));
        const qualifyingDiscoverLotIds = new Set(qualifyingDiscoverLots.map((lot) => lot.lotId));
        const secondaryLotIds = new Set(
          qualifyingTrackedLots
            .filter((lot) => lot.lotId !== primaryLotId)
            .map((lot) => lot.lotId),
        );

        for (const lot of discoverLots) {
          this.db.touchMatch({
            watchId: watch.id,
            lotId: lot.lotId,
            ratio: lot.currentBidCents / watch.referencePriceCents,
            minutesRemaining: lot.minutesRemaining,
          });

          const qualifies =
            qualifyingTrackedLotIds.has(lot.lotId) || qualifyingDiscoverLotIds.has(lot.lotId);
          const isDiscoverOnly = qualifyingDiscoverLotIds.has(lot.lotId);
          const role =
            lot.lotId === primaryLotId
              ? 'primary'
              : secondaryLotIds.has(lot.lotId)
                ? 'secondary'
                : 'discover';
          const notificationPolicy =
            role === 'primary'
              ? 'primary_checkpoints'
              : role === 'secondary'
                ? 'secondary_final'
                : 'none';

          this.db.classifyMatch({
            watchId: watch.id,
            lotId: lot.lotId,
            role,
            qualifies,
            notificationPolicy,
            selectionReason: selectionReasonForCandidate({
              role,
              qualifies,
              discoverOnly: isDiscoverOnly,
            }),
          });
        }

        const decisionReason = primaryCandidate
          ? 'promoted_primary_target_by_lowest_minutes_then_discount'
          : qualifyingDiscoverLots.length > 0
            ? 'discover_candidates_found_waiting_for_manual_promotion'
            : trackedMatchLots.length > 0
            ? 'matching_candidates_found_but_none_qualified'
            : 'no_matching_candidates';

        this.db.updateWatchLifecycle({
          id: watch.id,
          mode: primaryCandidate ? 'watching' : 'searching',
          targetLotUrl: primaryCandidate?.url ?? null,
          lastSearchAtMs: startedAtMs,
        });
        this.db.recordSearchDecision({
          watchId: watch.id,
          searchedAtMs: startedAtMs,
          candidateCount: qualifyingTrackedLots.length + qualifyingDiscoverLots.length,
          promotedLotId: primaryCandidate?.lotId ?? null,
          decisionReason,
        });

        if (qualifyingTrackedLots.length > 0 || qualifyingDiscoverLots.length > 0) {
          totalCandidates += qualifyingTrackedLots.length + qualifyingDiscoverLots.length;
        }
      }

      const trackedMatches = this.db.listTrackedMatches();
      const watchTargetUrls = Array.from(
        new Set([
          ...watchingWatches.map((watch) => targetUrlForWatch(watch)).filter(Boolean),
          ...trackedMatches.map((match) => match.lotUrl),
        ]),
      ) as string[];
      const watchLots =
        watchTargetUrls.length > 0
          ? await this.deps.scrapeLotsByDirectUrls(this.config, watchTargetUrls)
          : [];

      for (const lot of watchLots) {
        allLots.set(lot.lotId, lot);
        this.db.upsertLot(lot);
      }

      const refreshedWatchingWatches = this.db
        .listActiveWatches()
        .filter(
          (watch) =>
            watch.mode === 'watching' && watch.referencePriceCents >= this.config.bigTicketMinCents,
        );
      const trackedMatchesByWatchId = new Map<number, typeof trackedMatches>();
      for (const match of trackedMatches) {
        const existing = trackedMatchesByWatchId.get(match.watchId) ?? [];
        existing.push(match);
        trackedMatchesByWatchId.set(match.watchId, existing);
      }

      for (const watch of refreshedWatchingWatches) {
        const targetUrl = targetUrlForWatch(watch);
        const targetLotId = targetUrl ? extractLotIdFromUrl(targetUrl) : null;
        const trackedContexts = [...(trackedMatchesByWatchId.get(watch.id) ?? [])];

        if (targetLotId && !trackedContexts.some((context) => context.lotId === targetLotId)) {
          trackedContexts.push({
            matchId: -1,
            watchId: watch.id,
            watchTitle: watch.title,
            referencePriceCents: watch.referencePriceCents,
            bargainThreshold: watch.bargainThreshold,
            lotId: targetLotId,
            lotUrl: targetUrl ?? '',
            role: 'primary',
            notificationPolicy: 'primary_checkpoints',
          });
        }

        if (trackedContexts.length === 0) {
          continue;
        }

        const trackedLots = trackedContexts
          .map((context) => ({ context, lot: allLots.get(context.lotId) ?? null }))
          .filter((entry): entry is { context: (typeof trackedContexts)[number]; lot: HibidLot } => entry.lot !== null);

        if (trackedLots.length === 0) {
          continue;
        }

        const qualifyingTrackedLots = trackedLots.filter(({ lot }) =>
          isGoodDeal({
            bidCents: lot.currentBidCents,
            referencePriceCents: watch.referencePriceCents,
            bargainThreshold: bargainThresholdForWatch(watch, this.config),
          }),
        );

        const nextPrimaryLot = pickPrimaryCandidate(
          watch,
          qualifyingTrackedLots.map((entry) => entry.lot),
        );
        const nextPrimaryLotId = nextPrimaryLot?.lotId ?? null;
        const qualifyingTrackedLotIds = new Set(
          qualifyingTrackedLots.map((entry) => entry.lot.lotId),
        );
        const secondaryQualifyingLotIds = new Set(
          [...qualifyingTrackedLotIds].filter((lotId) => lotId !== nextPrimaryLotId),
        );

        for (const { context, lot } of trackedLots) {
          const ratio = lot.currentBidCents / watch.referencePriceCents;
          const matchId = this.db.touchMatch({
            watchId: watch.id,
            lotId: lot.lotId,
            ratio,
            minutesRemaining: lot.minutesRemaining,
          });

          const qualifies = qualifyingTrackedLotIds.has(lot.lotId);
          const nextRole =
            lot.lotId === nextPrimaryLotId
              ? 'primary'
              : secondaryQualifyingLotIds.has(lot.lotId)
                ? 'secondary'
                : 'discover';
          const nextPolicy =
            nextRole === 'primary'
              ? 'primary_checkpoints'
              : nextRole === 'secondary'
                ? 'secondary_final'
                : 'none';

          this.db.classifyMatch({
            watchId: watch.id,
            lotId: lot.lotId,
            role: nextRole,
            qualifies,
            notificationPolicy: nextPolicy,
            selectionReason: selectionReasonForCandidate({ role: nextRole, qualifies }),
          });

          const sentReasons = this.db.listNotificationReasons(matchId);

          if (!qualifies && context.role !== 'discover' && !sentReasons.includes(DEAL_LOST_REASON)) {
            const body = [
              `${lot.title}`,
              `Watch: ${watch.title}`,
              `Bid: $${(lot.currentBidCents / 100).toFixed(2)} (${(ratio * 100).toFixed(1)}% of reference)`,
              'Status: no longer qualifies as a bargain',
              'Next step: removed from active tracking until it qualifies again',
              lot.url,
            ].join('\n');

            await this.deps.sendNotification({
              settings: ntfy,
              title: notificationTitleForReason(DEAL_LOST_REASON),
              message: body,
              clickUrl: lot.url,
              priority: notificationPriorityForReason(DEAL_LOST_REASON),
            });

            this.db.recordNotification(matchId, DEAL_LOST_REASON, lot.currentBidCents);
            totalNotified += 1;
          }
        }

        if (!nextPrimaryLot) {
          this.db.updateWatchLifecycle({
            id: watch.id,
            mode: 'searching',
            targetLotUrl: null,
            lastSearchAtMs: null,
          });
          continue;
        }

        this.db.updateWatchLifecycle({
          id: watch.id,
          mode: 'watching',
          targetLotUrl: nextPrimaryLot.url,
        });

        totalCandidates += qualifyingTrackedLots.length;

        for (const { context, lot } of trackedLots) {
          if (lot.minutesRemaining === null || lot.minutesRemaining > this.config.maxEndingMinutes) {
            continue;
          }

          const matchId = this.db.getMatchState(watch.id, lot.lotId)?.id;
          if (!matchId) {
            continue;
          }

          const sentReasons = this.db.listNotificationReasons(matchId);
          const ratio = lot.currentBidCents / watch.referencePriceCents;

          if (lot.lotId === nextPrimaryLotId) {
            const dueReasons = dueNotificationReasons({
              minutesRemaining: lot.minutesRemaining,
              sentReasons,
            });

            for (const reason of dueReasons) {
              const reasonLabel =
                reason === URGENT_FINAL_WARNING_REASON
                  ? `< ${URGENT_FINAL_WARNING_MINUTES} min`
                  : `Checkpoint: ${reason.replace('checkpoint_', '')} min`;
              const body = [
                `${lot.title}`,
                `Watch: ${watch.title}`,
                `Bid: $${(lot.currentBidCents / 100).toFixed(2)} (${(ratio * 100).toFixed(1)}% of reference)`,
                `Time left: ${lot.minutesRemaining} min`,
                reasonLabel,
                lot.url,
              ].join('\n');

              await this.deps.sendNotification({
                settings: ntfy,
                title: notificationTitleForReason(reason),
                message: body,
                clickUrl: lot.url,
                priority: notificationPriorityForReason(reason),
              });

              this.db.recordNotification(matchId, reason, lot.currentBidCents);
              totalNotified += 1;
            }
            continue;
          }

          if (
            secondaryQualifyingLotIds.has(lot.lotId) &&
            lot.minutesRemaining <= SECONDARY_FINAL_WARNING_MINUTES &&
            !sentReasons.includes(SECONDARY_FINAL_REASON)
          ) {
            const siblingUrls = qualifyingTrackedLots
              .map((entry) => entry.lot.url)
              .filter((url) => url !== lot.url)
              .slice(0, 5);
            const body = [
              `${lot.title}`,
              `Watch: ${watch.title}`,
              `Bid: $${(lot.currentBidCents / 100).toFixed(2)} (${(ratio * 100).toFixed(1)}% of reference)`,
              `Time left: ${lot.minutesRemaining} min`,
              'Role: backup tracked listing',
              siblingUrls.length > 0 ? `Other tracked listings:\n${siblingUrls.join('\n')}` : null,
              lot.url,
            ]
              .filter(Boolean)
              .join('\n');

            await this.deps.sendNotification({
              settings: ntfy,
              title: notificationTitleForReason(SECONDARY_FINAL_REASON),
              message: body,
              clickUrl: lot.url,
              priority: notificationPriorityForReason(SECONDARY_FINAL_REASON),
            });

            this.db.recordNotification(matchId, SECONDARY_FINAL_REASON, lot.currentBidCents);
            totalNotified += 1;
          }
        }
      }

      const summary: ScanSummary = {
        runId,
        startedAtMs,
        finishedAtMs: Date.now(),
        totalLots: allLots.size,
        totalCandidates,
        totalNotified,
        status: 'ok',
        errorMessage: null,
      };

      this.db.finishScanRun(summary);
      return summary;
    } catch (error) {
      const summary: ScanSummary = {
        runId,
        startedAtMs,
        finishedAtMs: Date.now(),
        totalLots: 0,
        totalCandidates: 0,
        totalNotified: 0,
        status: 'error',
        errorMessage: error instanceof Error ? error.message : 'Unknown scan error',
      };
      this.db.finishScanRun(summary);
      throw error;
    } finally {
      this.isRunning = false;
    }
  }
}
