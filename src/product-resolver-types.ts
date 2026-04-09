export interface ResolvedUrl {
  url: string;
  title: string | null;
  priceCents: number | null;
  brand: string | null;
  modelNumber: string | null;
  asin: string | null;
  status: 'ok' | 'partial' | 'failed';
  retailer: string | null;
}

export interface AnalysisResult {
  title: string;
  referencePriceCents: number | null;
  priceSource: 'auto' | 'manual';
  sourceUrls: string[];
  keywords: string[];
  urlDetails: ResolvedUrl[];
  needsManualInput: boolean;
}
