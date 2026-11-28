import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import { HomePromotionSetting } from "@/components/home-promotion-setting";
import { HomeCopyPilotEditor } from "@/components/home-copy-pilot-editor";
import { StatusPanel } from "@/components/status-panel";
import { Button } from "@/components/ui/button";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { core, CoreError, siteLanguages } from "@/lib/core";
import { dictionary } from "@/lib/dictionary";
import { HOME_COPY_CORE_ROUTE, HOME_COPY_PATH, HOME_COPY_READ, HOME_COPY_WRITE, extendedHomeCopyEnabled, homeCopyPilotEnabled, type HomeCopyRow } from "@/lib/home-copy-pilot";
import { requireAdmin, sessionToken } from "@/lib/session";
import { interfaceText } from "@/lib/interface-text";

export default async function HomeCopyPilotPage({ searchParams }: { searchParams: Promise<{ language?: string }> }) {
  if (!homeCopyPilotEnabled()) notFound();
  const [{ t }, { user }] = await Promise.all([dictionary(), requireAdmin()]);
  if (!user) return <StatusPanel t={t} retry={HOME_COPY_PATH} />;
  const has = (code: string) => user.perms.includes("*") || user.perms.some(p => matches(p, code));
  if (!has(HOME_COPY_READ)) return <StatusPanel t={t} kind="forbidden" />;
  const [{ language: requested }, { defaultLanguage, enabledLanguages }] = await Promise.all([searchParams, siteLanguages()]);
  const language = requested && enabledLanguages.includes(requested) ? requested : defaultLanguage;
  let rows: HomeCopyRow[];
  try {
    rows = await core<HomeCopyRow[]>(`${HOME_COPY_CORE_ROUTE}?language=${encodeURIComponent(language)}`, await sessionToken());
    if (!Array.isArray(rows)) throw new CoreError("unavailable");
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    if (error instanceof CoreError && error.status === 404) notFound();
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={HOME_COPY_PATH} />;
  }
  const promotion = extendedHomeCopyEnabled() && has("platform:content:read") ? await Promise.all([
    core<Array<{ key: string }>>("system/content/promotions", await sessionToken()),
    core<{ key: string | null }>("system/content/promotions/home", await sessionToken()),
  ]).catch(() => null) : null;
  const text = interfaceText(t);
  return <div className="space-y-6">
    <WorkspacePageHeading
      title={text("admin.homecopy.heading")}
      description={text("admin.homecopy.description")}
      actions={<Button asChild variant="outline"><Link href="/site"><ArrowLeft />{text("admin.ui.sitesettings")}</Link></Button>}
    />
    {promotion && <HomePromotionSetting keys={promotion[0].map(row => row.key)} initial={promotion[1].key} canWrite={has(HOME_COPY_WRITE)} />}
    <HomeCopyPilotEditor initial={rows} language={language} languages={enabledLanguages} canWrite={has(HOME_COPY_WRITE)}
      canReadMedia={has("platform:file:read")} extended={extendedHomeCopyEnabled()} />
  </div>;
}
