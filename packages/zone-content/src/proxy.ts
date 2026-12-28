import { NextResponse, NextRequest } from 'next/server';
import { canonicalLanguageTag } from '@mosaic-base/site-contract';
import { contentRootNames, parseContentPath } from './lib/content-path';

const assetRoot = '/content-static';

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
  if (contentRootNames.some(root => pathname === '/' + root || pathname.startsWith('/' + root + '/'))
      && request.method === 'GET' && request.headers.get('accept') === 'application/vnd.mosaic.content-blog+json') {
    if (!parseContentPath(pathname)) return new NextResponse(null, { status: 404 });
    // Keep the server's unnormalized origin so Next dispatches this rewrite internally.
    const url = new URL(request.url);
    url.pathname = '/blog-render';
    const headers = new Headers(request.headers);
    headers.delete('x-mosaic-blog-entry');
    headers.set('x-mosaic-content-path', pathname);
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
