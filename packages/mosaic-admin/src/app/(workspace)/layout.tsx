import { WorkspaceShell } from "@/components/workspace-shell";
import { StatusPanel } from "@/components/status-panel";
import { requireAdmin } from "@/lib/session";
import { dictionary } from "@/lib/dictionary";
export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const [{ t, locale }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return <main className="min-h-svh bg-muted/30 p-6 pt-24"><StatusPanel t={t} /></main>;
  return <WorkspaceShell user={entry.user} t={t} locale={locale}>{children}</WorkspaceShell>;
}
