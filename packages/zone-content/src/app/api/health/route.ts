import { blogCategory } from '@/lib/blog';
import { initializeSiteHost, withPublicSdk } from '@mosaic-base/site-kit/server';

export async function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const categoryCode = blogCategory();
    if (!categoryCode) throw new Error('No blog category');
    const { node, browser } = await initializeSiteHost();
    if (![node, browser].every(target => target.modules['platform.locale']?.enabled)) throw new Error('Missing locale capability');
    await withPublicSdk('content.articles', sdk => sdk.list({ categoryCode, categoryScope: 'exact', pageSize: 1 }));
    return Response.json({ status: 'ok', role: 'zone-content', profile: 'blog', categoryCode }, { headers });
  } catch { return Response.json({ status: 'unavailable', role: 'zone-content' }, { status: 503, headers }); }
}
