export async function parseJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (typeof body !== 'object' || body === null) {
      return {};
    }
    return body as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function parseMoney(input: unknown): number | null {
  if (input === null || input === undefined || input === '') {
    return null;
  }
  const value = Number(input);
  if (!Number.isFinite(value) || value <= 0) {
    return null;
  }
  return value;
}

export function parseBargainThreshold(input: unknown): number | null {
  if (input === null || input === undefined || input === '') {
    return null;
  }

  const raw = Number(input);
  if (!Number.isFinite(raw) || raw <= 0) {
    return null;
  }

  if (raw <= 1) {
    return raw;
  }

  if (raw <= 100) {
    return raw / 100;
  }

  return null;
}

export function parseKeywords(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }

  return input
    .map((entry) => String(entry).trim().toLowerCase())
    .filter((entry, index, arr) => entry.length > 0 && arr.indexOf(entry) === index);
}

export function parseStringArray(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }

  return input
    .map((entry) => String(entry).trim())
    .filter((entry) => entry.length > 0);
}

export function isHibidLotUrl(input: string): boolean {
  try {
    const parsed = new URL(input);
    return parsed.hostname.toLowerCase().endsWith('hibid.com') && /\/lot\/\d+/i.test(parsed.pathname);
  } catch {
    return false;
  }
}
