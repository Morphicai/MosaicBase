import Link from "next/link";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { siteMenuDraftFromZoneRoutes, uiText, type ZoneRouteRow } from "@mosaic-base/site-kit";
import type { SiteMenuItem } from "@mosaic-base/site-contract";
import { core, CoreError, siteGet, siteLanguages } from "@/lib/core";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { SiteMenuEditor } from "@/components/site-menu-editor";
import { StatusPanel } from "@/components/status-panel";
import { WorkspacePageHeading } from "@/components/workspace-presentation";

export default async function SiteNavigationPage() {
    const [entry, { locale, t }] = await Promise.all([requireAdmin(), dictionary()]);
    if (!entry.user?.perms.some(permission => matches(permission, "platform:document:read"))) {
        return <StatusPanel t={t} kind="forbidden" />;
    }
    const canWrite = entry.user.perms.some(permission => matches(permission, "platform:document:write"));
    const zh = locale === "zh-CN";
    const title = zh ? "导航菜单" : "Navigation menu";
    try {
        const token = (await sessionToken())!;
        const [menu, languages, site] = await Promise.all([
            core<{ revision: number; items: SiteMenuItem[] | null; defaults?: ZoneRouteRow[]; entries?: ZoneRouteRow[]; namedEntries?: { key: string; id: number; name: string }[]; primaryOrigin?: string }>("site/menu", token),
            siteLanguages(), siteGet(token).catch(() => null),
        ]);
        const items = menu.items ?? siteMenuDraftFromZoneRoutes(menu.defaults ?? [], uiText(locale), locale);
        return <div className="space-y-5">
            <WorkspacePageHeading title={title} description={zh ? "设置网站页头的链接与顺序。" : "Set the links and order in the site header."}
                actions={<Button asChild variant="outline"><Link href="/site">{zh ? "站点设置" : "Site settings"}</Link></Button>} />
            {site && menu.primaryOrigin && site.config.publicUrl !== menu.primaryOrigin && <p role="status" className="text-sm">
                {zh ? "站点资料的公开地址与部署主站不同。品牌链接返回" : "Site URL differs from the deployed Portal. Brand links go to"} {menu.primaryOrigin}
            </p>}
            <SiteMenuEditor initial={items} revision={menu.revision} canWrite={canWrite} entries={menu.entries ?? []}
                namedEntries={menu.namedEntries} locale={locale} languages={languages.enabledLanguages} />
        </div>;
    } catch (error) {
        if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
        return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"}
            retry="/site/navigation" />;
    }
}
