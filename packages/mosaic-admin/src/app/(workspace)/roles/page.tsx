import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { roleList, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { RolesManager } from "@/components/roles-manager";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.roles") }; }

export default async function RolesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:role:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const name = typeof params.name === "string" ? params.name : "";

  let data;
  try {
    const token = (await sessionToken())!;
    data = await roleList(token, { page, size: 15, name: name || undefined });
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/roles" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:role:write"));
  const canPermWrite = entry.user.perms.some(p => matches(p, "platform:permission:write"));
  return <RolesManager initial={data} canWrite={canWrite} canPermWrite={canPermWrite} canGrantSensitive={Number(entry.user.type) === 0} />;
}
