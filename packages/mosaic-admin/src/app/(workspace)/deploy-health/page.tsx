import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { deployWorkspace } from "@/lib/deploy-management";
import { StatusPanel } from "@/components/status-panel";
import { DeployHealthManager } from "@/components/deploy-health-manager";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.deployUi.health.title }; }
export default async function DeployHealthPage() {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(held => matches(held, "platform:deploy:read"))) return <StatusPanel t={t} kind="forbidden" />;
  try {
    const workspace = await deployWorkspace((await sessionToken())!);
    return <DeployHealthManager initial={workspace.health} locale={locale} canWrite={entry.user.perms.some(held => matches(held, "platform:deploy:write"))} />;
  }
  catch (error) { if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login"); return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/deploy-health" />; }
}
