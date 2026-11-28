import { Suspense } from "react";
import { redirect } from "next/navigation";
import { matches } from "@mosaic-base/permission";
import { SecretsManager, type SecretsView } from "@/components/secrets-manager";
import { StatusPanel } from "@/components/status-panel";
import { WorkspacePageSkeleton } from "@/components/workspace-presentation";
import { CoreError } from "@/lib/core";
import { dictionary, type Dictionary } from "@/lib/dictionary";
import { secretsWorkspace, secretGroupSecrets } from "@/lib/secrets-management";
import { requireAdmin, sessionToken } from "@/lib/session";
import { SecretGroupMissing } from "./secret-group-missing";

type Access = { canWrite: boolean; canRotate: boolean };

export async function SecretsWorkspace({ groupName }: { groupName?: string }) {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <StatusPanel t={t} />;
  const { perms } = entry.user;
  if (!perms.some(held => matches(held, "platform:secrets:read"))) return <StatusPanel t={t} kind="forbidden" />;
  const token = (await sessionToken())!;
  return (
    <Suspense fallback={<WorkspacePageSkeleton label={groupName === undefined ? t.secretsUi.loadingGroups : t.secretsUi.loadingKeys} />}>
      <SecretsContent t={t} locale={locale} token={token} groupName={groupName}
        canWrite={perms.some(held => matches(held, "platform:secrets:write"))}
        canRotate={perms.some(held => matches(held, "platform:secrets:rotate"))} />
    </Suspense>
  );
}

async function loadView(token: string, groupName?: string): Promise<SecretsView | null> {
  const { groups, environments } = await secretsWorkspace(token);
  if (groupName === undefined) return { kind: "groups", groups, environments };
  const group = groups.find(item => item.name === groupName);
  if (!group) return null;
  const secrets = await secretGroupSecrets(token, group.name);
  return { kind: "keys", group, secrets, environments };
}

async function SecretsContent({ t, locale, token, groupName, ...access }: Access & {
  t: Dictionary; locale: string; token: string; groupName?: string;
}) {
  let view: SecretsView | null;
  try {
    view = await loadView(token, groupName);
  } catch (error) {
    if (error instanceof CoreError) {
      if (error.kind === "unauthenticated") redirect("/login");
      if (groupName !== undefined && error.status === 404) return <SecretGroupMissing t={t} />;
    }
    const retry = groupName === undefined ? "/secrets" : `/secrets/${encodeURIComponent(groupName)}`;
    return <StatusPanel t={t} kind={error instanceof CoreError && error.kind === "forbidden" ? "forbidden" : "unavailable"} retry={retry} />;
  }
  if (!view) return <SecretGroupMissing t={t} />;
  return <SecretsManager key={view.kind === "keys" ? view.group.groupId : "groups"} view={view} locale={locale} {...access} />;
}
