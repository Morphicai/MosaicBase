import { blogQuery, readBlog, readContentChrome } from '@/lib/blog';
import { parseContentPath } from '@/lib/content-path';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const { keyword, page } = blogQuery({ q: query.get('q') ?? undefined, page: query.get('page') ?? undefined });
  const headers = { 'Content-Type': 'application/vnd.mosaic.content-blog+json', 'Cache-Control': 'private, no-store', Vary: 'Accept, Accept-Language, Cookie', 'X-Robots-Tag': 'noindex' };
  const target = parseContentPath(request.headers.get('x-mosaic-content-path') ?? '');
  if (!target) return new Response(null, { status: 404, headers });
  try {
    const [result, chrome] = await Promise.all([
      readBlog(target.entry, keyword, page, undefined, target.root, target.categoryId, query.get('sort') === 'published'),
      readContentChrome(),
    ]);
    return new Response(JSON.stringify({ ...result, chrome }), { status: result ? 200 : 404, headers });
  } catch { return new Response(null, { status: 503, headers }); }
}
