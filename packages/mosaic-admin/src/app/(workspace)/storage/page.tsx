import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { storageWorkspace } from "@/lib/storage-management";
import { StatusPanel } from "@/components/status-panel";
import { StorageManager } from "@/components/storage-manager";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.storageUi.title }; }
export default async function StoragePage() {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(held => matches(held, "platform:storage:read"))) return <StatusPanel t={t} kind="forbidden" />;
  try { return <StorageManager initial={await storageWorkspace((await sessionToken())!)} locale={locale} canWrite={entry.user.perms.some(held => matches(held, "platform:storage:write"))} />; }
  catch (error) { if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login"); return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/storage" />; }
}
