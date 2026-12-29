import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { AlertCircle, LockKeyhole } from "lucide-react";


import type { Dictionary } from "@/lib/dictionary";
export function StatusPanel({ t, kind = "unavailable", retry = "/" }: { t: Dictionary; kind?: "unavailable" | "forbidden" | "workspaceApprovalRequired"; retry?: string }) {
  const Icon = kind === "unavailable" ? AlertCircle : LockKeyhole;
  return <Card className="mx-auto w-full max-w-xl"><CardContent className="flex flex-col items-center gap-4 py-12 text-center">
    <Icon className="size-10 text-muted-foreground" />
    <h1 className="text-xl font-semibold">{t[kind]}</h1>
    {kind === "unavailable" && <p className="text-sm text-muted-foreground">{t.unavailableDescription}</p>}
    <Button asChild>{kind === "forbidden" ? <Link href="/">{t.backHome}</Link> : <a href={retry}>{t.retry}</a>}</Button>
  </CardContent></Card>;
}
