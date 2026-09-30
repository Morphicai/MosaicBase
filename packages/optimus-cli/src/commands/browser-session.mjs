import { Cookie, CookieJar } from 'tough-cookie';
import { envValue } from '../core/target.mjs';

const platformCookies = new Set(['clientAccessToken', 'clientRefreshToken', 'authPendingLink']);

export async function importBrowserSession(client, options, env, redactor) {
  const endpoint = envValue(env, options['cdp-env'] || 'OPTIMUS_BROWSER_CDP_URL', redactor);
  let address;
  try { address = new URL(endpoint); } catch { throw new Error('Browser CDP endpoint must be a local HTTP(S) or WS(S) URL'); }
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(address.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(address.hostname) || address.username || address.password || address.search || address.hash) {
    throw new Error('Browser CDP endpoint must be on loopback and contain no credentials or query');
  }
  const { chromium } = await import('playwright');
  let browser;
  let imported;
  let contextIndex;
  try {
    browser = await chromium.connectOverCDP(endpoint, { timeout: client.timeoutMs });
    const contexts = browser.contexts();
    if (options['context-index'] === undefined && contexts.length !== 1) {
      throw new Error(`Browser has ${contexts.length} contexts; select --context-index explicitly`);
    }
    contextIndex = Number(options['context-index'] || 0);
    if (!Number.isInteger(contextIndex) || contextIndex < 0 || !contexts[contextIndex]) throw new Error('Browser context index is unavailable');
    imported = (await contexts[contextIndex].cookies(`${client.target.origin}/api/auth/session`))
      .filter((cookie) => platformCookies.has(cookie.name));
    if (!imported.some((cookie) => cookie.name === 'clientAccessToken')) {
      throw new Error('Selected browser context has no platform access Cookie for this Gateway; complete login first');
    }
  } finally {
    // connectOverCDP close disconnects this client; no contexts or pages are
    // created or closed. The user's browser stays open.
    await browser?.close();
  }
  const previousJar = client.session.jar;
  const previousBearer = client.session.bearer;
  const jar = new CookieJar();
  for (const cookie of imported) {
    redactor.remember(cookie.value);
    jar.setCookieSync(new Cookie({ key: cookie.name, value: cookie.value, domain: cookie.domain.replace(/^\./, ''),
      path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly,
      expires: cookie.expires > 0 ? new Date(cookie.expires * 1000) : 'Infinity',
      sameSite: cookie.sameSite?.toLowerCase(), hostOnly: !cookie.domain.startsWith('.'),
    }), `${client.target.origin}/api/auth/session`);
  }
  client.session.jar = jar;
  client.session.bearer = null;
  let accepted = false;
  try {
    const verified = await client.request('GET', '/api/auth/session');
    accepted = verified.transportOk && verified.httpStatus === 200 && verified.businessCode === 200 && verified.data?.authenticated === true;
    return { ...verified, command: 'session import-browser',
      data: { imported: accepted, browserContextIndex: contextIndex,
        cookies: imported.map((cookie) => ({ name: cookie.name, httpOnly: cookie.httpOnly, secure: cookie.secure })),
        session: verified.data },
      ...(accepted ? {} : { error: verified.error || { code: 'unverified_browser_session', message: 'Gateway did not authenticate the browser session; local actor remains unchanged' } }),
    };
  } finally {
    if (!accepted) { client.session.jar = previousJar; client.session.bearer = previousBearer; }
  }
}
