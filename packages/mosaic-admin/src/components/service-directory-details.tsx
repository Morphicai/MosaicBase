"use client";

import { useState, type ReactNode } from "react";
import { Box, Info, Route, Shield, ShieldCheck, ShieldHalf, ShieldQuestion } from "lucide-react";
import { Popover, Tooltip } from "radix-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";
import type enMessages from "@/lib/messages/en-US.json";
import type { ServiceEntry } from "@/lib/service-management";

type ServiceUi = typeof enMessages.serviceUi;

const trustStyles = {
    "first-party": {
        Icon: ShieldCheck,
        tone: "border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-200",
    },
    "second-party": {
        Icon: ShieldHalf,
        tone: "border-violet-200 bg-violet-50 text-violet-800 dark:border-violet-900 dark:bg-violet-950 dark:text-violet-200",
    },
    "third-party": {
        Icon: Shield,
        tone: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
    },
    unknown: { Icon: ShieldQuestion, tone: "border-border bg-muted text-muted-foreground" },
};

export const serviceTrustLevels = ["first-party", "second-party", "third-party", "unknown"] as const;
export type ServiceTrustLevel = (typeof serviceTrustLevels)[number];

export function serviceTrustLevel(service: ServiceEntry): ServiceTrustLevel {
    const level = service.trustLevel;
    return level === "first-party" || level === "second-party" || level === "third-party" ? level : "unknown";
}

const detailPanel = "z-50 w-80 max-w-[calc(100vw-2rem)] max-h-[var(--radix-popper-available-height)] overflow-y-auto overscroll-contain whitespace-normal rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-md";

export const ServiceDetailsProvider = Tooltip.Provider;

// The preview is available to a pointer or via focus. Activating the same button
// opens a popover that stays available while reading, scrolling or copying.
function ServiceDetails({ label, className, size = "sm", trigger, children }: {
    label: string;
    className?: string;
    size?: "sm" | "icon-xs";
    trigger: ReactNode;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const [preview, setPreview] = useState(false);
    return (
        <Popover.Root open={open} onOpenChange={(next) => {
            setPreview(false);
            setOpen(next);
        }}>
            <Tooltip.Root open={!open && preview} onOpenChange={setPreview}>
                <Tooltip.Trigger asChild>
                    <Popover.Trigger asChild>
                        <Button type="button" variant="ghost" size={size} aria-label={label} className={className}>
                            {trigger}
                        </Button>
                    </Popover.Trigger>
                </Tooltip.Trigger>
                <Tooltip.Portal>
                    <Tooltip.Content side="bottom" align="start" sideOffset={6} collisionPadding={12} className={detailPanel}>
                        {children}
                    </Tooltip.Content>
                </Tooltip.Portal>
            </Tooltip.Root>
            <Popover.Portal>
                <Popover.Content aria-label={label} side="bottom" align="start" sideOffset={6} collisionPadding={12} className={detailPanel} tabIndex={0}>
                    {children}
                </Popover.Content>
            </Popover.Portal>
        </Popover.Root>
    );
}

export function ServiceFieldTip({ label, children }: { label: string; children: ReactNode }) {
    return <Tooltip.Provider delayDuration={250}>
        <ServiceDetails label={label} className="size-7 shrink-0 p-0 text-muted-foreground" trigger={<Info aria-hidden="true" className="size-4" />}>
            <p className="text-xs leading-relaxed">{children}</p>
        </ServiceDetails>
    </Tooltip.Provider>;
}

export function serviceDestinations(service: ServiceEntry, t: ServiceUi) {
    const destinations = [];
    if (service.entryType === "zone" && service.pathPattern) destinations.push(service.pathPattern);
    if (service.entryType === "embed") destinations.push(service.menuTitle ? `${t.embeddedAdmin} · ${service.menuTitle}` : t.embeddedAdmin);
    if (service.scope) {
        const api = service.gatewayTargets?.publicApi;
        const internal = service.gatewayTargets?.internal;
        const admin = service.gatewayTargets?.admin;
        if (api) destinations.push(`/api/${service.scope}/*`);
        if (internal) destinations.push(`/internal/${service.scope}/*`);
        if (admin && service.entryType !== "embed") destinations.push(`/admin/${service.scope}/*`);
        if (!api && !internal && !admin && service.entryType !== "embed") destinations.push(service.scope);
    }
    return destinations;
}

export function ServiceRouting({ service, t }: { service: ServiceEntry; t: ServiceUi }) {
    const scope = service.scope?.trim();
    const version = service.gatewayConfigVersion;
    const destinations = serviceDestinations(service, t);
    if (!destinations.length) return null;
    const label = scope ? `${t.gatewayScope}: ${scope}` : destinations.join(", ");
    return (
        <ServiceDetails
            label={label}
            className="h-auto max-w-full justify-start gap-1.5 px-1.5 py-1 text-left font-normal"
            trigger={<>
                <Route aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                    {destinations.map(destination => <code key={destination} className="block max-w-48 truncate text-xs font-medium">{destination}</code>)}
                </span>
            </>}
        >
            <p className="break-all font-medium">{label}</p>
            {scope && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.gatewayScopeHint}</p>}
            {Object.entries(service.gatewayTargets ?? {}).map(([plane, target]) =>
                <p key={plane} className="mt-1 break-all text-xs"><code>{plane}: {target.serviceKey}{target.basePath}</code></p>
            )}
            {scope && version != null && <p className="mt-2 text-xs text-muted-foreground">{t.gatewayVersion.replace("{version}", String(version))}</p>}
        </ServiceDetails>
    );
}

