import { WorkspaceShell } from "@/components/workspace-shell";
import { dictionary } from "@/lib/dictionary";
import { demoUser } from "@/lib/demo";

export default async function DemoShellLayout({ children }: { children: React.ReactNode }) {
  const { t, locale } = await dictionary();
  return <WorkspaceShell user={demoUser} t={t} locale={locale}>{children}</WorkspaceShell>;
}
