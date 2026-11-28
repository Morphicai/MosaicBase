import { blogQuery, readBlog } from '@/lib/blog';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const { keyword, page } = blogQuery({ q: query.get('q') ?? undefined, page: query.get('page') ?? undefined });
  const headers = { 'Content-Type': 'application/vnd.mosaic.content-blog+json', 'Cache-Control': 'private, no-store', Vary: 'Accept, Accept-Language, Cookie', 'X-Robots-Tag': 'noindex' };
  const encodedEntry = request.headers.get('x-mosaic-blog-entry');
  let entry: string | undefined;
  if (encodedEntry) {
    try { entry = decodeURIComponent(encodedEntry); }
    catch { return new Response(null, { status: 404, headers }); }
  }
  try {
    const result = await readBlog(entry, keyword, page);
    return new Response(result ? JSON.stringify(result) : null, { status: result ? 200 : 404, headers });
  } catch { return new Response(null, { status: 503, headers }); }
}
