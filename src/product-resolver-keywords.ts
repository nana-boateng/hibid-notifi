import type { ResolvedUrl } from './product-resolver-types';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'for', 'of', 'to', 'in', 'on', 'at', 'by',
  'is', 'it', 'its', 'this', 'that', 'with', 'from', 'as', 'are', 'was',
  'be', 'has', 'had', 'have', 'do', 'does', 'did', 'but', 'not', 'so',
  'if', 'no', 'yes', 'all', 'each', 'every', 'both', 'few', 'more', 'most',
  'new', 'old', 'our', 'out', 'own', 'up', 'very',
]);

const SPEC_PATTERNS = [
  /^\d+(\.\d+)?\s*(mm|cm|m|in|inch|inches|ft|feet|oz|lb|lbs|kg|g|ml|l|w|watt|watts|v|volt|volts|amp|amps|hz|mhz|ghz|tb|gb|mb|kb|qt|quart|gal|gallon|btu|rpm)$/i,
  /^\d+["']$/,
  /^\d+x\d+(x\d+)?$/i,
  /^#[0-9a-f]{3,8}$/i,
  /^\d+(\.\d+)?["']\s*(w|h|d|l)$/i,
];

const COLOR_WORDS = new Set([
  'black', 'white', 'silver', 'grey', 'gray', 'red', 'blue', 'green',
  'gold', 'pink', 'purple', 'orange', 'brown', 'beige', 'navy', 'teal',
  'ivory', 'charcoal', 'stainless', 'chrome', 'matte', 'graphite',
  'midnight', 'space', 'starlight',
]);

const FILLER_WORDS = new Set([
  'pack', 'piece', 'set', 'count', 'bundle', 'combo', 'kit',
  'size', 'large', 'small', 'medium', 'xl', 'xxl', 'xs',
  'best', 'seller', 'choice', 'deal', 'sale', 'limited', 'edition',
  'free', 'shipping', 'delivery', 'returns', 'warranty',
  'renewed', 'refurbished', 'certified', 'pre-owned',
  'model', 'version', 'generation', 'gen', 'series',
]);

function isSpecToken(token: string): boolean {
  return SPEC_PATTERNS.some((pattern) => pattern.test(token));
}

function isUsefulToken(token: string): boolean {
  const lowered = token.toLowerCase();
  if (lowered.length < 2) return false;
  if (STOP_WORDS.has(lowered)) return false;
  if (COLOR_WORDS.has(lowered)) return false;
  if (FILLER_WORDS.has(lowered)) return false;
  if (isSpecToken(token)) return false;
  if (/^\d+$/.test(token)) return false;
  return true;
}

function tokenize(title: string): string[] {
  return title
    .replace(/[()[\]{}"']/g, ' ')
    .replace(/[,;|\/\\]/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^[-–—]+|[-–—]+$/g, ''))
    .filter((token) => token.length > 0);
}

function intersectTokenSets(sets: string[][]): string[] {
  if (sets.length === 0) return [];
  if (sets.length === 1) return sets[0] ?? [];

  const loweredSets = sets.map((set) => set.map((token) => token.toLowerCase()));
  const firstSet = loweredSets[0];
  if (!firstSet) return [];

  return firstSet.filter((token) => loweredSets.every((set) => set.includes(token)));
}

export function extractModelFromTitle(title: string): string | null {
  const modelPatterns = [
    /\b([A-Z]{1,4}\d{2,}[A-Z0-9-]*)\b/,
    /\b([A-Z]{2,}-[A-Z0-9]+)\b/,
    /\b(\d{3,}[A-Z]{1,3}[A-Z0-9-]*)\b/,
  ];

  for (const pattern of modelPatterns) {
    const match = title.match(pattern);
    if (match?.[1] && match[1].length >= 3 && match[1].length <= 20) {
      return match[1];
    }
  }

  return null;
}

export function extractMatchTokensFromTitle(title: string): string[] {
  return tokenize(title)
    .filter(isUsefulToken)
    .map((token) => token.toLowerCase());
}

export function generateKeywords(resolved: ResolvedUrl[]): string[] {
  const keywords: string[] = [];
  const seen = new Set<string>();

  const addKeyword = (kw: string): void => {
    const lowered = kw.toLowerCase().trim();
    if (lowered.length < 2 || seen.has(lowered)) return;
    seen.add(lowered);
    keywords.push(lowered);
  };

  const brands = resolved
    .map((entry) => entry.brand)
    .filter((brand): brand is string => brand !== null);
  const models = resolved
    .map((entry) => entry.modelNumber)
    .filter((model): model is string => model !== null);

  const uniqueBrand = brands.length > 0 ? brands[0]! : null;
  const uniqueModel = models.length > 0 ? models[0]! : null;

  if (uniqueModel) {
    addKeyword(uniqueModel);
  }

  if (uniqueBrand && uniqueModel) {
    addKeyword(`${uniqueBrand} ${uniqueModel}`);
  }

  const tokenSets = resolved
    .map((entry) => entry.title)
    .filter((title): title is string => title !== null)
    .map((title) => tokenize(title).filter(isUsefulToken));

  if (tokenSets.length > 1) {
    const common = intersectTokenSets(tokenSets);
    if (common.length >= 2) {
      addKeyword(common.join(' '));
    }
    if (uniqueBrand) {
      const withoutBrand = common.filter(
        (token) => token.toLowerCase() !== uniqueBrand.toLowerCase(),
      );
      if (withoutBrand.length >= 1) {
        addKeyword(`${uniqueBrand} ${withoutBrand.join(' ')}`);
      }
    }
  }

  for (const entry of resolved) {
    if (!entry.title) continue;
    const useful = tokenize(entry.title).filter(isUsefulToken);

    if (uniqueBrand) {
      const productType = useful.filter(
        (token) => token.toLowerCase() !== uniqueBrand.toLowerCase(),
      );
      if (productType.length >= 1) {
        addKeyword(`${uniqueBrand} ${productType.slice(0, 3).join(' ')}`);
      }
    }

    if (useful.length >= 2) {
      addKeyword(useful.slice(0, 4).join(' '));
    }
  }

  if (uniqueBrand && keywords.length === 0) {
    addKeyword(uniqueBrand);
  }

  return keywords;
}

export function generateKeywordsFromTitle(title: string): string[] {
  const trimmed = title.trim();
  if (!trimmed) {
    return [];
  }

  return generateKeywords([
    {
      url: 'https://example.com',
      title: trimmed,
      priceCents: null,
      brand: null,
      modelNumber: extractModelFromTitle(trimmed),
      asin: null,
      status: 'ok',
      retailer: null,
    },
  ]);
}
