import { requestJson } from './http.js';
import { MarketplaceAuthError, MarketplaceBlockedError, MarketplaceError } from './marketplace.types.js';

const res = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('requestJson', () => {
  const sleep = vi.fn(async () => {});

  it('retries 429 honoring Retry-After, then succeeds', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(res(429, {}, { 'retry-after': '2' })).mockResolvedValueOnce(res(200, { ok: true }));
    await expect(requestJson({ method: 'GET', url: 'https://x.test/a' }, { fetchImpl, sleep })).resolves.toEqual({ ok: true });
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('retries 5xx up to the limit then throws a retryable error', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => res(503, { error: 'down' }));
    const err = await requestJson({ method: 'GET', url: 'https://x.test/a' }, { fetchImpl, sleep, maxRetries: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(MarketplaceError);
    expect(err.retryable).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('maps 401 to MarketplaceAuthError without retrying', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(res(401, {}));
    await expect(requestJson({ method: 'GET', url: 'https://x.test/a' }, { fetchImpl, sleep })).rejects.toBeInstanceOf(MarketplaceAuthError);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('recognizes a bot-protection page: no retries, not an auth error, no HTML in the message', async () => {
    const page = (headers: Record<string, string> = {}) => new Response('<!DOCTYPE html><title>Bot protection</title>', { status: 429, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
    const fetchImpl = vi.fn().mockResolvedValueOnce(page({ 'x-ips-suspection': 'BlockedRegion, NoCookie' })).mockResolvedValueOnce(page());
    const run = () => requestJson({ method: 'GET', url: 'https://x.test/a' }, { fetchImpl, sleep }).catch((e) => e);
    const region = await run();
    expect(region).toBeInstanceOf(MarketplaceBlockedError);
    expect(region).toMatchObject({ byRegion: true, retryable: false });
    expect(region.message).not.toContain('<');
    expect(await run()).toMatchObject({ byRegion: false });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('never repeats a one-time request the marketplace may have accepted', async () => {
    const post = { method: 'POST' as const, url: 'https://x.test/msg', body: {}, once: true };
    for (const fail of [vi.fn().mockRejectedValue(new Error('socket hang up')), vi.fn().mockImplementation(async () => res(502, {}))]) {
      expect(await requestJson(post, { fetchImpl: fail, sleep }).catch((e) => e)).toMatchObject({ retryable: true });
      expect(fail).toHaveBeenCalledTimes(1);
    }
    // 429 means it was turned away, so waiting and trying again is safe.
    const limited = vi.fn().mockResolvedValueOnce(res(429, {})).mockResolvedValueOnce(res(200, { ok: true }));
    await expect(requestJson(post, { fetchImpl: limited, sleep })).resolves.toEqual({ ok: true });
  });

  it('serializes query params and skips empty ones', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(res(200, {}));
    await requestJson({ method: 'GET', url: 'https://x.test/a', query: { a: 1, b: undefined, c: '' } }, { fetchImpl, sleep });
    expect(String(fetchImpl.mock.calls[0]![0])).toBe('https://x.test/a?a=1');
  });
});
