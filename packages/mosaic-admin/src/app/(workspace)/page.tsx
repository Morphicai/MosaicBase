import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { FileText, ArrowRight, CheckCircle2 } from "lucide-react";
import { matches } from "@mosaic-base/permission";
import { WorkbenchTodos } from "@/components/workbench-todos";


import { dictionary } from "@/lib/dictionary";
import { requireAdmin } from "@/lib/session";
export default async function WorkspacePage() {
  const [{ t }, entry] = await Promise.all([dictionary(), requireAdmin()]);
  if (!entry.user) return null;
  const user = entry.user, canRead = user.perms.some(p => matches(p, "platform:content:read"));
  return <div className="space-y-8"><section><p className="mb-2 text-sm text-muted-foreground">{t.welcome}，{user.fullName || user.account}</p><h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t.workspaceReady}</h2><p className="mt-3 max-w-xl text-sm leading-6 text-muted-foreground">{t.workspaceDescription}</p></section>
    <WorkbenchTodos labels={{
      title: t.todoTitle,
      drafts: t.todoDrafts,
      missing: t.todoMissing,
      storage: t.todoStorage,
      attention: t.todoAttention,
      services: t.todoServices,
      unavailable: t.todoUnavailable,
      retry: t.todoRetry,
      none: t.todoNone,
      reasons: {
        health: t.todoReasonHealth,
        install: t.todoReasonInstall,
        manifest_pending: t.todoReasonManifestPending,
        manifest_fetch: t.todoReasonManifestFetch,
      },
    }} />
    <div className="grid gap-6 md:grid-cols-2"><Card><CardHeader><FileText className="mb-3 size-6 text-muted-foreground" /><CardTitle>{t.articles}</CardTitle><CardDescription>{canRead ? t.contentDescription : t.noContentPermission}</CardDescription></CardHeader>{canRead && <CardContent><Button asChild><Link href="/articles">{t.openArticles}<ArrowRight className="size-4" /></Link></Button></CardContent>}</Card>
    <Card><CardHeader><CheckCircle2 className="mb-3 size-6 text-muted-foreground" /><CardTitle>{t.yourAccount}</CardTitle></CardHeader><CardContent><dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-3 text-sm"><dt className="text-muted-foreground">{t.account}</dt><dd className="break-all">{user.account}</dd><dt className="text-muted-foreground">{t.role}</dt><dd>{user.type === 0 ? t.administrator : t.member}</dd></dl></CardContent></Card></div>
  </div>;
}
