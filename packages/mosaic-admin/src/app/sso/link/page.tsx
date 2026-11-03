import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { redirect } from "next/navigation";
import { dictionary } from "@/lib/dictionary";
import { entryState } from "@/lib/session";
import { StatusPanel } from "@/components/status-panel";
import { AdminSsoLinkConfirm } from "@/components/admin-sso-link";

const LINK_TOKEN = /^[A-Za-z0-9_-]{43}$/;

/**
 * 首次登录绑定的落地页(仅当管理域 Realm 开启 firstLoginLink 才会到达)。
 * 绑定要求当前已用账号密码登录:未登录时先引导去登录,重新 SSO 会拿到新令牌。
 */
export default async function SsoLinkPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry, query] = await Promise.all([dictionary(), entryState(), searchParams]);
  if (entry.state === "setup") redirect("/setup");
  if (entry.state === "unavailable") return <StatusPanel t={t} retry="/sso/link" />;
  const token = typeof query.token === "string" && LINK_TOKEN.test(query.token) ? query.token : "";
  if (entry.state !== "ready") redirect("/login?sso=link-signin");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-2xl"><h1>{t.ssoLinkTitle}</h1></CardTitle>
        <CardDescription>{t.ssoLinkDescription}</CardDescription>
      </CardHeader>
      <CardContent>{token ? <AdminSsoLinkConfirm token={token} t={t} /> : <p role="alert" className="text-sm text-destructive">{t.ssoLinkExpired}</p>}</CardContent>
    </Card>
  );
}
