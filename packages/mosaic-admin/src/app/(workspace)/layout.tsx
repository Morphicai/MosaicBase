import { WorkspaceShell, type ContentMenuEntry } from "@/components/workspace-shell";
import { StatusPanel } from "@/components/status-panel";
import { embedEntries, type EmbedEntry } from "@/lib/embed";
import { requireAdmin, sessionToken } from "@/lib/session";
import { dictionary } from "@/lib/dictionary";
import { contentGroupLabel, contentLabel, contentRecordsPath } from "@/lib/content-models-contract";
import { canManageContentScope, contentMenus, contentModelsEnabled, contentScopes, systemContentIcons } from "@/lib/content-models";
import { visibleContentNavigation } from "@/lib/content-navigation";
import { interfaceText } from "@/lib/interface-text";
import { homeCopyPilotEnabled } from "@/lib/home-copy-pilot";
import { orderWorkspaceEnabled } from "@/lib/order-workspace";

export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <main className="min-h-svh bg-muted/30 p-6 pt-24"><StatusPanel t={t} /></main>;
  const token = (await sessionToken())!;
  const modelsEnabled = contentModelsEnabled();
  const homeSettingsEnabled = homeCopyPilotEnabled();
  const [embeds, menus, scopes, icons] = await Promise.allSettled([
    embedEntries(token, entry.user),
    modelsEnabled ? contentMenus(token) : [],
    modelsEnabled ? contentScopes(token) : [],
    modelsEnabled ? systemContentIcons(token) : {},
  ]);
  const applications: EmbedEntry[] = embeds.status === "fulfilled" ? embeds.value : [];
  const readableGroups = menus.status === "fulfilled" ? menus.value : [];
  const generalLabel = interfaceText(t)("admin.content.heading");
  const content: ContentMenuEntry[] = readableGroups.flatMap(group => {
    const mounted = group.items.filter(item => item.showInSidebar !== false);
    if (!mounted.length) return [];
    return [{
      group: group.group,
      label: contentGroupLabel(group, locale, generalLabel),
      order: mounted[0].order,
      items: mounted.map(item => ({ href: contentRecordsPath(item.scope, item.modelKey), label: contentLabel(item.label, locale), icon: item.icon })),
    }];
  }).sort((a, b) => a.order - b.order || a.group.localeCompare(b.group));
  const showContentCatalog = modelsEnabled && (readableGroups.length > 0 || visibleContentNavigation(entry.user, homeSettingsEnabled).length > 0);
  const canManageContentModels = modelsEnabled && (entry.user.type === 0 || (
    scopes.status === "fulfilled" && scopes.value.some(canManageContentScope)
  ));
  return <WorkspaceShell applications={applications} contentMenus={content} systemIcons={icons.status === "fulfilled" ? icons.value : {}}
    showContentCatalog={showContentCatalog} canManageContentModels={canManageContentModels} homeSettingsEnabled={homeSettingsEnabled}
    commerceEnabled={orderWorkspaceEnabled()} user={entry.user} t={t} locale={locale}>{children}</WorkspaceShell>;
}
