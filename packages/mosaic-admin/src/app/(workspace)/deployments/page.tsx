import { Suspense } from "react";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary, type Dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { core, CoreError } from "@/lib/core";
import { deployWorkspace } from "@/lib/deploy-management";
import { approvedPortalPageLinks } from "@/lib/delivery-workspace";
import type { ServiceEntry } from "@/lib/service-management";
import type { ApplicationDeclaration } from "@/lib/service-workspace-contract";
import { StatusPanel } from "@/components/status-panel";
import { DeploymentsManager } from "@/components/deployments-manager";

import { WorkspacePageSkeleton } from "@/components/workspace-presentation";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.deployUi.deployments.title }; }
export default async function DeploymentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(held => matches(held, "platform:deploy:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const token = (await sessionToken())!;
  const query = await searchParams;
  const selection = { selectedId: typeof query.app === "string" ? query.app : undefined,
    selectedEnv: typeof query.env === "string" ? query.env : undefined,
    selectedTarget: typeof query.target === "string" && query.target ? query.target : undefined,
    selectedAttempt: typeof query.attempt === "string" ? query.attempt : undefined, showHistory: query.view === "history",
    registerRepository: typeof query.register === "string" && /^[0-9a-f-]{36}$/.test(query.register) ? query.register : undefined,
    registerMode: query.register === "manual" ? "manual" as const : undefined,
    openRegister: query.register === "1",
    manageSources: query.sources === "1", addSource: query.add === "1",
    preferredSource: typeof query.source === "string" && /^[1-9][0-9]{0,18}$/.test(query.source) ? query.source : undefined };
  return (
    <Suspense fallback={<WorkspacePageSkeleton label={t.deployUi.common.loading} panels={2} />}>
      <WorkspaceContent token={token} locale={locale} t={t} permissions={entry.user.perms} selection={selection} />
    </Suspense>
  );
}

async function WorkspaceContent({ token, locale, t, permissions, selection }: {
  token: string;
  locale: string;
  t: Dictionary;
  permissions: string[];
  selection: { selectedId?: string; selectedEnv?: string; selectedTarget?: string; selectedAttempt?: string; showHistory: boolean; registerRepository?: string;
    registerMode?: "manual"; openRegister?: boolean; manageSources?: boolean; addSource?: boolean; preferredSource?: string };
}) {
  try {
    const canReadServices = permissions.some(held => matches(held, "platform:service:read"));
    const [data, declarations, routes] = await Promise.all([
      deployWorkspace(token),
      canReadServices ? core<ApplicationDeclaration[]>("system/application-declarations", token).catch(() => []) : null,
      canReadServices && selection.selectedId && !selection.showHistory ? core<ServiceEntry[]>("system/services", token).catch(() => []) : [],
    ]);
    const portalLinks = approvedPortalPageLinks(process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.SITE_PUBLIC_URL, routes);
    return <DeploymentsManager initial={data} locale={locale} permissions={permissions} declarations={declarations} portalLinks={portalLinks} {...selection} />;
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/deployments" />;
  }
}
