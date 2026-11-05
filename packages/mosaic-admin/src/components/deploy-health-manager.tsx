"use client";
import { useRef, useState } from "react";
import { Activity, Loader2, RefreshCw, Server, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const date = (value: string | null) =>
    value ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC" : t.common.notChecked;
  const message = (code: string) => (t.errors as Record<string, string>)[code] || (t.errors as Record<string, string>)[code.split(":")[0]] || t.errors.FAILED;
  const stateLabel = (state: string) => (t.states as Record<string, string>)[state] || state;

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null);
    try { await work(); }
    catch (failure) {
      setError(failure instanceof RequestFailure ? message(failure.detail.code) : t.errors.FAILED);
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally { setBusy(false); }
  }

  const refresh = () => run(async () => { setOverview(await request<HealthOverview>("health/overview")); });
  const probeNow = () => run(async () => {
    setProbe(await request<ProbeSummaryItem[]>("health/probe", "POST"));
    setOverview(await request<HealthOverview>("health/overview"));
  });

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{t.health.title}</h1>
          <p className="text-sm text-muted-foreground">{t.health.description}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t.health.generatedAt}: {date(overview.generatedAt)}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={refresh}><RefreshCw className="size-4" />{t.common.refresh}</Button>
          {canWrite && <Button size="sm" onClick={probeNow} disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Activity className="size-4" />}{t.health.probeNow}</Button>}
        </div>
      </div>
      {!canWrite && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}
      {error && <Alert variant="destructive"><AlertDescription ref={errorRef} tabIndex={-1}>{error}</AlertDescription></Alert>}

      {probe && (
        <Card>
          <CardHeader><CardTitle>{t.health.probeResult}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {probe.map((item) => (
              <div key={item.targetId} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={item.ok ? "default" : "destructive"}>{item.ok ? t.health.probedOk : t.health.probedFailed}</Badge>
                <span className="font-medium">{item.name}</span>
                {!item.ok && item.reason && <span className="text-xs text-muted-foreground">{item.reason}</span>}
                {item.alerted && <Badge variant="secondary">{t.health.alerted}</Badge>}
                {item.alertError && (
                  <span className="inline-flex items-center gap-1 text-xs text-destructive"><TriangleAlert className="size-3.5" />{t.health.alertError}: {item.alertError}</span>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {overview.targets.length === 0 ? <p className="text-sm text-muted-foreground">{t.health.noTargets}</p> : (
        overview.targets.map((target) => (
          <Card key={target.targetId}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0">
              <div>
                <CardTitle className="inline-flex items-center gap-2">
                  <Server className="size-4 text-muted-foreground" />{target.name}
                  <Badge variant={target.state === "active" ? "default" : "secondary"}>{target.state === "active" ? t.targets.stateActive : t.targets.stateDisabled}</Badge>
                  <Badge variant={target.lastProbeOk ? "default" : "destructive"}>{target.lastProbeOk ? t.health.probeOk : t.health.probeBad}</Badge>
                </CardTitle>
                <CardDescription className="font-mono text-xs">{target.driverKey} · {target.baseUrl} · {t.health.lastProbe}: {date(target.lastProbeAt)}</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground/70">{t.health.deployments}</p>
              {target.deployments.length === 0 ? <p className="text-sm text-muted-foreground">{t.health.noDeployments}</p> : (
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
                      {deployment.state === "unknown" && !deployment.isStale && <Badge variant="outline">{t.states.unknown}</Badge>}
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
