import {
  extractModelFromTitle,
} from './product-resolver-keywords';
import type { ResolvedUrl } from './product-resolver-types';

const RETAILER_PATTERNS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /amazon\.(ca|com|co\.uk|com\.au)/i, name: 'Amazon' },
  { pattern: /bestbuy\.(ca|com)/i, name: 'Best Buy' },
  { pattern: /walmart\.(ca|com)/i, name: 'Walmart' },
  { pattern: /costco\.(ca|com)/i, name: 'Costco' },
  { pattern: /canadiantire\.ca/i, name: 'Canadian Tire' },
  { pattern: /homedepot\.(ca|com)/i, name: 'Home Depot' },
  { pattern: /staples\.(ca|com)/i, name: 'Staples' },
  { pattern: /newegg\.(ca|com)/i, name: 'Newegg' },
  { pattern: /ebay\.(ca|com)/i, name: 'eBay' },
];

const RETAILER_SUFFIXES = [
  /\s*[-|:]\s*Amazon\.ca\s*$/i,
  /\s*[-|:]\s*Amazon\.com\s*$/i,
  /\s*[-|:]\s*Amazon\.[a-z.]+\s*$/i,
  /\s*[-|:]\s*Best Buy Canada?\s*$/i,
  /\s*[-|:]\s*Best Buy\s*$/i,
  /\s*[-|:]\s*Walmart\.ca\s*$/i,
  /\s*[-|:]\s*Walmart\.com\s*$/i,
  /\s*[-|:]\s*Walmart\s*$/i,
  /\s*[-|:]\s*Costco\s*$/i,
  /\s*[-|:]\s*Canadian Tire\s*$/i,
  /\s*[-|:]\s*Home Depot\s*$/i,
  /\s*[-|:]\s*Staples\s*$/i,
  /\s*[-|:]\s*Newegg\.ca\s*$/i,
  /\s*[-|:]\s*Newegg\s*$/i,
  /\s*[-|:]\s*eBay\s*$/i,
];

const GARBAGE_TITLES = [
  /^amazon\.?/i,
  /^best buy\.?/i,
  /^walmart\.?/i,
  /^costco\.?/i,
  /^ebay\.?/i,
  /^home depot\.?/i,
  /^staples\.?/i,
  /^canadian tire\.?/i,
  /^newegg\.?/i,
  /^page not found/i,
  /^error/i,
  /^robot check/i,
  /^access denied/i,
  /^sorry!/i,
  /^sign in/i,
];

function validateUrl(raw: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('URL must use http or https');
  }

  return parsed;
}

function detectRetailer(hostname: string): string | null {
  for (const entry of RETAILER_PATTERNS) {
    if (entry.pattern.test(hostname)) {
      return entry.name;
    }
  }
  return null;
}

function isAmazonHost(hostname: string): boolean {
  return /amazon\.(ca|com|co\.uk|com\.au)/i.test(hostname);
}

export function extractAsinFromUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})/i);
    return match?.[1]?.toUpperCase() ?? null;
  } catch {
    return null;
  }
}

export function isValidAsin(value: string): boolean {
  return /^[A-Z0-9]{10}$/i.test(value.trim());
}

function cleanTitle(rawTitle: string): string {
  let title = rawTitle.trim();
  for (const suffix of RETAILER_SUFFIXES) {
    title = title.replace(suffix, '');
  }
  return title
    .replace(/\s+/g, ' ')
    .replace(/^[^a-zA-Z0-9]+/, '')
    .trim();
}

function isGarbageTitle(title: string): boolean {
  const trimmed = title.trim();
  if (trimmed.length < 3) return true;
  return GARBAGE_TITLES.some((pattern) => pattern.test(trimmed));
}

function extractTitleFromHtml(html: string): string | null {
  const ogTitle = html.match(/<meta\s+(?:property|name)="og:title"\s+content="([^"]+)"/is);
  if (ogTitle?.[1]) {
    const cleaned = cleanTitle(ogTitle[1]);
    if (!isGarbageTitle(cleaned)) return cleaned;
  }

  const titleTag = html.match(/<title[^>]*>(.*?)<\/title>/is);
  if (titleTag?.[1]) {
    const cleaned = cleanTitle(titleTag[1]);
    if (!isGarbageTitle(cleaned)) return cleaned;
  }

  return null;
}

