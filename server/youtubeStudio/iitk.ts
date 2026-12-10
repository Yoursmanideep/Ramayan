import {
  ExtractedIitkVerse,
  buildIitkSourceUrl,
  parseIitkHtml,
} from '../../src/lib/ramayanam';

export function assertSafePublicHttpUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid source URL: "${rawUrl}".`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Source URL must start with https:// or http://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.endsWith('.internal') ||
    host.endsWith('.local')
  ) {
    throw new Error('Private or local network URLs are not allowed as a verse source.');
  }

  return parsed;
}

export async function fetchIitkVerse(
  kanda: number,
  sarga: number,
  shloka: number,
  sourceBaseUrl?: string
): Promise<ExtractedIitkVerse> {
  const sourceUrl = buildIitkSourceUrl(kanda, sarga, shloka, sourceBaseUrl);
  assertSafePublicHttpUrl(sourceUrl);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);

  try {
    const response = await fetch(sourceUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'ValmikiRamayanamTeluguStudio/1.0 (+https://heritage.iitk.ac.in)',
        Accept: 'text/html,application/xhtml+xml',
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      throw new Error(
        `IIT Kanpur Heritage returned 404 for ${sourceUrl}. Please verify Kanda ${kanda}, Sarga ${sarga}, Shloka ${shloka} exists.`
      );
    }

    if (!response.ok) {
      throw new Error(
        `IIT Kanpur Heritage returned HTTP ${response.status} for ${sourceUrl}. You can retry safely.`
      );
    }

    const html = await response.text();
    const verse = parseIitkHtml(html, kanda, sarga, shloka);
    return {
      ...verse,
      sourceUrl,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`Timed out connecting to IIT Kanpur Heritage (${sourceUrl}). Please retry.`);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
