import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import Link from "next/link";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { siteGet, CoreError } from "@/lib/core";
import { systemContentFields } from "@/lib/content-models";
import { SYSTEM_CONTENT_MODELS } from "@/lib/content-models-contract";
import { StatusPanel } from "@/components/status-panel";
import { SiteConfigForm } from "@/components/site-config-form";
import { Button } from "@/components/ui/button";
import { HOME_COPY_PATH, HOME_COPY_READ, homeCopyPilotEnabled } from "@/lib/home-copy-pilot";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.sitesettings") }; }

export default async function SitePage() {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:document:read"))) return <StatusPanel t={t} kind="forbidden" />;

  let config, extensionSchema;
  try {
    const token = (await sessionToken())!;
    [config, extensionSchema] = await Promise.all([siteGet(token), systemContentFields(token, SYSTEM_CONTENT_MODELS.site)]);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/site" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:document:write"));
  const canReadCopy = homeCopyPilotEnabled() && (entry.user.perms.includes("*") || entry.user.perms.some(p => matches(p, HOME_COPY_READ)));
  return <SiteConfigForm initial={config} canWrite={canWrite} extensionSchema={extensionSchema}
    extraAction={canReadCopy ? <Button asChild variant="outline" size="sm"><Link href={HOME_COPY_PATH}>{interfaceText(t)("admin.homecopy.heading")}</Link></Button> : undefined}
    canReadMedia={entry.user.perms.some(p => matches(p, "platform:file:read"))}
    canUploadMedia={entry.user.perms.some(p => matches(p, "platform:file:write"))} />;
}
