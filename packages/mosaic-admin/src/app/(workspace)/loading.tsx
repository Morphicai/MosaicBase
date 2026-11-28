import { WorkspacePageSkeleton } from "@/components/workspace-presentation";
import { dictionary } from "@/lib/dictionary";
import { interfaceText } from "@/lib/interface-text";

export default async function WorkspaceLoading() {
  const { t } = await dictionary();
  return <WorkspacePageSkeleton label={interfaceText(t)("admin.ui.loading")} />;
}
