import { NextResponse, NextRequest } from 'next/server';
import { FALLBACK_LANGUAGE, isContentPath, pageLanguage, legacyContentPath, withLanguage } from '@mosaic-base/site-kit';
import { DEBUG_PREFIXES } from '@mosaic-base/site-kit';

/** Reference application's URL and development-route policy. Web ingress lives in Portal. */
import { withPublicSdk } from '@mosaic-base/site-kit/server';

async function getDefaultLanguage(): Promise<string> {
  try { return (await withPublicSdk('site.config', sdk => sdk.getConfig())).language; }
  catch { return FALLBACK_LANGUAGE; }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  if (process.env.NODE_ENV !== 'development') {
    const isDebugPath = DEBUG_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );
    if (isDebugPath) {
      // rewrite 到不存在的路径,走 Next 的标准 404 渲染
      return NextResponse.rewrite(new URL('/__blocked', request.url));
    }
  }

  // 旧的 /news 已并入博客：永久跳到带默认语言前缀的对应地址，别让老链接直接 404。
  if (request.method === 'GET' || request.method === 'HEAD') {
    const legacy = legacyContentPath(pathname);
    if (legacy) {
      const target = withLanguage(legacy, await getDefaultLanguage());
      return NextResponse.redirect(new URL(`${target}${search}`, request.url), 301);
    }
  }

  // 默认语言可变，临时且不缓存的重定向避免浏览器保留已停用语言。
  // 只处理 GET/HEAD；写请求不该被重定向。
  if ((request.method === 'GET' || request.method === 'HEAD') && isContentPath(pathname)) {
    const target = withLanguage(pathname, await getDefaultLanguage());
    const response = NextResponse.redirect(new URL(`${target}${search}`, request.url), 307);
    response.headers.set('Cache-Control', 'no-store');
    return response;
  }

  const headers = new Headers(request.headers);
  headers.set('x-mosaic-page-path', pathname);
  // 页面的 <html lang> 与取数语言以 URL 为准；这里把它交给渲染阶段。
  const language = pageLanguage(pathname, request.nextUrl.searchParams);
  if (language) headers.set('x-mosaic-locale', language);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|api/|mf/).*)'],
};
