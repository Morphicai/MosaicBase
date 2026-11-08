import { NextResponse, NextRequest } from 'next/server';
import { pageLanguage } from '@mosaic-base/site-kit';

/**
 * 文档业务的请求头交接:文档路由无语言前缀(双语走 `?locale=` 查询参数),
 * 没有 301/307 语言规则;这里只把文档语言交给渲染阶段(`<html lang>` 与 chrome 取数),
 * 与拆分前壳 proxy 对 /docs 的处理一致。
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  const headers = new Headers(request.headers);
  headers.set('x-mosaic-page-path', pathname);
  const language = pageLanguage(pathname, request.nextUrl.searchParams);
  if (language) headers.set('x-mosaic-locale', language);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|api/|mf/).*)'],
};
