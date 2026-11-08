import { apiTarget } from '../../../../server';

async function forward(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const incoming = new URL(request.url);
  incoming.host = request.headers.get('host') || incoming.host;
  if (request.method !== 'GET' && request.headers.get('origin') !== incoming.origin)
    return Response.json({ code: 403, message: 'Origin rejected' }, { status: 403 });
  const target = apiTarget().replace(/\/$/, '') + '/auth/' + path.map(encodeURIComponent).join('/') + new URL(request.url).search;
  const headers = new Headers();
  for (const key of ['cookie', 'content-type']) { const value = request.headers.get(key); if (value) headers.set(key, value); }
  const response = await fetch(target, { method: request.method, headers, cache: 'no-store', redirect: 'manual',
    ...(request.method === 'GET' ? {} : { body: await request.text() }), signal: AbortSignal.timeout(10_000) });
  const output = new Headers({ 'Content-Type': response.headers.get('content-type') || 'application/json', 'Cache-Control': 'private, no-store' });
  for (const cookie of response.headers.getSetCookie()) output.append('set-cookie', cookie);
  return new Response(response.body, { status: response.status, headers: output });
}
export { forward as GET, forward as POST };
