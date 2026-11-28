import { homeCopyPreviewApi } from '../../../../lib/home-copy-preview';
import { SETTINGS_MODEL, SPEAKERS_MODEL } from '../../../events/events-content';

const CONTENT_PATHS = new Set([
  `public/content/site/${SETTINGS_MODEL}`,
  `public/content/app/events/${SPEAKERS_MODEL}/records`,
]);
const LOCALE_PATH = 'public/locale';
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const fail = (status: number, error: string) => Response.json({ error }, { status, headers });
const unavailable = () => fail(503, 'CONTENT_PREVIEW_UNAVAILABLE');
type RouteContext = { params: Promise<{ path: string[] }> };

function preview(request: Request) {
  const url = new URL(request.url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return;
  const api = homeCopyPreviewApi();
  if (api) return { api, url };
}

function upstream(input: string, extraHeaders?: Record<string, string>) {
  return fetch(input, {
    headers: { Accept: 'application/json', ...extraHeaders },
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(4000),
  });
}

export async function GET(request: Request, context: RouteContext) {
  const path = (await context.params).path.join('/');
  if (!CONTENT_PATHS.has(path)) return fail(404, 'NOT_FOUND');
  try {
    const config = preview(request);
    if (!config) return fail(404, 'NOT_FOUND');
    if (config.url.search.length > 4096) return fail(400, 'CONTENT_QUERY_INVALID');
    const result = await upstream(`${config.api}/${path}${config.url.search}`);
    // A valid but missing item is a successful Core JSON response, never an upstream 404.
    if (result.status === 404 || result.status >= 500 || !result.headers.get('content-type')?.startsWith('application/json')) return unavailable();
    return new Response(result.body, { status: result.status, headers: { ...headers, 'Content-Type': 'application/json' } });
  } catch {
    return unavailable();
  }
}

export async function PUT(request: Request, context: RouteContext) {
  if ((await context.params).path.join('/') !== LOCALE_PATH) return fail(404, 'NOT_FOUND');
  try {
    const config = preview(request);
    if (!config) return fail(404, 'NOT_FOUND');
    const fetchSite = request.headers.get('sec-fetch-site');
    if (request.headers.get('origin') !== config.url.origin || (fetchSite && fetchSite !== 'same-origin')) return fail(403, 'SAME_ORIGIN_REQUIRED');
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') ?? '')) return fail(400, 'LOCALE_INPUT_INVALID');
    const raw = await request.text();
    if (raw.length > 80) return fail(400, 'LOCALE_INPUT_INVALID');
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return fail(400, 'LOCALE_INPUT_INVALID'); }
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !('locale' in body) ||
        typeof body.locale !== 'string' || !/^[a-z]{2}(?:-[a-z]{2})?$/i.test(body.locale)) return fail(400, 'LOCALE_INPUT_INVALID');

    // The isolated preview is not Core's configured Portal origin. Validate by asking Core to
    // resolve just the proposed preference, then persist that canonical locale for this preview.
    const result = await upstream(`${config.api}/${LOCALE_PATH}`, { Cookie: `mosaic_locale=${body.locale}` });
    if (!result.ok) return unavailable();
    const envelope = await result.json();
    const selected = envelope?.data;
    if (envelope?.code !== 200 || !selected || typeof selected.locale !== 'string' || !Array.isArray(selected.supportedLocales)) return unavailable();
    if (selected.source !== 'preference' || selected.locale.toLowerCase() !== body.locale.toLowerCase() ||
        !selected.supportedLocales.includes(selected.locale)) return fail(400, 'LOCALE_NOT_ENABLED');
    const secure = config.url.protocol === 'https:' ? '; Secure' : '';
    const preference = `mosaic_locale=${selected.locale}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`;
    return Response.json(envelope, { headers: { ...headers, 'Set-Cookie': preference } });
  } catch {
    return unavailable();
  }
}
