import { Suspense } from "react";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary, type Dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { deployHealthOverview } from "@/lib/deploy-management";
import { StatusPanel } from "@/components/status-panel";
import { DeployHealthManager } from "@/components/deploy-health-manager";

import { WorkspacePageSkeleton } from "@/components/workspace-presentation";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.deployUi.health.title }; }
export default async function DeployHealthPage() {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(held => matches(held, "platform:deploy:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const token = (await sessionToken())!;
  return (
    <Suspense fallback={<WorkspacePageSkeleton label={t.deployUi.common.loading} panels={1} />}>
      <WorkspaceContent token={token} locale={locale} t={t} canWrite={entry.user.perms.some(held => matches(held, "platform:deploy:write"))} />
    </Suspense>
  );
}

async function WorkspaceContent({ token, locale, t, canWrite }: {
  token: string;
  locale: string;
  t: Dictionary;
  canWrite: boolean;
}) {
  try {
    const data = await deployHealthOverview(token);
    return <DeployHealthManager initial={data} locale={locale} canWrite={canWrite} />;
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/deploy-health" />;
  }
}
