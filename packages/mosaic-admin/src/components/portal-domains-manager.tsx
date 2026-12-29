"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WorkspacePageHeading } from "@/components/workspace-presentation";

type Mount = {
    kind: "page" | "asset"; path: string; zoneKey: string;
    targetPrefix?: string; preferred?: boolean; enabled?: boolean; preservePath?: boolean; companion?: boolean;
};
type Identity = { applicationKey: string; realmKey: string; api?: {
    zoneKey: string; appKey: string; scope: string; resourceKey?: string; resourceKeys?: string[]; allow: string[];
} };
type Configuration = {
    identity?: Identity & { redirectUri: string; version: number };
    origin: string;
    enabled: boolean;
    defaultApp: Mount | null;
    mounts: Mount[];
    capabilities: string[];
    aliases?: unknown[];
    protectedPaths?: string[];
    publicReads?: string[];
};
type Revision = { configuration: Configuration; version: number; actor: string; action: string; recordedAt: string };
type Pending = { id: string; origin: string; requester: string; mapping: Mount; baseVersion: number };
type Directory = { domains: Revision[]; pending: Pending[] };
type Zone = { key: string; name: string; entryType?: string; enabled?: boolean; pathPattern?: string };
const empty = { origin: "", enabled: true, defaultApp: null, mounts: [], capabilities: ["assets", "site", "locale"] };

async function request<T>(route = "", body?: unknown): Promise<T> {
    const response = await fetch("/api/portal-domains" + route, {
        cache: "no-store",
        ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok) throw new Error(result?.message ?? result?.error ?? String(response.status));
    return result as T;
}

function IdentityRegistration({ published, busy, zh, onRegister }: {
    published: Revision; busy: boolean; zh: boolean; onRegister: (identity: Identity | null) => void;
}) {
    const { origin, identity } = published.configuration;
    const [api, setApi] = useState("");
    const [invalid, setInvalid] = useState(false);
    const [applicationKey, setApplicationKey] = useState(identity?.applicationKey ?? "");
    const [realmKey, setRealmKey] = useState(identity?.realmKey ?? "");
    const t = (en: string, cn: string) => zh ? cn : en;
    return <details className="space-y-3 rounded-md border p-4">
        <summary>{t("Site identity registration", "站点身份登记")} · {origin} · v{published.version}</summary>
        <p className="text-sm text-muted-foreground">{t(
            "Approve sign-in for this published site. Only explicitly listed API operations can use its session. Withdrawing approval invalidates existing site sessions.",
            "为已发布站点批准登录。只有明确列出的业务接口可使用站点会话。撤销登记后，旧会话失效。",
        )}</p>
        <p className="break-all text-sm">{t("Fixed callback", "固定回调")} · {origin}/auth/site/callback</p>
        {identity ? <>
            <p>{identity.applicationKey} · {identity.realmKey} · v{identity.version}</p>
            {identity.api && <pre className="whitespace-pre-wrap break-all text-sm">{JSON.stringify(identity.api, null, 2)}</pre>}
            <Button variant="outline" disabled={busy} onClick={() => onRegister(null)}>{t("Withdraw registration", "撤销登记")}</Button>
        </> : <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
            event.preventDefault();
            if (busy) return;
            let grant: Identity["api"];
            try {
                if (api.trim()) {
                    grant = JSON.parse(api);
                    if (!grant?.zoneKey || !grant.scope || !grant.appKey || !Array.isArray(grant.allow) || !grant.allow.length) throw new Error();
                    const keys = grant.resourceKeys;
                    if (keys !== undefined && (grant.resourceKey !== undefined || !Array.isArray(keys) || !keys.length ||
                        keys.length > 32 || new Set(keys).size !== keys.length ||
                        !keys.every(key => typeof key === "string" && /^[a-zA-Z0-9_:-]{1,96}$/.test(key)))) throw new Error();
                }
            } catch { setInvalid(true); return; }
            setInvalid(false);
            onRegister({ applicationKey: applicationKey.trim(), realmKey: realmKey.trim(), ...(grant && { api: grant }) });
        }}>
            <Label className="grid gap-2">{t("Authentication application key", "认证应用标识")}
                <Input required value={applicationKey} onChange={event => setApplicationKey(event.target.value)} placeholder="client-app" />
            </Label>
            <Label className="grid gap-2">Realm
                <Input required value={realmKey} onChange={event => setRealmKey(event.target.value)} placeholder="default-client" />
            </Label>
            <Label className="grid w-full gap-2">{t("Business API grant (optional JSON)", "业务接口授权（可选 JSON）")}
                <Textarea value={api} onChange={event => setApi(event.target.value)} rows={4}
                    placeholder={'{"zoneKey":"tickets","scope":"tickets","appKey":"desk","allow":["GET /v1/:id"]}'} />
                <span className="text-sm font-normal text-muted-foreground">{t(
                    'List up to 32 unique resources in resourceKeys, or use resourceKey for a single resource.',
                    '使用 resourceKeys 列出最多 32 个不同的资源标识，单个资源也可使用 resourceKey。',
                )}</span>
            </Label>
            {invalid && <p role="alert">{t("Check the API grant format.", "请检查接口授权格式。")}</p>}
            <Button disabled={busy} type="submit">{t("Register published site", "登记已发布站点")}</Button>
        </form>}
    </details>;
}

