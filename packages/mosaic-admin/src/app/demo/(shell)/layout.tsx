import { notFound } from "next/navigation";
import { connection } from "next/server";
import { WorkspaceShell } from "@/components/workspace-shell";
import { dictionary } from "@/lib/dictionary";
import { demoEnabled, demoUser } from "@/lib/demo";

export default async function DemoShellLayout({ children }: { children: React.ReactNode }) {
  await connection();
  if (!demoEnabled()) notFound();
  const { t, locale } = await dictionary();
  return <WorkspaceShell user={demoUser} t={t} locale={locale}>{children}</WorkspaceShell>;
}
