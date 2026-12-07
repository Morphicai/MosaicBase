import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { redirect } from "next/navigation";

import { AuthForm } from "@/components/auth-form";
import { AdminSsoButtons } from "@/components/admin-sso-buttons";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { entryState } from "@/lib/session";
import { adminSsoMethods } from "@/lib/core";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { interfaceText } from "@/lib/interface-text";
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t, locale }, entry, query] = await Promise.all([dictionary(), entryState(), searchParams]);
  const oauth = typeof query.oauth === "string" && /^[A-Za-z0-9_-]{8,128}$/.test(query.oauth) ? query.oauth : undefined;
  const returnTo = oauth ? `/oauth/interaction/${oauth}` : undefined;
  if (entry.state === "setup") redirect("/setup");
  if (entry.state === "ready") redirect(returnTo || "/");
  if (entry.state === "recovery") redirect("/recover");
  if (entry.state === "unavailable") return <StatusPanel t={t} retry="/login" />;
  const [methods] = await Promise.all([adminSsoMethods(locale)]);
  const text = interfaceText(t);
  const notice = query.logout === "unconfirmed" ? "admin.session.unconfirmed" : query.password === "changed" ? "admin.recovery.changed" : query.recovery === "expired" ? "admin.recovery.expired" : query.sso === "failed" ? "admin.sso.failed" : query.sso === "expired" ? "admin.sso.expired" : query.sso === "invalid" ? "admin.sso.invalid" : query.sso === "link-signin" ? "admin.sso.linksignin" : null;
  return <Card><CardHeader><CardTitle className="text-2xl"><h1>{t.login}</h1></CardTitle><CardDescription>{t.loginDescription}</CardDescription></CardHeader><CardContent className="space-y-5">{notice && <Alert role="status"><AlertDescription>{text(notice)}</AlertDescription></Alert>}<AuthForm mode="login" t={t} locale={locale} returnTo={returnTo} /><AdminSsoButtons methods={methods} t={t} returnTo={returnTo} /></CardContent></Card>;
}