export function ServiceTrust({ service, t, compact = false }: { service: ServiceEntry; t: ServiceUi; compact?: boolean }) {
    const trust = serviceTrustLevel(service);
    const { Icon, tone } = trustStyles[trust];
    const details = t.trustLevels[trust];
    const grants = service.grants ?? [];
    const count = grants.length === 1 ? t.oneGrant : t.grantCount.replace("{count}", String(grants.length));
    return (
        <ServiceDetails
            label={compact ? `${t.trustLevel}: ${details.label}` : `${t.trustAndGrants}: ${details.label}, ${count}`}
            size={compact ? "icon-xs" : "sm"}
            className={compact ? cn("border hover:brightness-95 dark:hover:brightness-125", tone) : "h-auto gap-1.5 px-1.5 py-1 font-normal"}
            trigger={compact ? <Icon aria-hidden="true" className="size-3.5" /> : <>
                <Badge variant="outline" className={cn("gap-1", tone)}>
                    <Icon aria-hidden="true" className="size-3" />
                    {details.label}
                </Badge>
                {grants.length > 0 && <span aria-hidden="true" className="text-xs tabular-nums text-muted-foreground">{grants.length}</span>}
            </>}
        >
            <p className="font-medium">{details.label}{trust !== "unknown" && <code className="ml-2 text-xs text-muted-foreground">{trust}</code>}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{details.description}</p>
            {!compact && <div className="mt-2 border-t pt-2">
                <p className="text-xs font-medium">{t.grantedCapabilities}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.grantsHint}</p>
                {grants.length ? (
                    <ul className="mt-2 space-y-1">
                        {grants.map((grant, index) => (
                            <li key={`${index}:${grant}`} className="rounded bg-muted px-1.5 py-1 text-xs [overflow-wrap:anywhere]"><code>{grant}</code></li>
                        ))}
                    </ul>
                ) : <p className="mt-2 text-xs text-muted-foreground">{t.noGrants}</p>}
            </div>}
        </ServiceDetails>
    );
}

export function ServiceBuiltIn({ t }: { t: ServiceUi }) {
    return (
        <ServiceDetails
            label={t.builtIn}
            size="icon-xs"
            className="border border-border bg-muted text-muted-foreground"
            trigger={<Box aria-hidden="true" className="size-3.5" />}
        >
            <p className="font-medium">{t.builtIn}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t.builtInHint}</p>
        </ServiceDetails>
    );
}
