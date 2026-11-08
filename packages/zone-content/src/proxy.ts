import { NextResponse, NextRequest } from 'next/server';
import { FALLBACK_LANGUAGE, pageLanguage, withLanguage } from '@mosaic-base/site-kit';

/** 内容与演示的 URL 与语言规则(blog 裸路径 307 + 全路径语言交接)。整站入口与命名空间分发在 Portal,本镜像只裁决自己的路径。 */
import { withPublicSdk } from '@mosaic-base/site-kit/server';

async function getDefaultLanguage(): Promise<string> {
  try { return (await withPublicSdk('site.config', sdk => sdk.getConfig())).language; }
  catch { return FALLBACK_LANGUAGE; }
}

/** 本 zone 只负责 /blog 命名空间(注册 pattern `/:locale/blog/*` 与 `/blog/*` 的无前缀入口)。 */
function isBareBlogPath(pathname: string): boolean {
  return pathname === '/blog' || pathname.startsWith('/blog/');
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // 默认语言可变，临时且不缓存的重定向避免浏览器保留已停用语言。
  // 只处理 GET/HEAD；写请求不该被重定向。
  // 与拆分前 mosaic-site/src/proxy.ts 的内容路径 307 行为一致,裁剪到本 zone 的命名空间:
  // bare `/blog`、`/blog/x` → `/{默认语言}/blog…`。
  if ((request.method === 'GET' || request.method === 'HEAD') && isBareBlogPath(pathname)) {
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
