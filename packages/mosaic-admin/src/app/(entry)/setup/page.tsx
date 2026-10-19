import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { redirect } from "next/navigation";

import { AuthForm } from "@/components/auth-form";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { entryState } from "@/lib/session";
export default async function SetupPage() {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), entryState()]);
  if (entry.state === "login") redirect("/login");
  if (entry.state === "ready") redirect("/");
  if (entry.state === "recovery") redirect("/recover");
  if (entry.state === "unavailable") return <StatusPanel t={t} retry="/setup" />;
  return <Card><CardHeader><CardTitle className="text-2xl"><h1>{t.setup}</h1></CardTitle><CardDescription>{t.setupDescription}</CardDescription></CardHeader><CardContent><AuthForm mode="setup" t={t} locale={locale} /></CardContent></Card>;
}