function extractPriceFromHtml(html: string): number | null {
  const jsonLdBlocks = html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>(.*?)<\/script>/gis);
  for (const block of jsonLdBlocks) {
    try {
      const data = JSON.parse(block[1] ?? '');
      const price =
        data?.offers?.price ??
        data?.offers?.[0]?.price ??
        data?.offers?.lowPrice ??
        null;
      if (price !== null && price !== undefined) {
        const dollars = Number(price);
        if (Number.isFinite(dollars) && dollars > 0) {
          return Math.round(dollars * 100);
        }
      }
    } catch {
      continue;
    }
  }

  const metaPrice = html.match(/<meta\s+(?:property|itemprop)\s*=\s*"(?:og:price:amount|price)"\s+content\s*=\s*"([^"]+)"/i);
  if (metaPrice?.[1]) {
    const dollars = Number(metaPrice[1]);
    if (Number.isFinite(dollars) && dollars > 0) {
      return Math.round(dollars * 100);
    }
  }

  const pricePatterns = [
    /"priceToPay"\s*:\s*\{[^}]*"rawPrice"\s*:\s*"([0-9]+(?:\.[0-9]{1,2})?)"/i,
    /"displayPrice"\s*:\s*"\$?([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)"/i,
    /id="priceblock_ourprice"[^>]*>\s*\$?([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)/i,
    /class="a-offscreen">\s*\$?([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)\s*</i,
    /class="[^"]*price[^"]*"[^>]*>\s*\$?([0-9]+(?:,[0-9]{3})*(?:\.[0-9]{1,2})?)/i,
    /data-price="([0-9]+(?:\.[0-9]{1,2})?)"/i,
  ];

  for (const pattern of pricePatterns) {
    const match = html.match(pattern);
    if (!match?.[1]) continue;
    const dollars = Number(match[1].replaceAll(',', ''));
    if (Number.isFinite(dollars) && dollars > 0) {
      return Math.round(dollars * 100);
    }
  }

  return null;
}

function extractBrandFromHtml(html: string): string | null {
  const jsonLdBlocks = html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>(.*?)<\/script>/gis);
  for (const block of jsonLdBlocks) {
    try {
      const data = JSON.parse(block[1] ?? '');
      const brand = data?.brand?.name ?? data?.brand ?? null;
      if (typeof brand === 'string' && brand.trim()) {
        return brand.trim();
      }
    } catch {
      continue;
    }
  }

  const metaBrand = html.match(/<meta\s+(?:property|name)\s*=\s*"(?:og:brand|product:brand)"\s+content\s*=\s*"([^"]+)"/i);
  if (metaBrand?.[1]) {
    return metaBrand[1].trim();
  }

  const byBrand = html.match(/(?:by|Brand[:\s]+)\s*<a[^>]*>([^<]+)<\/a>/i);
  if (byBrand?.[1]) {
    return byBrand[1].trim();
  }

  return null;
}

export async function resolveUrl(rawUrl: string): Promise<ResolvedUrl> {
  const parsed = validateUrl(rawUrl);
  const hostname = parsed.hostname.toLowerCase();
  const retailer = detectRetailer(hostname);
  const asin = isAmazonHost(hostname) ? extractAsinFromUrl(rawUrl) : null;

  const canonical = asin
    ? `${parsed.protocol}//${parsed.hostname}/dp/${asin}`
    : parsed.toString();

  try {
    const response = await fetch(canonical, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
        'Accept-Language': 'en-CA,en-US;q=0.9,en;q=0.8',
      },
      redirect: 'follow',
    });

    if (!response.ok) {
      return {
        url: canonical,
        title: null,
        priceCents: null,
        brand: null,
        modelNumber: null,
        asin,
        status: 'failed',
        retailer,
      };
    }

    const html = await response.text();
    const title = extractTitleFromHtml(html);
    const priceCents = extractPriceFromHtml(html);
    const brand = extractBrandFromHtml(html);
    const modelNumber = title ? extractModelFromTitle(title) : null;

    let status: 'ok' | 'partial' | 'failed';
    if (title !== null && priceCents !== null) {
      status = 'ok';
    } else if (title !== null || priceCents !== null) {
      status = 'partial';
    } else {
      status = 'failed';
    }

    return { url: canonical, title, priceCents, brand, modelNumber, asin, status, retailer };
  } catch {
    return {
      url: canonical,
      title: null,
      priceCents: null,
      brand: null,
      modelNumber: null,
      asin,
      status: 'failed',
      retailer,
    };
  }
}
