import { core, currentAdmin, sessionHeader, tokenAge, CoreError, readOauthReturn, oauthReturnHeader } from "./core";

/**
 * 管理域 SSO 回跳:Core 完成管理域事务后,带着一次性票据(admin_sso_ticket)或
 * 待绑定令牌(admin_sso_link)重定向到这里。票据在服务端换成管理会话并写入
 * HttpOnly Cookie;绑定令牌只做转交,绑定本身要求密码登录后的会话。
 */
const TICKET = /^[A-Za-z0-9_-]{43}$/;
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function seeOther(location: string, cookie?: string | string[]): Response {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) for (const value of Array.isArray(cookie) ? cookie : [cookie]) headers.append("Set-Cookie", value);
  return new Response(null, { status: 303, headers });
}

export async function adminSsoCallback(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const ticket = params.get("admin_sso_ticket");
  const link = params.get("admin_sso_link");
  if (ticket) {
    if (!TICKET.test(ticket)) return seeOther("/login?sso=invalid");
    try {
      const value = await core<{ accessToken?: string }>("auth/admin/sso/exchange", undefined, "POST", { ticket });
      const next = typeof value?.accessToken === "string" ? value.accessToken.replace(/^Bearer\s+/i, "") : "";
      if (!JWT.test(next)) throw new CoreError("unavailable");
      const age = tokenAge(next);
      if (age <= 0) throw new CoreError("unauthenticated", 401);
      // 换到的会话必须能读出管理员身份才落 Cookie(与密码登录同一道校验)。
      await currentAdmin(next);
      const returnTo = readOauthReturn(request.headers);
      return seeOther(returnTo || "/", [sessionHeader(next, age), oauthReturnHeader("", 0)]);
    } catch (error) {
      if (error instanceof CoreError && error.kind === "unauthenticated") return seeOther("/login?sso=expired");
      return seeOther("/login?sso=failed");
    }
  }
  if (link) return TICKET.test(link) ? seeOther(`/sso/link?token=${encodeURIComponent(link)}`) : seeOther("/login?sso=invalid");
  return seeOther("/login");
}
