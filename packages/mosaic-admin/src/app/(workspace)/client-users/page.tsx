import { redirect } from "next/navigation";
import { matches } from "@optimus/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { clientUserList, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { ClientUsersManager } from "@/components/client-users-manager";

export const metadata = { title: "C 端用户" };

export default async function ClientUsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:client-user:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const keyword = typeof params.keyword === "string" ? params.keyword : "";
  const status = params.status === "active" || params.status === "banned" ? params.status : "";

  let data;
  try {
    const token = (await sessionToken())!;
    data = await clientUserList(token, { page, size: 15, keyword: keyword || undefined, status: status || undefined });
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/client-users" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:client-user:write"));
  return <ClientUsersManager initial={data} canWrite={canWrite} />;
}
