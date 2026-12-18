import { MarketplaceAuthError, MarketplaceBlockedError, MarketplaceError } from './marketplace.types.js';

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  url: string;
  query?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  headers?: Record<string, string>;
  /** Not safe to repeat (a chat message): never re-sent when the marketplace may have already accepted it. */
  once?: boolean;
}

export interface HttpClientOptions {
  timeoutMs?: number;
  maxRetries?: number;
  /** Injected in tests. */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Small JSON HTTP client for marketplace APIs:
 * timeouts, retries with exponential backoff + jitter on 429/5xx/network
 * errors, Retry-After support, and typed auth errors.
 */
export async function requestJson<T>(req: HttpRequest, opts: HttpClientOptions = {}): Promise<T> {
  const { timeoutMs = 30_000, maxRetries = 4, fetchImpl = fetch, sleep = defaultSleep } = opts;
  const url = new URL(req.url);
  for (const [k, v] of Object.entries(req.query ?? {})) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: req.method,
        headers: { Accept: 'application/json', ...(req.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...req.headers },
        body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (attempt < maxRetries && !req.once) {
        await sleep(backoff(attempt));
        continue;
      }
      throw new MarketplaceError(`Network error: ${(err as Error).message}`, undefined, true);
    }

    // An HTML "Bot protection" page (Prom) is not a rate limit and says nothing about the token.
    const suspicion = res.headers.get('x-ips-suspection') ?? '';
    const html = res.headers.get('content-type')?.includes('text/html');
    if ((res.status === 429 || res.status === 403) && (suspicion || (html && /bot protection|captcha/i.test(await res.clone().text())))) {
      throw new MarketplaceBlockedError(/BlockedRegion/i.test(suspicion), res.status);
    }

    if (res.status === 401 || res.status === 403) throw new MarketplaceAuthError();

    if ((res.status === 429 || (res.status >= 500 && !req.once)) && attempt < maxRetries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 120_000) : backoff(attempt));
      continue;
    }

    const text = await res.text();
    const data = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const detail = typeof data === 'object' && data ? JSON.stringify(data).slice(0, 500) : /^\s*</.test(text) ? 'сторінка замість даних' : text.slice(0, 500);
      throw new MarketplaceError(`HTTP ${res.status} ${req.method} ${url.pathname}: ${detail}`, res.status, res.status === 429 || res.status >= 500);
    }
    return data as T;
  }
}

function backoff(attempt: number) {
  return Math.min(1000 * 2 ** attempt, 30_000) + Math.floor(Math.random() * 500);
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
