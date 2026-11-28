import { matches } from "@mosaic-base/permission";
import { notFound } from "next/navigation";
import { PromotionEditor, type PromotionDetails, type PromotionSummary } from "@/components/promotion-editor";
import { StatusPanel } from "@/components/status-panel";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { core, siteLanguages } from "@/lib/core";
import { dictionary } from "@/lib/dictionary";
import { extendedHomeCopyEnabled } from "@/lib/home-copy-pilot";
import { requireAdmin, sessionToken } from "@/lib/session";

export default async function PromotionsPage({ searchParams }: { searchParams: Promise<{ key?: string; create?: string }> }) {
  if (!extendedHomeCopyEnabled()) notFound();
  const [{ t, locale }, { user }, { key, create }, token, languages] = await Promise.all([dictionary(), requireAdmin(), searchParams, sessionToken(), siteLanguages()]);
  if (!user || !token) return <StatusPanel t={t} />;
  const has = (code: string) => user.perms.some(permission => matches(permission, code));
  if (!has("platform:content:read")) return <StatusPanel t={t} kind="forbidden" />;
  const root = "system/content/promotions";
  let list: PromotionSummary[], entry: PromotionDetails | undefined;
  try {
    list = await core<PromotionSummary[]>(root, token);
    const target = create === "1" ? undefined : list.find(row => row.key === key) ?? list[0];
    if (target) entry = await core<PromotionDetails>(root + "/" + encodeURIComponent(target.key), token);
  } catch {
    return <StatusPanel t={t} retry="/content-models/promotions" />;
  }
  return <div className="space-y-6">
    <WorkspacePageHeading title={locale === "zh-CN" ? "推广说明" : "Promotions"} />
    <PromotionEditor key={entry?.key ?? "create"} rows={list} initial={entry} languages={languages}
      canWrite={has("platform:content:write")} canPublish={has("platform:content:publish")} />
  </div>;
}
