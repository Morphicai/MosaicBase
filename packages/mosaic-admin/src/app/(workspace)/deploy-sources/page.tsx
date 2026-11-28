import { Suspense } from "react";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary, type Dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { deployWorkspace } from "@/lib/deploy-management";
import { StatusPanel } from "@/components/status-panel";
import { DeployTargetsManager } from "@/components/deploy-targets-manager";

import { WorkspacePageSkeleton } from "@/components/workspace-presentation";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.deployUi.delivery.sourceTitle }; }
export default async function DeploySourcesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(held => matches(held, "platform:deploy:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const token = (await sessionToken())!;
  const { source, view, add } = await searchParams;
  if (view === "connections") redirect("/repositories");
  return (
    <Suspense fallback={<WorkspacePageSkeleton label={t.deployUi.common.loading} panels={2} />}>
      <WorkspaceContent token={token} locale={locale} t={t} selectedId={typeof source === "string" ? source : undefined} addSource={add === "1"} canWrite={entry.user.perms.some(held => matches(held, "platform:deploy:write"))} />
    </Suspense>
  );
}

async function WorkspaceContent({ token, locale, t, canWrite, selectedId, addSource }: {
  token: string;
  locale: string;
  t: Dictionary;
  canWrite: boolean;
  selectedId?: string;
  addSource: boolean;
}) {
  try {
    const data = await deployWorkspace(token);
    return <DeployTargetsManager initial={data} locale={locale} canWrite={canWrite} mode="sources" selectedId={selectedId} addSource={addSource} />;
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/deploy-sources" />;
  }
}
