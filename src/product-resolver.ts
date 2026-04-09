/**
 * Generic product URL resolver — works with Amazon, Best Buy, Walmart, etc.
 * Fetches page HTML, extracts title + price + brand/model metadata.
 * When auto-resolve fails (e.g. Amazon bot detection), degrades gracefully
 * with per-URL status so the frontend can prompt for manual entry.
 */

import {
  extractMatchTokensFromTitle,
  extractModelFromTitle,
  generateKeywords,
  generateKeywordsFromTitle,
} from './product-resolver-keywords';
import type { AnalysisResult, ResolvedUrl } from './product-resolver-types';
import { extractAsinFromUrl, isValidAsin, resolveUrl } from './product-resolver-url';

export type { AnalysisResult, ResolvedUrl } from './product-resolver-types';
export {
  extractAsinFromUrl,
  extractMatchTokensFromTitle,
  extractModelFromTitle,
  generateKeywords,
  generateKeywordsFromTitle,
  isValidAsin,
  resolveUrl,
};

export async function analyzeUrls(input: {
  urls: string[];
  manualAsin: string | null;
  manualTitle: string | null;
  manualReferencePriceDollars: number | null;
}): Promise<AnalysisResult> {
  if (input.urls.length === 0 && !input.manualAsin) {
    throw new Error('At least one URL or an ASIN is required');
  }

  // If user provided a manual ASIN without an Amazon URL, create one
  const urls = [...input.urls];
  if (input.manualAsin && isValidAsin(input.manualAsin)) {
    const asin = input.manualAsin.trim().toUpperCase();
    const alreadyHasAmazon = urls.some((url) => extractAsinFromUrl(url) === asin);
    if (!alreadyHasAmazon) {
      urls.push(`https://www.amazon.ca/dp/${asin}`);
    }
  }

  const resolved = await Promise.all(
    urls.map((url) => resolveUrl(url)),
  );

  const keywords = generateKeywords(resolved);

  const titles = resolved
    .map((entry) => entry.title)
    .filter((title): title is string => title !== null);
  const autoTitle = titles[0] ?? null;

  const prices = resolved
    .map((entry) => entry.priceCents)
    .filter((price): price is number => price !== null && price > 0)
    .sort((a, b) => a - b);

  let referencePriceCents: number | null = null;
  let priceSource: 'auto' | 'manual' = 'auto';

  if (prices.length > 0) {
    const mid = Math.floor(prices.length / 2);
    referencePriceCents =
      prices.length % 2 === 0
        ? Math.round(((prices[mid - 1] ?? 0) + (prices[mid] ?? 0)) / 2)
        : (prices[mid] ?? null);
  }

  if (
    input.manualReferencePriceDollars !== null &&
    Number.isFinite(input.manualReferencePriceDollars) &&
    input.manualReferencePriceDollars > 0
  ) {
    referencePriceCents = Math.round(input.manualReferencePriceDollars * 100);
    priceSource = 'manual';
  }

  const anyFailed = resolved.some((entry) => entry.status === 'failed');
  const anyPartial = resolved.some((entry) => entry.status === 'partial');
  const noKeywords = keywords.length === 0;
  const noTitle = autoTitle === null && !input.manualTitle;
  const noPrice = referencePriceCents === null;

  const needsManualInput = anyFailed || anyPartial || noKeywords || noTitle || noPrice;

  return {
    title: input.manualTitle?.trim() || autoTitle || '',
    referencePriceCents,
    priceSource,
    sourceUrls: resolved.map((entry) => entry.url),
    keywords,
    urlDetails: resolved,
    needsManualInput,
  };
}
