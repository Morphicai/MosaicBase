"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { Activity, ArrowRight, RefreshCw, Rocket, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { HealthOverview, ProbeSummaryItem } from "@/lib/deploy-management";

type Failure = { code: string; status?: number };
class RequestFailure extends Error {
  constructor(public detail: Failure) { super(detail.code); }
}
const CODE_RE = /^[A-Z][A-Z0-9_]{2,100}(:[A-Za-z0-9_.:-]{1,64})?$/;
async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/deploy/" + path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(130000),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch { throw new RequestFailure({ code: "NETWORK_UNAVAILABLE" }); }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const raw = value?.failureCode || value?.message || "";
    throw new RequestFailure({
      code: typeof raw === "string" && CODE_RE.test(raw) ? raw : response.status === 403 ? "FORBIDDEN" : "FAILED",
      status: response.status,
    });
  }
  return value as T;
}

export function DeployHealthManager({ initial, canWrite, locale }: { initial: HealthOverview; canWrite: boolean; locale: string }) {
  const t = (locale === "zh-CN" ? zh : en).deployUi;
  const [overview, setOverview] = useState(initial);
  const [probe, setProbe] = useState<ProbeSummaryItem[] | null>(null);
  const [pending, setPending] = useState<"refresh" | "probe" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const date = (value: string | null) =>
    value ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC" : t.common.notChecked;
  const message = (code: string) => (t.errors as Record<string, string>)[code] || (t.errors as Record<string, string>)[code.split(":")[0]] || t.errors.FAILED;
  const stateLabel = (state: string) => (t.states as Record<string, string>)[state] || state;

  async function run(kind: "refresh" | "probe", work: () => Promise<void>) {
    if (pending) return;
    setPending(kind); setError(null);
    try { await work(); }
    catch (failure) {
      setError(failure instanceof RequestFailure ? message(failure.detail.code) : t.errors.FAILED);
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally { setPending(null); }
  }

  const refresh = () => run("refresh", async () => { setOverview(await request<HealthOverview>("health/overview")); });
  const probeNow = () => run("probe", async () => {
    setProbe(await request<ProbeSummaryItem[]>("health/probe", "POST"));
    setOverview(await request<HealthOverview>("health/overview"));
  });

  return (
    <div className="space-y-6">
      <WorkspacePageHeading title={t.health.title} description={t.health.description} actions={
        <>
          <Button variant="outline" size="sm" onClick={refresh} disabled={pending !== null}><RefreshCw className="size-4" />{t.common.refresh}</Button>
          {canWrite && <Button size="sm" onClick={probeNow} disabled={pending !== null || overview.targets.length === 0}><Activity className="size-4" />{t.health.probeNow}</Button>}
        </>
      }>
        <p className="text-xs leading-relaxed text-muted-foreground">{t.health.generatedAt}: <time dateTime={overview.generatedAt}>{date(overview.generatedAt)}</time></p>
      </WorkspacePageHeading>
      {!canWrite && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription ref={errorRef} tabIndex={-1}>{error}</AlertDescription></Alert>}

      {(pending === "probe" || probe) && (
        <Card>
          <CardHeader><CardTitle>{t.health.probeResult}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {pending === "probe" ? <SkeletonRegion label={t.health.probing}><SkeletonRows rows={1} /></SkeletonRegion> : probe?.map((item) => (
              <div key={item.targetId} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={item.ok ? "default" : "destructive"}>{item.ok ? t.health.probedOk : t.health.probedFailed}</Badge>
                <span className="font-medium">{item.name}</span>
                {!item.ok && item.reason && <span className="text-xs text-muted-foreground">{item.reason}</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {pending === "refresh" ? <Card><CardContent><SkeletonRegion label={t.health.loading}><SkeletonRows /></SkeletonRegion></CardContent></Card>
        : overview.targets.length === 0 ? (
          <EmptyState icon={<Activity />} title={t.health.noTargets} description={t.health.emptyHint} action={
            <Button asChild variant="outline" size="sm"><Link href="/deploy-targets">{t.health.viewTargets}<ArrowRight className="size-4" /></Link></Button>
          } />
        ) : (
        overview.targets.map((target) => (
          <Card key={target.targetId}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div className="min-w-0 space-y-2">
                <CardTitle className="flex flex-wrap items-center gap-2 leading-snug">
                  <Server className="size-4 text-muted-foreground" />{target.name}
                  <Badge variant={target.state === "active" ? "default" : "secondary"}>{target.state === "active" ? t.targets.stateActive : t.targets.stateDisabled}</Badge>
                  <Badge variant={target.lastProbeOk ? "default" : "destructive"}>{target.lastProbeOk ? t.health.probeOk : t.health.probeBad}</Badge>
                </CardTitle>
                <CardDescription className="text-xs leading-relaxed [overflow-wrap:anywhere]">{target.driverKey} · {target.baseUrl} · {t.health.lastProbe}: {date(target.lastProbeAt)}</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground/70">{t.health.deployments}</p>
              {target.deployments.length === 0 ? <EmptyState compact icon={<Rocket />} title={t.health.noDeployments} description={t.health.deploymentsHint} /> : (
                <div className="space-y-2">
                  {target.deployments.map((deployment) => (
                    <div key={deployment.deploymentId} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
                      <span className="font-medium">{deployment.appName}</span>
                      <Badge variant="secondary">{deployment.envName}</Badge>
                      {deployment.isStale ? (
                        <Badge variant="outline" className="border-amber-500 text-amber-600">
                          {t.deployments.staleLabel}: {stateLabel(deployment.state)} · {date(deployment.checkedAt)}
                        </Badge>
                      ) : (
                        <Badge variant={deployment.state === "healthy" ? "default" : deployment.state === "failed" || deployment.state === "unhealthy" ? "destructive" : "secondary"}>
                          {stateLabel(deployment.state)}
                        </Badge>
                      )}
                      {deployment.isDeploying && <Badge variant="secondary">{t.deployments.isDeploying}</Badge>}
                      <span className="text-xs text-muted-foreground">{t.deployments.checkedAt}: {date(deployment.checkedAt)}</span>
                      {deployment.resolvedUrl && (
                        <a href={deployment.resolvedUrl} target="_blank" rel="noreferrer" className="truncate text-xs text-primary underline-offset-2 hover:underline">{deployment.resolvedUrl}</a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
