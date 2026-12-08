export interface FetchOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
}

const DEFAULT_USER_AGENT = 'cmp-gov-org-chart/0.1 (civic-data-explorer)';

export async function fetchTextWithTimeout(
  url: string,
  options: FetchOptions = {}
): Promise<string> {
  const { timeoutMs = 8000, headers = {} } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        ...headers,
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText} for ${url}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  options: FetchOptions = {}
): Promise<T> {
  const text = await fetchTextWithTimeout(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...options.headers,
    },
  });
  return JSON.parse(text) as T;
}

export interface RssItem {
  title: string;
  link: string;
  pubDate: string;
  description: string;
  guid?: string;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = regex.exec(block);
  return match ? decodeXmlEntities(match[1]) : '';
}

export function parseRssItems(xml: string, limit: number = 15): RssItem[] {
  const items: RssItem[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const title = extractTag(block, 'title');
    const link = extractTag(block, 'link');
    const pubDate = extractTag(block, 'pubDate') || extractTag(block, 'dc:date');
    const description = extractTag(block, 'description');
    const guid = extractTag(block, 'guid');

    if (title && link) {
      items.push({ title, link, pubDate, description, guid: guid || undefined });
    }
  }

  return items;
}
