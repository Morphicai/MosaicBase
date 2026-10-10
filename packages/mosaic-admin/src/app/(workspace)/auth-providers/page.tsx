import { redirect } from "next/navigation";
import { matches } from "@optimus/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { authControlSummary, CoreError } from "@/lib/core";
import { StatusPanel } from "@/components/status-panel";
import { AuthProvidersManager } from "@/components/auth-providers-manager";

export const metadata = { title: "认证来源" };

export default async function AuthProvidersPage() {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(p => matches(p, "platform:auth:read"))) return <StatusPanel t={t} kind="forbidden" />;

  let summary;
  try {
    const token = (await sessionToken())!;
    summary = await authControlSummary(token);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/auth-providers" />;
  }

  const canWrite = entry.user.perms.some(p => matches(p, "platform:auth:write"));
  return <AuthProvidersManager summary={summary} canWrite={canWrite} />;
}
