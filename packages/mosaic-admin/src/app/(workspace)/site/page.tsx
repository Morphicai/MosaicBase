import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { interfaceText } from "@/lib/interface-text";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { core, CoreError, siteGet, siteLanguages } from "@/lib/core";
import { systemContentFields } from "@/lib/content-models";
import { SYSTEM_CONTENT_MODELS } from "@/lib/content-models-contract";
import { StatusPanel } from "@/components/status-panel";
import { SiteConfigForm } from "@/components/site-config-form";
import { HomeCopyPilotEditor } from "@/components/home-copy-pilot-editor";
import { HomePromotionSetting } from "@/components/home-promotion-setting";
import { Button } from "@/components/ui/button";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { HOME_COPY_CORE_ROUTE, HOME_COPY_PATH, HOME_COPY_READ, HOME_COPY_WRITE, extendedHomeCopyEnabled, homeCopyPilotEnabled, type HomeCopyRow } from "@/lib/home-copy-pilot";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.sitesettings") }; }

async function HomeSettings({ token, requested, canWrite, canReadMedia, canReadPromotions }: {
  token: string; requested?: string; canWrite: boolean; canReadMedia: boolean; canReadPromotions: boolean;
}) {
  const { defaultLanguage, enabledLanguages } = await siteLanguages();
  const language = requested && enabledLanguages.includes(requested) ? requested : defaultLanguage;
  const extended = extendedHomeCopyEnabled();
  let rows: HomeCopyRow[];
  try {
    rows = await core<HomeCopyRow[]>(`${HOME_COPY_CORE_ROUTE}?language=${encodeURIComponent(language)}`, token);
    if (!Array.isArray(rows)) throw new CoreError("unavailable");
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    const { t } = await dictionary();
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={HOME_COPY_PATH} />;
  }
  const promotion = extended && canReadPromotions ? await Promise.all([
    core<Array<{ key: string }>>("system/content/promotions", token),
    core<{ key: string | null }>("system/content/promotions/home", token),
  ]).catch(() => null) : null;
  const currentPromotion = promotion?.[1].key ?? null;
  const promotionKeys = [...new Set([...(promotion?.[0].map(row => row.key) ?? []), ...(currentPromotion ? [currentPromotion] : [])])];

  return <div className="space-y-5">
    <HomeCopyPilotEditor initial={rows} language={language} languages={enabledLanguages} canWrite={canWrite}
      canReadMedia={canReadMedia} extended={extended} />
    {promotionKeys.length > 0 && <HomePromotionSetting keys={promotionKeys} initial={currentPromotion} canWrite={canWrite} />}
  </div>;
}

export default async function SitePage({ searchParams }: { searchParams: Promise<{ tab?: string; language?: string }> }) {
  const [{ t }, entry, query] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  if (!entry.user) return <StatusPanel t={t} />;
  const user = entry.user;
  const has = (code: string) => user.perms.some(p => matches(p, code));
  const featureEnabled = homeCopyPilotEnabled();
  if (query.tab === "home" && !featureEnabled) notFound();

  const canReadSite = has("platform:document:read");
  const canReadHome = featureEnabled && has(HOME_COPY_READ);
  if ((!canReadSite && !canReadHome) || (query.tab === "home" && !canReadHome)) return <StatusPanel t={t} kind="forbidden" />;
  const startOnHome = query.tab === "home" || !canReadSite;

  const token = (await sessionToken())!;
  const text = interfaceText(t);
  const canReadMedia = has("platform:file:read");
  const homePanel = canReadHome ? <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{text("admin.ui.loading")}</p>}>
    <HomeSettings token={token} requested={typeof query.language === "string" ? query.language : undefined}
      canWrite={has(HOME_COPY_WRITE)} canReadMedia={canReadMedia} canReadPromotions={has("platform:content:read")} />
  </Suspense> : undefined;

  function standaloneHome() {
    return <div className="space-y-5">
      <WorkspacePageHeading title={text("admin.ui.sitesettings")} description={text("admin.homecopy.description")}
        actions={canReadSite ? <Button asChild variant="outline"><Link href="/site">{text("admin.ui.brand")}</Link></Button> : undefined} />
      <h3 className="text-base font-semibold">{text("admin.homecopy.heading")}</h3>
      {homePanel}
    </div>;
  }

  if (!canReadSite) return standaloneHome();

  let config, extensionSchema;
  try {
    [config, extensionSchema] = await Promise.all([siteGet(token), systemContentFields(token, SYSTEM_CONTENT_MODELS.site)]);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    if (startOnHome) return standaloneHome();
    return <div className="space-y-4">
      <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/site" />
      {canReadHome && <Button asChild variant="outline"><Link href={HOME_COPY_PATH}>{text("admin.homecopy.heading")}</Link></Button>}
    </div>;
  }

  return <SiteConfigForm initial={config} canWrite={has("platform:document:write")} extensionSchema={extensionSchema}
    homePanel={homePanel} startOnHome={startOnHome} showNavigation
    canReadMedia={canReadMedia} canUploadMedia={has("platform:file:write")} />;
}
