import { matches } from "@mosaic-base/permission";
import { notFound } from "next/navigation";
import { MetadataWorkspace, type MetadataDetail } from "@/components/metadata-workspace";
import { StatusPanel } from "@/components/status-panel";
import { core, CoreError, siteLanguages } from "@/lib/core";
import { contentModelsEnabled } from "@/lib/content-models";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";

export default async function MetadataDetailPage({ params }: { params: Promise<{ path: string[] }> }) {
  if (!contentModelsEnabled()) notFound();
  const [{ t, locale }, { user }, token, { path }] = await Promise.all([dictionary(), requireAdmin(), sessionToken(), params]);
  if (!user || !token) return <StatusPanel t={t} />;
  const has = (permission: string) => user.type === 0 || user.perms.some(held => matches(held, permission));
  if (!has("platform:content:read")) return <StatusPanel t={t} kind="forbidden" />;
  const canDefine = has("platform:content-model:define");
  const canManageAppScopes = has("platform:content-model:grant");
  let initial: MetadataDetail | undefined;
  if (path.length === 1 && path[0] === "new") {
    if (!canDefine) return <StatusPanel t={t} kind="forbidden" />;
  } else {
    const [scope, key] = path;
    if (path.length !== 2 || !(scope === "shared" || canManageAppScopes && /^app:[a-z][a-z0-9-]{0,49}$/.test(scope)) ||
      !/^[a-z][a-z0-9-]{0,39}(?:\.[a-z][a-z0-9-]{0,39}){0,3}$/.test(key)) notFound();
    try { initial = await core<MetadataDetail>("manage/content/metadata/groups/" + encodeURIComponent(scope) + "/" + encodeURIComponent(key), token); }
    catch (error) {
      if (error instanceof CoreError && error.status === 404) notFound();
      return <StatusPanel t={t} retry={"/content-models/metadata/" + path.map(encodeURIComponent).join("/")} />;
    }
  }
  return <MetadataWorkspace key={initial?.address ?? "new"} initial={initial} languages={await siteLanguages()} zh={locale === "zh-CN"}
    canDefine={canDefine} canManageAppScopes={canManageAppScopes} canWrite={has("platform:content:write")} canPublish={has("platform:content:publish")}
    canUseMedia={has("platform:file:read")} canUpload={has("platform:file:write")} />;
}
