/** Fetch wrapper: access token in memory, refresh token in an httpOnly cookie, single-flight refresh on 401. */

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
const listeners = new Set<(authed: boolean) => void>();

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

export const onAuthChange = (fn: (authed: boolean) => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

export function setAccessToken(token: string | null) {
  accessToken = token;
  listeners.forEach((l) => l(Boolean(token)));
}

export async function refreshSession(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
      if (!res.ok) {
        setAccessToken(null);
        return false;
      }
      const body = (await res.json()) as { accessToken: string };
      setAccessToken(body.accessToken);
      return true;
    } finally {
      queueMicrotask(() => (refreshing = null));
    }
  })();
  return refreshing;
}

type Query = Record<string, string | number | boolean | undefined | null | string[]>;

interface Options {
  method?: string;
  body?: unknown;
  query?: Query;
  retry?: boolean;
}

async function send(path: string, opts: Options): Promise<Response> {
  const url = new URL(`/api${path}`, window.location.origin);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    url.searchParams.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    credentials: 'include',
    headers: {
      ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  if (res.status === 401 && opts.retry !== false && !path.startsWith('/auth/')) {
    if (await refreshSession()) return send(path, { ...opts, retry: false });
  }
  if (!res.ok) {
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    const msg = data?.errors?.map((e: { path: string; message: string }) => `${e.path}: ${e.message}`).join('; ') || data?.message || res.statusText;
    throw new ApiError(res.status, Array.isArray(msg) ? msg.join('; ') : String(msg), data);
  }
  return res;
}

export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  const text = await (await send(path, opts)).text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A file, e.g. a PDF: the access token cannot go into a plain link. */
export const apiBlob = async (path: string) => (await send(path, {})).blob();

/** The same with a request body, and the answer's headers. */
export async function apiFile(path: string, opts: Options = {}) {
  const res = await send(path, opts);
  return { blob: await res.blob(), headers: res.headers };
}

export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : 'Щось пішло не так');
