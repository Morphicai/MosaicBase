"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import zhMessages from "@/lib/messages/zh-CN.json";
import enMessages from "@/lib/messages/en-US.json";

type OperationsView = {
    appId: string;
    name: string;
    enabled: boolean;
    ownerServiceKey: string | null;
    entryServiceKeys: string[];
    checkedAt: string;
    services: Array<Record<string, any>>;
    mf: { browser: any; node: any };
};
type DiagnoseReport = { startedAt: string; budgetMs: number; services: Array<Record<string, any>> };

const CONFIG_STATES = ["ready", "incomplete", "disabled", "missing"] as const;
const STAGE_STATES = ["ok", "failing", "pending", "rejected", "none", "applied", "unobserved", "disabled", "skipped"] as const;

/**
 * 按应用的运维只读视图:聚合 + 有界诊断。只展示事实维度,
 * 加载恒"未观测"(无消费证据);诊断触发的是 Core 端既有有界检查,
 * 不接收任意 URL、不执行业务写。代次保护:慢响应不覆盖新数据。
 */
export function ApplicationOperations({
    appId,
    locale,
    onClose,
}: {
    appId: string;
    locale: string;
    onClose: () => void;
}) {
    const t = (locale === "zh-CN" ? zhMessages : enMessages).operationsUi as Record<string, string>;
    const [view, setView] = useState<OperationsView | null>(null);
    const [report, setReport] = useState<DiagnoseReport | null>(null);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const generation = useRef(0);

    const load = useCallback(async () => {
        const ticket = ++generation.current;
        setError("");
        try {
            const response = await fetch(`/api/service-applications/${appId}/operations`, { cache: "no-store" });
            const value = await response.json();
            if (!response.ok) throw new Error(value.message || value.error || String(response.status));
            if (ticket !== generation.current) return;
            setView(value);
        } catch (reason) {
            if (ticket !== generation.current) return;
            setError(reason instanceof Error ? reason.message : t.loadFailed);
        }
    }, [appId]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        void load();
        return () => {
            generation.current++;
        };
    }, [load]);

    async function diagnose() {
        if (busy) return;
        const ticket = ++generation.current;
        setBusy(true);
        setError("");
        try {
            const response = await fetch(`/api/service-applications/${appId}/diagnose`, { method: "POST" });
            const value = await response.json();
            if (!response.ok) throw new Error(value.message || value.error || String(response.status));
            if (ticket !== generation.current) return;
            setReport(value);
        } catch (reason) {
            if (ticket !== generation.current) return;
            setError(reason instanceof Error ? reason.message : t.diagnoseFailed);
        } finally {
            setBusy(false);
        }
    }

    const state = (value: string) => <Badge variant={value === "ok" || value === "ready" || value === "applied" ? "secondary" : value === "failing" || value === "missing" || value === "rejected" ? "destructive" : "outline"}>{t[value] ?? value}</Badge>;
    const stage = (value: Record<string, any> | undefined, kind: string) => {
        if (!value) return "—";
        return (
            <div className="space-y-1">
                {state(String(value.state))}
                {value.error && <p className="max-w-56 whitespace-normal break-words text-xs text-muted-foreground">{value.error}</p>}
                {value.next && <p className="max-w-56 whitespace-normal break-words text-xs">{t.next}: {value.next}</p>}
            </div>
        );
    };
    const diagnoseByKey = new Map((report?.services ?? []).map((service) => [service.key, service]));

    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90vh] w-[min(94vw,64rem)] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>
                        {t.title} · {view?.name || appId}
                    </DialogTitle>
                    <DialogDescription>{t.unobservedHint}</DialogDescription>
                </DialogHeader>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                {view && (
                    <div className="space-y-6">
                        <section className="space-y-3" aria-label={t.services}>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-sm font-medium">{t.services}</h3>
                                <div className="flex items-center gap-2">
                                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void load()}>
                                        {t.refresh}
                                    </Button>
                                    <Button size="sm" disabled={busy} onClick={() => void diagnose()}>
                                        {busy ? t.diagnosing : t.diagnose}
                                    </Button>
                                </div>
                            </div>
                            {report && <p className="text-xs text-muted-foreground">{t.diagnoseBudget} {t.checkedAt}: {report.startedAt}</p>}
                            <div className="overflow-x-auto rounded-md border">
                                <Table className="min-w-[900px]">
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{t.relation}</TableHead>
                                            <TableHead>{t.configuration}</TableHead>
                                            <TableHead>{t.health}</TableHead>
                                            <TableHead>{t.manifest}</TableHead>
                                            <TableHead>{t.install}</TableHead>
                                            <TableHead>{t.gateway}</TableHead>
                                            <TableHead>{t.loading}</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {view.services.map((service) => {
                                            const stages = diagnoseByKey.get(service.key)?.stages;
                                            return (
                                                <TableRow key={service.key} data-testid={`ops-${service.key}`}>
                                                    <TableCell>
                                                        <span className="font-medium">{service.key}</span>
                                                        <p className="text-xs text-muted-foreground">
                                                            {service.relation === "owner" ? t.owner : t.entry}
                                                            {service.builtin ? ` · ${t.builtin}` : ""}
                                                        </p>
                                                    </TableCell>
                                                    <TableCell>{state(String(service.configuration))}</TableCell>
                                                    <TableCell>{stage(stages?.health ?? service.health, "health")}</TableCell>
                                                    <TableCell>{stage(stages?.manifest ?? service.manifest, "manifest")}</TableCell>
                                                    <TableCell>{service.install ? stage({ state: service.install.state, error: service.install.error }, "install") : "—"}</TableCell>
                                                    <TableCell className="text-xs">
                                                        {(service.gateway ?? []).length
                                                            ? (service.gateway as Array<{ plane: string; routed: boolean }>).map((plane) => (
                                                                  <div key={plane.plane}>
                                                                      {plane.plane}: {plane.routed ? "✓" : "—"}
                                                                  </div>
                                                              ))
                                                            : "—"}
                                                    </TableCell>
                                                    <TableCell>{service.loading === "unobserved" ? <Badge variant="outline">{t.unobserved}</Badge> : service.loading}</TableCell>
                                                </TableRow>
                                            );
                                        })}
                                        {!view.services.length && (
                                            <TableRow>
                                                <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                                                    {t.noServices}
                                                </TableCell>
                                            </TableRow>
                                        )}
                                    </TableBody>
                                </Table>
                            </div>
                        </section>
                        {(["browser", "node"] as const).map((target) => {
                            const selection = view.mf[target];
                            if (!selection) return null;
                            return (
                                <section key={target} className="space-y-2" aria-label={`${target} ${t.mf}`}>
                                    <h3 className="text-sm font-medium">
                                        {target} {t.mf}
                                    </h3>
                                    <div className="flex flex-wrap gap-2 text-sm">
                                        {(selection.modules as Array<Record<string, any>>).map((module) => (
                                            <Badge key={module.key} variant={module.missing ? "destructive" : module.enabled === false ? "outline" : "secondary"}>
                                                {module.key}
                                                {module.missing ? ` · ${t.moduleMissing}` : ""}
                                            </Badge>
                                        ))}
                                        <Badge variant="outline">{t.loading}: {t.unobserved}</Badge>
                                    </div>
                                </section>
                            );
                        })}
                    </div>
                )}
            </DialogContent>
        </Dialog>
    );
}
