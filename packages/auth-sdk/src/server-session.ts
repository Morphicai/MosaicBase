export interface SessionHandoff { requestHeaders: Headers; setCookies: string[] }

/** Call only at a writable response boundary. Never retries a business request. */
export async function renewServerSession(options: {
  apiBaseUrl: string; requestHeaders: Headers; fetch?: typeof fetch;
}): Promise<SessionHandoff> {
  const requestHeaders = new Headers(options.requestHeaders);
  const unchanged = { requestHeaders, setCookies: [] as string[] };
  const cookie = requestHeaders.get('cookie') || '';
  const cookies = new Map(cookie.split(';').map(pair => pair.trim()).filter(Boolean).map(pair => {
    const offset = pair.indexOf('='); return [pair.slice(0, offset), pair.slice(offset + 1)];
  }));
  if (!cookies.has('clientRefreshToken')) return unchanged;
  const fetcher = options.fetch ?? globalThis.fetch;
  const base = options.apiBaseUrl.replace(/\/$/, '');
  const init = { headers: { Cookie: cookie }, cache: 'no-store' as const, credentials: 'omit' as const };
  try {
    if (cookies.has('clientAccessToken')) {
      const response = await fetcher(`${base}/auth/session`, { ...init, signal: AbortSignal.timeout(5000) });
      const body = await response.json().catch(() => null);
      if (!response.ok || body?.code !== 200 || body.data?.authenticated !== false) return unchanged;
    }
    const response = await fetcher(`${base}/auth/session/refresh`, { ...init, method: 'POST', signal: AbortSignal.timeout(5000) });
    const body = await response.json().catch(() => null);
    // Forward deletion cookies on rejected renewal too; only successful rotation is used for SSR.
    const setCookies = response.headers.getSetCookie();
    if (!response.ok || body?.code !== 200) return { requestHeaders, setCookies };
    if (!setCookies.length) return unchanged;
    for (const header of setCookies) {
      const pair = header.split(';', 1)[0], offset = pair.indexOf('=');
      if (offset <= 0) continue;
      const name = pair.slice(0, offset), value = pair.slice(offset + 1);
      if (/;\s*max-age=0(?:;|$)/i.test(header) || !value) cookies.delete(name);
      else cookies.set(name, value);
    }
    requestHeaders.set('cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
    return { requestHeaders, setCookies };
  } catch { return unchanged; }
}
