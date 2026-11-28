import Link from "next/link";
import { notFound } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { extendedHomeCopyEnabled } from "@/lib/home-copy-pilot";
import { Database, FolderOpen, Megaphone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { EntityIcon } from "@/components/ui/entity-icon";
import { StatusPanel } from "@/components/status-panel";
import { contentFailurePanel } from "@/components/content-page-state";
import { WorkspacePageHeading, WorkspaceSectionHeading } from "@/components/workspace-presentation";
import { CONTENT_MODEL_LIST_PATH, CONTENT_MODELS_PATH, contentGroupLabel, contentLabel, contentRecordsPath } from "@/lib/content-models-contract";
import { canManageContentScope, contentMenus, contentModelsEnabled, contentScopes, systemContentIcons } from "@/lib/content-models";
import { visibleContentNavigation } from "@/lib/content-navigation";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";
import { requireAdmin, sessionToken } from "@/lib/session";

export async function generateMetadata() {
  const { t } = await dictionary();
  return { title: interfaceText(t)("admin.content.index.catalog") };
}

/** 内容目录汇总可访问的领域入口和当前用户可读的自定义模型。 */
export default async function ContentModelsPage() {
  if (!contentModelsEnabled()) notFound();
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} retry={CONTENT_MODELS_PATH} />;
  const text = interfaceText(t);
  const builtins = visibleContentNavigation(entry.user);
  const showPromotions = extendedHomeCopyEnabled() && entry.user.perms.some(p => matches(p, "platform:content:read"));
  const token = (await sessionToken())!;
  let groups: Awaited<ReturnType<typeof contentMenus>>;
  let canManage = entry.user.type === 0;
  let icons: Record<string, string>;
  try {
    const [menus, scopes, systemIcons] = await Promise.all([
      contentMenus(token),
      contentScopes(token),
      systemContentIcons(token).catch(() => ({})),
    ]);
    groups = menus;
    canManage ||= scopes.some(canManageContentScope);
    icons = systemIcons;
  } catch (error) {
    return contentFailurePanel(t, error);
  }
  const itemClass = "flex min-h-11 items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm transition-colors hover:bg-accent/60";
  return (
    <div className="space-y-6">
      <WorkspacePageHeading
        title={text("admin.content.index.catalog")}
        description={text("admin.content.index.description")}
        actions={canManage && (
          <Button asChild variant="outline">
            <Link href={CONTENT_MODEL_LIST_PATH}><Database />{text("admin.content.models.heading")}</Link>
          </Button>
        )}
      />
      {(builtins.length > 0 || showPromotions) && (
        <Card>
          <WorkspaceSectionHeading title={text("admin.content.system.heading")} />
          <CardContent>
            <ul className="grid gap-3 sm:grid-cols-2">
              {showPromotions && <li><Link href="/content-models/promotions" className={itemClass}>
                <span className="flex min-w-0 items-center gap-2 font-medium"><Megaphone aria-hidden className="size-4" />{locale === "zh-CN" ? "推广说明" : "Promotions"}</span>
              </Link></li>}
              {builtins.map(({ href, label, icon: Icon }) => {
                const name = t.workspaceNav.items[label];
                return <li key={href}>
                  <Link href={href} className={itemClass}>
                    <span className="flex min-w-0 items-center gap-2">
                      {icons[href] ? <EntityIcon size="xs" icon={icons[href]} name={name} /> : <Icon aria-hidden className="size-4 shrink-0" />}
                      <span className="font-medium break-words">{name}</span>
                    </span>
                  </Link>
                </li>;
              })}
            </ul>
          </CardContent>
        </Card>
      )}
      {builtins.length === 0 && !showPromotions && groups.length === 0 && (
        <Card>
          <CardContent>
            <EmptyState icon={<FolderOpen />} title={text("admin.content.index.empty")} description={text("admin.content.index.emptyhint")} />
          </CardContent>
        </Card>
      )}
      {groups.map(group => (
        <Card key={group.group}>
          <WorkspaceSectionHeading title={contentGroupLabel(group, locale, text("admin.content.heading"))} />
          <CardContent>
            <ul className="grid gap-3 sm:grid-cols-2">
              {group.items.map(item => (
                <li key={`${item.scope.kind}:${item.scope.key}:${item.modelKey}`}>
                  <Link
                    href={contentRecordsPath(item.scope, item.modelKey)}
                    className={itemClass}
                  >
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <EntityIcon size="xs" icon={item.icon} name={contentLabel(item.label, locale)} />
                      <span className="font-medium break-words">{contentLabel(item.label, locale)}</span>
                      {!item.canWrite && <Badge variant="outline">{text("admin.content.index.readonly")}</Badge>}
                      {item.showInSidebar === false && <Badge variant="secondary">{text("admin.content.index.catalogonly")}</Badge>}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">{text(item.kind === "singleton" ? "admin.content.kind.singleton" : "admin.content.kind.multiple")}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
