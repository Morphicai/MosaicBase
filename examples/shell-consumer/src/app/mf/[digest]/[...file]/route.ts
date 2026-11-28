import { apiTarget } from '../../../../server';

async function read(method: 'GET' | 'HEAD', context: { params: Promise<{ digest: string; file: string[] }> }) {
  const { digest, file } = await context.params;
  if (!/^[a-f0-9]{64}$/.test(digest) || !file.length ||
      file.some(segment => !/^[A-Za-z0-9_@-][A-Za-z0-9_.@-]*$/.test(segment))) return new Response(null, { status: 404 });
  const url = new URL('/_mosaic/mf/asset/browser/' + digest + '/' + file.join('/'), apiTarget());
  const upstream = await fetch(url, { method, cache: 'no-store', redirect: 'error' }).catch(() => null);
  if (!upstream) return new Response(null, { status: 502 });
  const headers = new Headers();
  for (const name of ['content-type', 'cache-control', 'x-content-type-options', 'etag', 'last-modified']) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  return new Response(method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers });
}

export const GET = (_: Request, context: Parameters<typeof read>[1]) => read('GET', context);
export const HEAD = (_: Request, context: Parameters<typeof read>[1]) => read('HEAD', context);
