import { dictionary } from "@/lib/dictionary";
import { SecretsWorkspace } from "../secrets-workspace";

export async function generateMetadata() { const { t } = await dictionary(); return { title: t.secretsUi.title }; }
export default async function SecretGroupPage({ params }: { params: Promise<{ group: string }> }) {
  const { group } = await params;
  return <SecretsWorkspace groupName={group} />;
}
