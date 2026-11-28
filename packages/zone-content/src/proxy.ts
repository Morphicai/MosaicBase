import { NextResponse, NextRequest } from 'next/server';
import { canonicalLanguageTag } from '@mosaic-base/site-contract';

const assetRoot = '/content-static';

/** 本 zone 只负责 /blog 命名空间(注册 pattern `/:locale/blog/*` 与 `/blog/*` 的无前缀入口)。 */
function isBareBlogPath(pathname: string): boolean {
  return pathname === '/blog' || pathname.startsWith('/blog/');
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === assetRoot || pathname.startsWith(assetRoot + '/')) {
    const target = pathname.slice(assetRoot.length);
    const permitted = /^\/_next\/static\/.+/.test(target) && target.split('/').slice(1).every(part => {
      try {
        const decoded = decodeURIComponent(part);
        return /^[A-Za-z0-9_.()[\]-]+$/.test(decoded) && decoded !== '.' && decoded !== '..';
      } catch { return false; }
    });
    if (!permitted || !['GET', 'HEAD'].includes(request.method)) return new NextResponse(null, { status: 404 });
    return NextResponse.next();
  }
  if (pathname === '/blog-static' || pathname.startsWith('/blog-static/'))
    return new NextResponse(null, { status: 404 });
  if (pathname === '/blog-render' || pathname.startsWith('/blog-render/'))
    return new NextResponse(null, { status: 404 });
  if (isBareBlogPath(pathname) && request.method === 'GET'
      && request.headers.get('accept') === 'application/vnd.mosaic.content-blog+json') {
    const entry = /^\/blog(?:\/([^/]+))?\/?$/.exec(pathname);
    if (!entry) return new NextResponse(null, { status: 404 });
    const url = request.nextUrl.clone();
    url.pathname = '/blog-render';
    const headers = new Headers(request.headers);
    headers.delete('x-mosaic-blog-entry');
    if (entry[1]) {
      try { headers.set('x-mosaic-blog-entry', encodeURIComponent(decodeURIComponent(entry[1]))); }
      catch { return new NextResponse(null, { status: 404 }); }
    }
    // The production route handler sees the original query, so pass the rewritten entry separately.
    return NextResponse.rewrite(url, { request: { headers } });
  }

  const headers = new Headers(request.headers);
  headers.set('x-mosaic-page-path', pathname);
  headers.delete('x-mosaic-locale');
  // 只有兼容地址在 URL 上声明语言；普通 /blog 由访客的语言偏好决定。
  const [, languageTag, section] = pathname.split('/');
  const language = section === 'blog' || section === 'preview' ? canonicalLanguageTag(languageTag) : undefined;
  if (language) headers.set('x-mosaic-locale', language);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Cache-Control', 'private, no-store');
  if (/^\/[^/]+\/preview(?:\/|$)/.test(pathname)) response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|api/|mf/).*)'],
};