export function PortalDomainsManager({ canWrite, zh, canRegisterIdentity }: {
    canWrite: boolean; zh: boolean; canRegisterIdentity: boolean;
}) {
    const t = (english: string, chinese: string) => zh ? chinese : english;
    const [directory, setDirectory] = useState<Directory>({ domains: [], pending: [] });
    const [zones, setZones] = useState<Zone[]>([]);
    const [history, setHistory] = useState<Revision[]>([]);
    const [version, setVersion] = useState(0);
    const [draft, setDraft] = useState<Configuration>(empty);
    const [options, setOptions] = useState("{}");
    const [preview, setPreview] = useState<Configuration | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    useEffect(() => {
        void Promise.all([request<Directory>(), fetch("/api/services", { cache: "no-store" }).then(async response => {
            if (!response.ok) throw new Error(String(response.status));
            return response.json() as Promise<Zone[]>;
        })]).then(([data, entries]) => {
            setDirectory(data);
            setZones(entries.filter(zone => zone.entryType === "zone" && zone.enabled !== false));
        }).catch(cause => setError(cause.message));
    }, []);

    async function run(action: () => Promise<void>) {
        setBusy(true); setError(""); setPreview(null);
        try { await action(); }
        catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        finally { setBusy(false); }
    }

    useEffect(() => { setPreview(null); }, [draft, options]);

    function settingsFor(config: Configuration) {
        return JSON.stringify({ aliases: config.aliases ?? [], protectedPaths: config.protectedPaths ?? [], publicReads: config.publicReads ?? [] }, null, 2);
    }

    async function select(revision: Revision) {
        const config = revision.configuration;
        setVersion(revision.version);
        setDraft(config);
        setOptions(settingsFor(config));
        setHistory(await request("/history?" + new URLSearchParams({ origin: config.origin })));
    }

    function configuration() {
        const settings = JSON.parse(options);
        return { ...draft, aliases: settings.aliases, protectedPaths: settings.protectedPaths, publicReads: settings.publicReads };
    }

    async function publish(route: string, body: unknown) {
        const result = await request<Revision>(route, body);
        setDirectory(await request());
        await select(result);
    }

    function preference(mount: Mount, update: (next: Mount) => void) {
        if (mount.kind !== "page" || !mount.zoneKey) return null;
        return <Label className="flex items-center gap-2">
            <input type="checkbox" disabled={busy || mount.enabled === false} checked={Boolean(mount.preferred)}
                onChange={event => update({ ...mount, preferred: event.target.checked })} />
            {t("Preferred link", "全站首选入口")}
        </Label>;
    }

    function zoneOptions() {
        return zones.map(zone => <option key={zone.key} value={zone.key}>{zone.name} · {zone.pathPattern}</option>);
    }

    return <div className="space-y-6">
        <WorkspacePageHeading title={t("Domain mappings", "域名映射")} actions={<Button variant="outline" asChild><Link href="/services">{t("Service management", "服务管理")}</Link></Button>} />
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <section className="space-y-2">
            <h2 className="text-lg font-semibold">{t("Published domains", "已发布域名")}</h2>
            {directory.domains.length === 0 && <p className="text-sm text-muted-foreground">{t("No published mappings", "暂无已发布映射")}</p>}
            {directory.domains.map(revision => <div key={revision.configuration.origin} className="flex flex-wrap items-center gap-3">
                <Button variant="outline" disabled={busy} onClick={() => void run(() => select(revision))}>{revision.configuration.origin}</Button>
                <span className="text-sm">{revision.configuration.enabled ? t("Enabled", "已启用") : t("Disabled", "已停用")} · v{revision.version}</span>
                {revision.configuration.enabled && [revision.configuration.defaultApp, ...revision.configuration.mounts].map(item =>
                    item?.preferred && <span className="text-sm text-muted-foreground" key={item.zoneKey}>
                        {t("Preferred", "首选")} · {item.zoneKey} → {item.path}
                    </span>)}
            </div>)}
        </section>
        {canWrite && <section className="space-y-4 rounded-md border p-4">
            <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">{version ? t("Edit domain", "编辑域名") : t("New domain", "新建域名")}</h2>
                {version > 0 && <Button variant="ghost" onClick={() => { setDraft(empty); setVersion(0); setHistory([]); setOptions("{}"); }}>{t("New domain", "新建域名")}</Button>}
            </div>
            <div className="space-y-2">
                <Label htmlFor="domain-origin">{t("Public origin", "公开 Origin")}</Label>
                <Input id="domain-origin" type="url" value={draft.origin} disabled={version > 0} placeholder="https://site.example.org" onChange={event => setDraft({ ...draft, origin: event.target.value })} />
            </div>
            <Label className="flex items-center gap-2"><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />{t("Enable this domain", "启用这个域名")}</Label>
            <Label className="grid gap-2">{t("Default application", "默认应用")}
                <select className="rounded-md border bg-background p-2" value={draft.defaultApp?.zoneKey ?? ""} onChange={event => setDraft({
                    ...draft, defaultApp: event.target.value ? { kind: "page", path: "/", zoneKey: event.target.value } : null,
                })}>
                    <option value="">Default Site</option>{zoneOptions()}
                </select>
            </Label>
            {draft.defaultApp && preference(draft.defaultApp, defaultApp => setDraft({ ...draft, defaultApp }))}
            <p className="text-sm text-muted-foreground">{t(
                "Choose one full mount per entry. Clear the previous preference first. Existing bookmarks stay on their original site.",
                "每个入口只能选择一个完整挂载。切换前先取消原首选并发布。旧书签继续在原站打开。",
            )}</p>
            <div className="space-y-2">
                <h3 className="font-medium">{t("Explicit mounts", "显式挂载")}</h3>
                {draft.mounts.map((mount, index) => {
                    const update = (value: Mount) => setDraft({ ...draft, mounts: draft.mounts.map((row, i) => i === index ? value : row) });
                    return <div key={index} className="flex flex-wrap items-center gap-2">
                        <Input className="w-36" aria-label={t("Path", "外部路径")} value={mount.path} onChange={event => update({ ...mount, path: event.target.value })} />
                        <select className="rounded-md border bg-background p-2" aria-label={t("Entry", "页面入口")} value={mount.zoneKey} onChange={event => update({ ...mount, zoneKey: event.target.value, preferred: false, targetPrefix: undefined })}>
                            <option value="">{t("Select an entry", "选择入口")}</option>{zoneOptions()}
                        </select>
                        <select className="rounded-md border bg-background p-2" aria-label={t("Mount type", "挂载类型")} value={mount.kind} onChange={event => update({ ...mount, kind: event.target.value === "asset" ? "asset" : "page", preferred: false, companion: false })}>
                            <option value="page">{t("Page", "页面")}</option><option value="asset">{t("Resource", "资源")}</option>
                        </select>
                        <Input className="w-40" aria-label={t("Original prefix", "原路径前缀")} placeholder={t("Original prefix", "原路径前缀")}
                            value={mount.targetPrefix ?? ""} disabled={mount.preservePath}
                            onChange={event => update({ ...mount, targetPrefix: event.target.value || undefined })} />
                        <Label className="flex gap-2"><input type="checkbox" checked={Boolean(mount.preservePath)}
                            onChange={event => update({ ...mount, preservePath: event.target.checked, targetPrefix: undefined })} />{t("Keep original path", "沿用原路径")}</Label>
                        {mount.kind === "asset" && <Label className="flex gap-2"><input type="checkbox" checked={Boolean(mount.companion)}
                            onChange={event => update({ ...mount, companion: event.target.checked })} />{t("Companion assets", "页面伴生资源")}</Label>}
                        <Label className="flex gap-2"><input type="checkbox" checked={mount.enabled !== false}
                            onChange={event => update({ ...mount, enabled: event.target.checked, preferred: false })} />{t("Enabled", "启用")}</Label>
                        {preference(mount, update)}
                        <Button variant="ghost" onClick={() => setDraft({ ...draft, mounts: draft.mounts.filter((_, i) => i !== index) })}>{t("Remove", "移除")}</Button>
                    </div>;
                })}
                <Button variant="outline" onClick={() => setDraft({ ...draft, mounts: [...draft.mounts, { kind: "page", path: "", zoneKey: "" }] })}>{t("Add mount", "新增挂载")}</Button>
            </div>
            <fieldset className="flex flex-wrap gap-3">
                <legend className="mb-2 font-medium">{t("Platform entrances", "平台入口")}</legend>
                {([
                    ["assets", "MF assets", "MF 制品"],
                    ["site", "Site APIs", "站点接口"],
                    ["locale", "Language", "语言"],
                    ["discovery", "Discovery", "公开发现"],
                    ["cache", "Public cache", "公开缓存"],
                    ["upgrade", "WebSocket upgrade", "WebSocket 升级"],
                ] as const).map(([key, english, chinese]) =>
                    <Label key={key} className="flex gap-2"><input type="checkbox" checked={draft.capabilities.includes(key)} onChange={event => setDraft({
                        ...draft, capabilities: event.target.checked ? [...draft.capabilities, key] : draft.capabilities.filter(item => item !== key),
                    })} />{t(english, chinese)}</Label>)
                }
            </fieldset>
            <details className="space-y-2">
                <summary>{t("Aliases, protected paths and public reads", "跳转别名、回跳保护与公开读取")}</summary>
                <Textarea aria-label={t("Advanced rules", "高级规则")} className="font-mono" value={options} onChange={event => setOptions(event.target.value)} rows={6} />
            </details>
            <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={busy} onClick={() => void run(async () => setPreview(await request("/preview", configuration())))}>{t("Preview rules", "预览规则")}</Button>
                <Button disabled={busy} onClick={() => void run(() => publish("/publish", { expectedVersion: version, configuration: configuration() }))}>{t("Publish", "发布")}</Button>
                {version > 0 && draft.enabled && <Button variant="outline" disabled={busy} onClick={() => void run(() => publish("/disable", { expectedVersion: version, origin: draft.origin }))}>{t("Disable", "停用")}</Button>}
            </div>
            {preview && <div role="status" className="space-y-2">
                {[preview.defaultApp, ...preview.mounts].map(item => item?.preferred && preview.enabled &&
                    <p key={item.zoneKey} className="break-all text-sm">
                        {item.targetPrefix ?? item.path} → {preview.origin}{item.path}
                    </p>)}
                <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(preview, null, 2)}</pre>
            </div>}
        </section>}
        {canWrite && canRegisterIdentity && history[0]?.version === version && history[0].configuration.origin === draft.origin &&
            history[0].configuration.enabled && draft.origin.startsWith("https://") &&
            JSON.stringify(history[0].configuration) === JSON.stringify(draft) && settingsFor(draft) === options &&
            <IdentityRegistration key={draft.origin + version} published={history[0]} zh={zh} busy={busy}
                onRegister={identity => void run(() => publish("/identity", { origin: draft.origin, expectedVersion: version, identity }))} />}
        {history.length > 0 && <section className="space-y-2">
            <h2 className="text-lg font-semibold">{t("History", "发布历史")}</h2>
            {history.map(row => <div key={row.version} className="flex flex-wrap items-center gap-3 text-sm">
                <span>v{row.version} · {row.action} · {row.actor} · {row.recordedAt}</span>
                {canWrite && row.version !== version && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => publish("/rollback", {
                    origin: draft.origin, expectedVersion: version, version: row.version,
                }))}>{t("Restore", "恢复")}</Button>}
            </div>)}
        </section>}
        {directory.pending.length > 0 && <section className="space-y-2">
            <h2 className="text-lg font-semibold">{t("Pending requests", "待批申请")}</h2>
            {directory.pending.map(item => <div key={item.id} className="flex flex-wrap items-center gap-3 text-sm">
                <details><summary>{item.origin}{item.mapping.path} → {item.mapping.zoneKey} · {item.requester} · v{item.baseVersion}</summary>
                    <pre className="rounded-md bg-muted p-2 text-xs">{JSON.stringify(item.mapping, null, 2)}</pre>
                </details>
                {canWrite && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => publish(`/requests/${item.id}/approve`, {}))}>{t("Approve", "批准")}</Button>}
            </div>)}
        </section>}
    </div>;
}
