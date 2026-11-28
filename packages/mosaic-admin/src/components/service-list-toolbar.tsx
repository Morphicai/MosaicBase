"use client";

import { useRef } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type enMessages from "@/lib/messages/en-US.json";
import { serviceTrustLevels, type ServiceTrustLevel } from "./service-directory-details";

export type IntegrationStatus = "enabled" | "pending" | "disabled";
export type HealthStatus = "healthy" | "unavailable" | "unprobed";
export type ServiceListView = {
    query: string;
    trust: "all" | ServiceTrustLevel;
    integration: "all" | IntegrationStatus;
    health: "all" | HealthStatus;
    sort: "default" | "name-asc" | "name-desc" | "trust";
};

export const defaultServiceListView: ServiceListView = {
    query: "", trust: "all", integration: "all", health: "all", sort: "default",
};

export function hasServiceFilters(view: ServiceListView) {
    return view.query.trim() !== "" || view.trust !== "all" || view.integration !== "all" || view.health !== "all";
}

function ListSelect<T extends string>({ label, value, options, onChange }: {
    label: string;
    value: T;
    options: ReadonlyArray<readonly [T, string]>;
    onChange: (value: T) => void;
}) {
    return <Select value={value} onValueChange={next => {
        const option = options.find(([key]) => key === next);
        if (option) onChange(option[0]);
    }}>
        <SelectTrigger aria-label={label} size="sm" className="w-full min-w-0 sm:w-fit"><SelectValue /></SelectTrigger>
        <SelectContent position="popper" align="start">
            {options.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}
        </SelectContent>
    </Select>;
}

export function ServiceListToolbar({ view, onChange, shown, total, t }: {
    view: ServiceListView;
    onChange: (view: ServiceListView) => void;
    shown: number;
    total: number;
    t: typeof enMessages.serviceUi;
}) {
    const search = useRef<HTMLInputElement>(null);
    const canReset = hasServiceFilters(view) || view.sort !== "default" || view.query !== "";
    return <div className="space-y-2">
        <div className="flex flex-col gap-2 xl:flex-row xl:flex-wrap xl:items-center">
            <div className="relative xl:flex-1 xl:basis-52">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input id="service-list-search" ref={search} type="search" aria-label={t.searchApplications} placeholder={t.searchApplicationPlaceholder}
                    value={view.query} onChange={event => onChange({ ...view, query: event.target.value })} className="h-8 pl-8" />
            </div>
            <div className="grid min-w-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <ListSelect label={t.trustLevel} value={view.trust} onChange={trust => onChange({ ...view, trust })}
                    options={[["all", t.allTrustLevels], ...serviceTrustLevels.map(level => [level, t.trustLevels[level].label] as const)]} />
                <ListSelect label={t.integrationStatus} value={view.integration} onChange={integration => onChange({ ...view, integration })}
                    options={[["all", t.allIntegrationStatuses], ["enabled", t.integrationEnabled], ["pending", t.integrationPending], ["disabled", t.integrationDisabled]]} />
                <ListSelect label={t.runtime} value={view.health} onChange={health => onChange({ ...view, health })}
                    options={[["all", t.allHealthStatuses], ["healthy", t.healthy], ["unavailable", t.unavailable], ["unprobed", t.noProbe]]} />
                <ListSelect label={t.sortApplications} value={view.sort} onChange={sort => onChange({ ...view, sort })}
                    options={[["default", t.sortDefault], ["name-asc", t.sortNameAscending], ["name-desc", t.sortNameDescending], ["trust", t.sortTrust]]} />
            </div>
        </div>
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-2">
            <p aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
                {t.applicationResultCount.replace("{shown}", String(shown)).replace("{total}", String(total))}
            </p>
            {canReset && <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => {
                onChange(defaultServiceListView);
                search.current?.focus();
            }}>{t.resetApplicationView}</Button>}
        </div>
    </div>;
}
