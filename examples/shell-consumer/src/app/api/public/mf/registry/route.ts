import { apiTarget } from '../../../../../server';

export async function GET() {
  const source = await fetch(apiTarget().replace(/\/+$/, '') + '/public/mf/registry', {
    cache: 'no-store', redirect: 'error',
  }).catch(() => null);
  if (!source) return Response.json({ error: 'REGISTRY_UNAVAILABLE' }, { status: 502 });
  return new Response(source.body, { status: source.status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store',
  } });
}
