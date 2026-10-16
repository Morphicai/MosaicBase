import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { siteGet, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { SiteConfigForm } from "@/components/site-config-form";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.sitesettings") }; }

export default async function SitePage() {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:document:read"))) return <StatusPanel t={t} kind="forbidden" />;

  let config;
  try {
    config = await siteGet((await sessionToken())!);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/site" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:document:write"));
  return <SiteConfigForm initial={config} canWrite={canWrite}
    canReadMedia={entry.user.perms.some(p => matches(p, "platform:file:read"))}
    canUploadMedia={entry.user.perms.some(p => matches(p, "platform:file:write"))} />;
}
