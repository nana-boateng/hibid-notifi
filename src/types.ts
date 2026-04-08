export type WatchMode = 'searching' | 'watching';
export type MatchRole = 'primary' | 'secondary' | 'discover';
export type MatchNotificationPolicy = 'primary_checkpoints' | 'secondary_final' | 'none';

export interface WatchProduct {
  id: number;
  title: string;
  referencePriceCents: number;
  priceSource: 'auto' | 'manual';
  bargainThreshold: number | null;
  mode: WatchMode;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
  sourceUrls: string[];
  hibidUrls: string[];
  keywords: string[];
  postedLotUrl: string | null;
  targetLotUrl: string | null;
  lastSearchAtMs: number | null;
}

export interface HibidLot {
  lotId: string;
  title: string;
  url: string;
  currentBidCents: number;
  minutesRemaining: number | null;
  endAtMs: number | null;
}

export interface MatchCandidate {
  watchId: number;
  lot: HibidLot;
  bargainRatio: number;
}

export interface NtfySettings {
  server: string;
  topic: string;
  token: string;
}

export interface ScanSummary {
  runId: number;
  startedAtMs: number;
  finishedAtMs: number;
  totalLots: number;
  totalCandidates: number;
  totalNotified: number;
  status: 'ok' | 'error';
  errorMessage: string | null;
}

export interface DashboardState {
  defaults: {
    bargainThreshold: number;
  };
  watches: WatchProduct[];
  recentMatches: Array<{
    matchId: number;
    watchId: number;
    watchTitle: string;
    role: MatchRole;
    qualifies: boolean;
    linkedWatchlist: boolean;
    notificationPolicy: MatchNotificationPolicy;
    selectionReason: string | null;
    lotTitle: string;
    lotUrl: string;
    bidCents: number;
    ratio: number;
    minutesRemaining: number | null;
    updatedAtMs: number;
    lastNotificationReason: string | null;
    notificationCount: number;
    notificationReasons: string[];
  }>;
  recentSearchDecisions: Array<{
    watchId: number;
    watchTitle: string;
    searchedAtMs: number;
    candidateCount: number;
    promotedLotUrl: string | null;
    promotedLotTitle: string | null;
    decisionReason: string;
  }>;
  recentNotifications: Array<{
    watchId: number;
    watchTitle: string;
    lotTitle: string;
    lotUrl: string;
    reason: string;
    bidCents: number;
    createdAtMs: number;
  }>;
  latestRun: ScanSummary | null;
  ntfy: NtfySettings;
}
