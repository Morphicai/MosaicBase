import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { CoreError } from "@/lib/core";
import { secretsWorkspace, secretGroupSecrets } from "@/lib/secrets-management";
import { StatusPanel } from "@/components/status-panel";
import { SecretsManager } from "@/components/secrets-manager";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.secretsUi.title }; }
export default async function SecretsPage({ searchParams }: { searchParams: Promise<{ group?: string }> }) {
  const [{ t, locale }, entry, params] = await Promise.all([dictionary(), requireAdmin(), searchParams]);
  if (!entry.user) return <StatusPanel t={t} />;
  if (!entry.user.perms.some(held => matches(held, "platform:secrets:read"))) return <StatusPanel t={t} kind="forbidden" />;
  try {
    const token = (await sessionToken())!;
    const workspace = await secretsWorkspace(token);
    const group = params.group && workspace.groups.some(g => g.name === params.group) ? params.group : undefined;
    const secrets = group ? await secretGroupSecrets(token, group) : [];
    return <SecretsManager initial={workspace.groups} initialSecrets={secrets} activeGroup={group ?? null}
      canWrite={entry.user.perms.some(held => matches(held, "platform:secrets:write"))}
      canRotate={entry.user.perms.some(held => matches(held, "platform:secrets:rotate"))} locale={locale} />;
  } catch (error) {
    if (error instanceof CoreError && error.kind === "unauthenticated") redirect("/login");
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry="/secrets" />;
  }
}
