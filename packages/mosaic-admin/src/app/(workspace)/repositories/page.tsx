import { Suspense } from "react";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary, type Dictionary } from "@/lib/dictionary";
import { safeReturnTo } from "@/lib/delivery-workspace";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { deployWorkspace } from "@/lib/deploy-management";
import { repositoryWorkspace } from "@/lib/repository-management";
import { StatusPanel } from "@/components/status-panel";
import { WorkspacePageSkeleton } from "@/components/workspace-presentation";
import { RepositoriesManager } from "@/components/repositories-manager";

export async function generateMetadata() {
  const { t } = await dictionary();
  return { title: t.workspaceNav.items.repositories };
}
export default async function RepositoriesPage({ searchParams }: { searchParams: Promise<{ githubFlow?: string; returnTo?: string }> }) {
  const [{ t }, entry, query] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  const returnTo = safeReturnTo(query.returnTo);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(code => matches(code, "platform:deploy:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const token = (await sessionToken())!;
  return <Suspense fallback={<WorkspacePageSkeleton label={t.deployUi.common.loading} panels={2} />}>
    <RepositoryContent token={token} t={t}
      canWrite={entry.user.perms.some(code => matches(code, "platform:deploy:write"))} canConnect={entry.user.type === 0} githubFlowId={typeof query.githubFlow === "string" ? query.githubFlow : undefined} returnTo={returnTo} />
  </Suspense>;
}
async function RepositoryContent({ token, t, canWrite, canConnect, githubFlowId, returnTo }: { token: string; t: Dictionary; canWrite: boolean; canConnect: boolean; githubFlowId?: string; returnTo?: string }) {
  try {
    const [data, deployment] = await Promise.all([repositoryWorkspace(token, canConnect), deployWorkspace(token)]);
    const targets = deployment.targets.filter(target => target.state === "active").map(({ targetId, name }) => ({ targetId, name }));
    return <RepositoriesManager initial={data} targets={targets} labels={t.repositoryUi} returnTo={returnTo} canWrite={canWrite} canConnect={canConnect} githubFlowId={githubFlowId} />;
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/repositories" />;
  }
}
