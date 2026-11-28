import { NextResponse } from "next/server";
import { demoEnabled } from "@/lib/demo";

/** GET /demo/start?to=/demo/articles — 写入体验版 Cookie 后跳到对应预览页。 */
export async function GET(request: Request) {
  if (!demoEnabled()) return new Response(null, { status: 404 });
  const url = new URL(request.url);
  const to = url.searchParams.get("to");
  const safe = to && /^\/demo(\/[\w-]+){0,2}$/.test(to) ? to : "/demo";
  const response = NextResponse.redirect(new URL(safe, url.origin));
  response.headers.append("Set-Cookie", "mosaic_admin_demo=1; Path=/demo; HttpOnly; SameSite=Lax; Max-Age=86400");
  return response;
}
