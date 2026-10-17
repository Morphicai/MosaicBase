import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { redirect } from "next/navigation";

import { AuthForm } from "@/components/auth-form";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { entryState } from "@/lib/session";
export default async function LoginPage() {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), entryState()]);
  if (entry.state === "setup") redirect("/setup");
  if (entry.state === "ready") redirect("/");
  if (entry.state === "unavailable") return <StatusPanel t={t} retry="/login" />;
  return <Card><CardHeader><CardTitle className="text-2xl"><h1>{t.login}</h1></CardTitle><CardDescription>{t.loginDescription}</CardDescription></CardHeader><CardContent><AuthForm mode="login" t={t} locale={locale} /></CardContent></Card>;
}
