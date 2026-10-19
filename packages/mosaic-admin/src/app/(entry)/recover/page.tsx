import { redirect } from "next/navigation";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { RecoveryForm } from "@/components/recovery-form";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import { entryState } from "@/lib/session";

export default async function RecoverPage() {
  const [{ t }, entry] = await Promise.all([dictionary(), entryState()]);
  if (entry.state === "setup") redirect("/setup");
  if (entry.state === "login") redirect("/login");
  if (entry.state === "ready") redirect("/");
  if (entry.state === "unavailable") return <StatusPanel t={t} retry="/recover" />;
  const text = interfaceText(t);
  return <Card><CardHeader><CardTitle className="text-2xl"><h1>{text("admin.recovery.title")}</h1></CardTitle><CardDescription>{text("admin.recovery.description")}</CardDescription></CardHeader><CardContent><RecoveryForm /></CardContent></Card>;
}
