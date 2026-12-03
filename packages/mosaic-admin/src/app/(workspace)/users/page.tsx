import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { adminUserList, roleList, CoreError, core } from "@/lib/core";
import { adminDomainConnections, adminInvitationList } from "@/lib/auth-management";
import { StatusPanel } from "@/components/status-panel";
import { UsersManager } from "@/components/users-manager";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.operatoraccounts") }; }

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:user:read"))) return <StatusPanel t={t} kind="forbidden" />;

  const params = await searchParams;
  const page = Math.max(1, Number(params.page) || 1);
  const account = typeof params.account === "string" ? params.account : "";
  const status = params.status === "0" || params.status === "1" ? Number(params.status) as 0 | 1 : undefined;

  let data;
  let roles;
  let ssoConnections: Awaited<ReturnType<typeof adminDomainConnections>> | null = null;
  let languages: string[] = [];
  let invitations: Awaited<ReturnType<typeof adminInvitationList>> | null = null;
  try {
    const token = (await sessionToken())!;
    [data, roles, ssoConnections, invitations, languages] = await Promise.all([
      adminUserList(token, { page, size: 15, account: account || undefined, status }),
      entry.user.perms.some(p => matches(p, "platform:role:read")) ? roleList(token, { page: 1, size: 100 }) : Promise.resolve(null),
      // 预绑定入口只对超管开放(控制面 RequireSuperAdmin,BFF 同样只放行 type=0)。
      entry.user.type === 0 ? adminDomainConnections(token) : Promise.resolve(null),
      // 邀请管理同为超管控制面能力;失败不阻塞用户列表。
      entry.user.type === 0 ? adminInvitationList(token).catch(() => null) : Promise.resolve(null),
      entry.user.type === 0 ? core<string[]>("system/messaging/languages", token).catch(() => []) : Promise.resolve([]),
    ]);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/users" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:user:write"));
  return <UsersManager initial={data} roles={roles?.items ?? null} currentUserId={entry.user.id} isSuperAdmin={entry.user.type === 0} canWrite={canWrite} ssoConnections={ssoConnections} invitations={invitations} invitationLanguages={languages} />;
}
