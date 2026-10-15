import { requireAdmin } from "@/lib/session";
import { StatusPanel } from "@/components/status-panel";
import { dictionary } from "@/lib/dictionary";
import { PersonalWorkspace } from "@/components/personal-workspace";

export const metadata = { title: "Account" };
export default async function PersonalPage() {
  const [entry, { t }] = await Promise.all([requireAdmin(), dictionary()]);
  if (!entry.user) return <StatusPanel t={t} />;
  return <PersonalWorkspace user={entry.user} />;
}
