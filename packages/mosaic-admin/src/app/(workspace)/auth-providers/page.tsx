import { interfaceText } from "@/lib/interface-text";
import { redirect } from "next/navigation";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { authWorkspace } from "@/lib/auth-management";
import { StatusPanel } from "@/components/status-panel";
import { AuthWorkspaceView } from "@/components/auth/auth-workspace";

export async function generateMetadata() { const { t } = await dictionary(); return { title: interfaceText(t)("admin.ui.authenticationsource") }; }

export default async function AuthProvidersPage() {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (entry.user.type !== 0) return <StatusPanel t={t} kind="forbidden" />;

  let summary;
  try {
    const token = (await sessionToken())!;
    summary = await authWorkspace(token);
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/auth-providers" />;
  }

  return <AuthWorkspaceView initial={summary} locale={locale} />;
}
