import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { redirect } from "next/navigation";

import { AuthForm } from "@/components/auth-form";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { entryState } from "@/lib/session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { interfaceText } from "@/lib/interface-text";
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), entryState()]);
  if (entry.state === "setup") redirect("/setup");
  if (entry.state === "ready") redirect("/");
  if (entry.state === "recovery") redirect("/recover");
  if (entry.state === "unavailable") return <StatusPanel t={t} retry="/login" />;
  const query = await searchParams, text = interfaceText(t);
  const notice = query.logout === "unconfirmed" ? "admin.session.unconfirmed" : query.password === "changed" ? "admin.recovery.changed" : query.recovery === "expired" ? "admin.recovery.expired" : null;
  return <Card><CardHeader><CardTitle className="text-2xl"><h1>{t.login}</h1></CardTitle><CardDescription>{t.loginDescription}</CardDescription></CardHeader><CardContent className="space-y-5">{notice && <Alert role="status"><AlertDescription>{text(notice)}</AlertDescription></Alert>}<AuthForm mode="login" t={t} locale={locale} /></CardContent></Card>;
}
