import { NextResponse } from "next/server";

/** POST /api/demo — 清除体验 Cookie 并回真实登录页。 */
export async function POST() {
  const response = NextResponse.json({ ok: true });
  response.headers.append("Set-Cookie", "mosaic_admin_demo=; Path=/demo; HttpOnly; SameSite=Lax; Max-Age=0");
  return response;
}
