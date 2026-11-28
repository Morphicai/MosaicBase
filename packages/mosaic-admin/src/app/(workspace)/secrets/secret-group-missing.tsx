import Link from "next/link";
import { FolderKey } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import type { Dictionary } from "@/lib/dictionary";

export function SecretGroupMissing({ t }: { t: Dictionary }) {
  return (
    <div className="space-y-6">
      <WorkspacePageHeading title={t.secretsUi.title} />
      <EmptyState icon={<FolderKey />} title={t.secretsUi.groupNotFound} description={t.secretsUi.groupNotFoundHint}
        action={<Button asChild variant="outline"><Link href="/secrets">{t.secretsUi.backToGroups}</Link></Button>} />
    </div>
  );
}
