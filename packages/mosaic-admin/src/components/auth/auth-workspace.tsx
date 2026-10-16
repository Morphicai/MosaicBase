"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { copyText } from "@/lib/clipboard";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
    Card,
    CardAction,
    CardContent,
    CardHeader,
    CardTitle,
} from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import zhMessages from "@/lib/messages/zh-CN.json";
import enMessages from "@/lib/messages/en-US.json";
import { useInterfaceLocale } from "@/components/providers";
import type { ProviderUiTranslations } from "@mosaic-base/auth-provider-contract";
import type {
    AuthWorkspace,
    AuthConnection,
    AuthIntegration,
    AuthDispute,
    ProviderManifest,
    ProviderField,
} from "@/lib/auth-management";

type Source = {
    type: "connection" | "integration";
    key: string;
    name: string;
    providerKind: string;
    enabled: boolean;
    config: Record<string, unknown> | null;
    credentialRef?: string;
};
type FormState = {
    kind: string;
    displayName: string;
    values: Record<string, unknown>;
    source?: Source;
};
type FieldsProps = {
    fields: ProviderField[];
    values: Record<string, unknown>;
    change: (key: string, value: unknown) => void;
    configured?: Record<string, boolean>;
    disabled?: boolean;
};
export function ProviderFields({
    fields,
    values,
    change,
    configured,
    disabled,
}: FieldsProps) {
    const locale = useInterfaceLocale();
    return (
        <>
            {fields.map((raw) => {
                const field = localizedUi(raw, locale);
                return (
                    <div key={field.key} className="space-y-2">
                        <Label htmlFor={`provider-${field.key}`}>
                            {field.label}
                            {field.required &&
                            !field.disabled &&
                            !(
                                field.type === "secret" &&
                                configured?.[field.key]
                            )
                                ? " *"
                                : ""}
                        </Label>
                        {field.type === "boolean" ? (
                            <Checkbox
                                id={`provider-${field.key}`}
                                checked={values[field.key] === true}
                                disabled={
                                    disabled || field.disabled || field.readOnly
                                }
                                onCheckedChange={(checked) =>
                                    change(field.key, checked === true)
                                }
                            />
                        ) : field.multiline ? (
                            <Textarea
                                id={`provider-${field.key}`}
                                disabled={
                                    disabled || field.disabled || field.readOnly
                                }
                                value={String(values[field.key] ?? "")}
                                onChange={(e) =>
                                    change(field.key, e.target.value)
                                }
                                autoComplete="off"
                            />
                        ) : (
                            <Input
                                id={`provider-${field.key}`}
                                type={
                                    field.type === "secret"
                                        ? "password"
                                        : field.type === "number"
                                        ? "number"
                                        : field.type === "url"
                                        ? "url"
                                        : "text"
                                }
                                disabled={
                                    disabled || field.disabled || field.readOnly
                                }
                                value={String(values[field.key] ?? "")}
                                onChange={(e) =>
                                    change(
                                        field.key,
                                        field.type === "number"
                                            ? Number(e.target.value)
                                            : e.target.value,
                                    )
                                }
                                autoComplete={
                                    field.type === "secret"
                                        ? "new-password"
                                        : "off"
                                }
                            />
                        )}
                        {field.help && (
                            <p className="text-xs text-muted-foreground">
                                {field.help}
                            </p>
                        )}
                    </div>
                );
            })}
        </>
    );
}
function localizedUi<T extends { i18n?: ProviderUiTranslations }>(
    value: T,
    locale: string,
): T {
    const strings = value.i18n?.[locale];
    if (!strings) return value;
    return {
        ...value,
        ...Object.fromEntries(
            ["label", "help", "name", "displayName"]
                .filter(
                    (key) =>
                        typeof strings[key as keyof typeof strings] ===
                        "string",
                )
                .map((key) => [key, strings[key as keyof typeof strings]]),
        ),
    };
}
const safeUrl = (value: unknown) => {
    try {
        const url = new URL(String(value));
        return ["https:", "http:"].includes(url.protocol) &&
            !url.username &&
            !url.password
            ? url.href
            : null;
    } catch {
        return null;
    }
};
function initialValues(manifest: ProviderManifest, source?: Source) {
    let config = { ...source?.config };
    if (manifest.admin?.panelKey === "better-auth-connect")
        config.serviceUrl = String(config.issuer || "").replace(
            /\/api\/auth\/?$/,
            "",
        );
    if (manifest.admin?.panelKey === "native-connect")
        config = {
            allowUsername: true,
            allowEmail: false,
            allowPhone: false,
            registrationEnabled: config.registrationEnabled === true,
            minimumPasswordLength:
                (config.password as { minimumLength?: number })
                    ?.minimumLength || 8,
            maximumPasswordLength:
                (config.password as { maximumLength?: number })
                    ?.maximumLength || 128,
        };
    return Object.fromEntries(
        (manifest.sourcePublicFields || []).map((field) => [
            field.key,
            config[field.key] ??
                field.defaultValue ??
                (field.type === "boolean" ? false : ""),
        ]),
    );
}
export function AuthWorkspaceView({
    initial,
    locale,
}: {
    initial: AuthWorkspace;
    locale: string;
}) {
    const t = (locale === "zh-CN" ? zhMessages : enMessages).authUi;
    const [data, setData] = useState(initial),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(""),
        [notice, setNotice] = useState(false);
    const catalog = data.catalog.map((manifest) =>
        localizedUi(manifest, locale),
    );
    const busyRef = useRef(false);
    const [callbackCopy, setCallbackCopy] = useState<{
        url: string;
        copied: boolean;
    } | null>(null);
    const [reviewing, setReviewing] = useState<AuthDispute | null>(null),
        [reviewDecision, setReviewDecision] = useState<
            "no-transfer" | "manual-recovery-required"
        >("no-transfer");
    const [sourceForm, setSourceForm] = useState<FormState | null>(null),
        [selected, setSelected] = useState<string>(""),
        [details, setDetails] = useState<Record<string, unknown> | null>(null);
    const [realmKey, setRealmKey] = useState(
        initial.summary.realms[0]?.realmKey || "",
    );
    const [project, setProject] = useState<{
        realmKey?: string;
        name: string;
        domain: string;
        redirect: string;
    } | null>(null);
    const [publishing, setPublishing] = useState<{
        connection: AuthConnection;
        name: string;
        order: number;
        isDefault: boolean;
    } | null>(null);
    const [domain, setDomain] = useState<{
        key?: string;
        name: string;
        policy: string;
    } | null>(null);
    const [confirm, setConfirm] = useState<{
            title: string;
            action: (mode: "pause" | "revoke") => Promise<unknown>;
            sessionChoice: boolean;
        } | null>(null),
        [sessionAction, setSessionAction] = useState<"pause" | "revoke">(
            "pause",
        );
    const [settings, setSettings] = useState<{
        key: string;
        revision: string;
        methods: Array<{
            methodKey: string;
            name: string;
            i18n?: ProviderUiTranslations;
            fields: ProviderField[];
            enabled: boolean;
            ready: boolean;
            [key: string]: unknown;
        }>;
        method: string;
        values: Record<string, unknown>;
    } | null>(null);
    const endpoint = (path: string) => "/api/auth/" + path;
    async function request<T = unknown>(
        path: string,
        method = "GET",
        body?: unknown,
    ): Promise<T> {
        let r: Response;
        try {
            r = await fetch(endpoint(path), {
                method,
                signal: AbortSignal.timeout(15000),
                ...(method === "POST"
                    ? {
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify(body ?? {}),
                      }
                    : {}),
            });
        } catch {
            throw new Error(t.actionFailed);
        }
        let parsed = true;
        const result = await r.json().catch(() => {
            parsed = false;
            return null;
        });
        if (!r.ok || !parsed)
            throw new Error(
                r.status === 409 && path.endsWith("/settings")
                    ? t.settingsConflict
                    : result?.message || t.actionFailed,
            );
        return result;
    }
    async function refresh() {
        const [
            summary,
            catalog,
            integrations,
            archived,
            tests,
            readiness,
            disputes,
        ] = await Promise.all([
            request<AuthWorkspace["summary"]>("control/summary"),
            request<ProviderManifest[]>("onboarding/catalog"),
            request<AuthIntegration[]>("onboarding/integrations"),
            request<AuthConnection[]>("control/connections/archived"),
            request<AuthConnection[]>("control/connections/test"),
            request<AuthWorkspace["readiness"]>("control/readiness"),
            request<AuthDispute[]>("control/identifier-disputes"),
        ]);
        setData({
            summary,
            catalog,
            integrations,
            archived,
            tests,
            readiness,
            disputes,
        });
    }
    async function run(action: () => Promise<void>) {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setError("");
        setNotice(false);
        try {
            await action();
            setNotice(true);
        } catch (e) {
            setError(e instanceof Error ? e.message : t.actionFailedLabel);
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    }
    const sources: Source[] = [
        ...data.integrations.map((s) => ({
            type: "integration" as const,
            key: s.integrationKey,
            name: s.displayName || s.integrationKey,
            providerKind: s.providerKind,
            enabled: s.enabled,
            config: s.publicConfig,
            credentialRef: s.credentialRef,
        })),
        ...data.summary.connections
            .filter((c) => !c.integrationId)
            .map((c) => ({
                type: "connection" as const,
                key: c.connectionKey,
                name: c.displayName || c.connectionKey,
                providerKind:
                    catalog.find(
                        (m) =>
                            m.sourceKind !== "integration" &&
                            m.driverKey === c.driverKey,
                    )?.providerKind || "",
                enabled: c.enabled,
                config: c.publicConfig,
                credentialRef: c.credentialRef,
            })),
    ];
    const source = sources.find((s) => `${s.type}:${s.key}` === selected);
    const manifest = catalog.find((m) => m.providerKind === sourceForm?.kind);
    const realm = data.summary.realms.find((r) => r.realmKey === realmKey);
    const settingsMethod = settings?.methods.find(
        (method) => method.methodKey === settings.method,
    );
    const providerCallback = safeUrl(settingsMethod?.callbackUrl);
    const providerHelp = safeUrl(settingsMethod?.helpUrl);
    const [publicMethods, setPublicMethods] = useState<
            Array<{ connectionKey: string; name: string }>
        >([]),
        [publicError, setPublicError] = useState("");
    useEffect(() => {
        let alive = true;
        setPublicError("");
        setPublicMethods([]);
        if (realmKey)
            request<{ methods: typeof publicMethods }>(
                `realms/${encodeURIComponent(realmKey)}/public-config`,
            )
                .then((v) => {
                    if (alive) setPublicMethods(v.methods);
                })
                .catch((e) => {
                    if (alive) setPublicError(e.message);
                });
        return () => {
            alive = false;
        };
    }, [realmKey, data]);
    function openSource(source?: Source) {
        setError("");
        setDetails(null);
        const kind = source?.providerKind || catalog[0]?.providerKind || "";
        const m = catalog.find((m) => m.providerKind === kind);
        setSourceForm({
            kind,
            displayName: source?.name || "",
            values: m ? initialValues(m, source) : {},
            source,
        });
    }
    function manage(
        title: string,
        action: (mode: "pause" | "revoke") => Promise<unknown>,
        sessionChoice = true,
    ) {
        setError("");
        setSessionAction("pause");
        setConfirm({ title, action, sessionChoice });
    }
    async function inspect(s: Source) {
        await run(async () => {
            setSelected(`${s.type}:${s.key}`);
            setDetails(null);
            const path =
                s.type === "integration"
                    ? `onboarding/integrations/${s.key}/inspect`
                    : `onboarding/connections/${s.key}/check`;
            setDetails(await request<Record<string, unknown>>(path, "POST"));
            await refresh();
        });
    }
    async function methods(s: Source) {
        await run(async () => {
            setSelected(`${s.type}:${s.key}`);
            setDetails(null);
            setDetails(
                await request<Record<string, unknown>>(
                    `onboarding/integrations/${s.key}/methods`,
                ),
            );
        });
    }
    async function openSettings(s: Source) {
        setDetails(null);
        await run(async () => {
            const result = await request<{
                revision: string;
                values: {
                    methods: NonNullable<typeof settings>["methods"];
                    delivery?: NonNullable<typeof settings>["methods"];
                };
            }>(`onboarding/integrations/${s.key}/settings`);
            const entries = [
                ...result.values.methods,
                ...(result.values.delivery || []),
            ];
            const first = entries[0];
            setSettings({
                key: s.key,
                revision: result.revision,
                methods: entries,
                method: first?.methodKey || "",
                values: {
                    enabled: first?.enabled ?? false,
                    ...Object.fromEntries(
                        (first?.fields || [])
                            .filter((f) => f.type !== "secret")
                            .map((f) => [
                                f.key,
                                first?.[f.key] ?? f.defaultValue ?? "",
                            ]),
                    ),
                },
            });
        });
    }
    const actionButtons = (c: AuthConnection) => (
        <div className="flex flex-wrap gap-2">
            <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                    manage(
                        c.enabled ? t.pauseLoginMethod : t.enableLoginMethod,
                        (mode) =>
                            request(
                                `control/connections/${c.connectionKey}/status`,
                                "POST",
                                { enabled: !c.enabled, sessionAction: mode },
                            ),
                    )
                }
            >
                {c.enabled ? t.pause : t.enable}
            </Button>
            <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() =>
                    manage(
                        t.archiveLoginMethod,
                        () =>
                            request(
                                `control/connections/${c.connectionKey}/archive`,
                                "POST",
                            ),
                        false,
                    )
                }
            >
                {t.archive}
            </Button>
        </div>
    );
    return (
        <div className="space-y-6">
            <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                    {t.authentication}
                </h1>
                <p className="mt-2 text-sm text-muted-foreground">
                    {t.description}
                </p>
            </div>
            {error &&
                !sourceForm &&
                !project &&
                !publishing &&
                !domain &&
                !confirm &&
                !settings &&
                !reviewing && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
            {notice && (
                <p role="status" className="text-sm">
                    {t.done}
                </p>
            )}
            <Tabs defaultValue="sources">
                <TabsList className="max-w-full">
                    <TabsTrigger value="sources">{t.sources}</TabsTrigger>
                    <TabsTrigger value="projects">{t.projectLogin}</TabsTrigger>
                    <TabsTrigger value="advanced">{t.advanced}</TabsTrigger>
                </TabsList>
                <TabsContent value="sources" className="space-y-4">
                    <div className="flex justify-end">
                        <Button disabled={busy} onClick={() => openSource()}>
                            {t.connectSource}
                        </Button>
                    </div>
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.connectedSources}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="overflow-x-auto rounded-md border">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{t.source}</TableHead>
                                            <TableHead>{t.provider}</TableHead>
                                            <TableHead>{t.status}</TableHead>
                                            <TableHead>
                                                {t.credential}
                                            </TableHead>
                                            <TableHead>{t.actions}</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {sources.map((s) => (
                                            <TableRow
                                                key={`${s.type}:${s.key}`}
                                                data-testid={`auth-source-${s.key}`}
                                            >
                                                <TableCell>
                                                    <span className="block font-medium">
                                                        {s.name}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {s.key}
                                                    </span>
                                                </TableCell>
                                                <TableCell>
                                                    {catalog.find(
                                                        (m) =>
                                                            m.providerKind ===
                                                            s.providerKind,
                                                    )?.displayName ||
                                                        s.providerKind}
                                                </TableCell>
                                                <TableCell>
                                                    <Badge
                                                        variant={
                                                            s.enabled
                                                                ? "default"
                                                                : "secondary"
                                                        }
                                                    >
                                                        {s.enabled
                                                            ? t.enabled
                                                            : t.paused}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell>
                                                    {s.credentialRef
                                                        ? t.configured
                                                        : t.notRequiredOrUnset}
                                                </TableCell>
                                                <TableCell>
                                                    <div className="flex flex-wrap gap-2">
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            disabled={
                                                                busy ||
                                                                !s.providerKind
                                                            }
                                                            onClick={() =>
                                                                openSource(s)
                                                            }
                                                        >
                                                            {t.configure}
                                                        </Button>
                                                        <Button
                                                            variant="outline"
                                                            size="sm"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                inspect(s)
                                                            }
                                                        >
                                                            {t.check}
                                                        </Button>
                                                        {s.type ===
                                                        "integration" ? (
                                                            <>
                                                                <Button
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={
                                                                        busy
                                                                    }
                                                                    onClick={() =>
                                                                        methods(
                                                                            s,
                                                                        )
                                                                    }
                                                                >
                                                                    {t.methods}
                                                                </Button>
                                                                {catalog.find(
                                                                    (m) =>
                                                                        m.providerKind ===
                                                                        s.providerKind,
                                                                )?.admin
                                                                    ?.panelKey ===
                                                                    "better-auth-connect" && (
                                                                    <Button
                                                                        variant="outline"
                                                                        size="sm"
                                                                        disabled={
                                                                            busy
                                                                        }
                                                                        onClick={() =>
                                                                            openSettings(
                                                                                s,
                                                                            )
                                                                        }
                                                                    >
                                                                        {
                                                                            t.providerSettings
                                                                        }
                                                                    </Button>
                                                                )}
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    disabled={
                                                                        busy
                                                                    }
                                                                    onClick={() =>
                                                                        manage(
                                                                            t.changeSourceStatus,
                                                                            (
                                                                                mode,
                                                                            ) =>
                                                                                request(
                                                                                    `onboarding/integrations/${s.key}/status`,
                                                                                    "POST",
                                                                                    {
                                                                                        enabled:
                                                                                            !s.enabled,
                                                                                        sessionAction:
                                                                                            mode,
                                                                                    },
                                                                                ),
                                                                        )
                                                                    }
                                                                >
                                                                    {s.enabled
                                                                        ? t.pause
                                                                        : t.enable}
                                                                </Button>
                                                                <Button
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    disabled={
                                                                        busy
                                                                    }
                                                                    onClick={() =>
                                                                        manage(
                                                                            t.deleteSourceWithoutLinkedUsers,
                                                                            () =>
                                                                                request(
                                                                                    `onboarding/integrations/${s.key}`,
                                                                                    "DELETE",
                                                                                ),
                                                                            false,
                                                                        )
                                                                    }
                                                                >
                                                                    {t.delete}
                                                                </Button>
                                                            </>
                                                        ) : (
                                                            actionButtons(
                                                                data.summary.connections.find(
                                                                    (c) =>
                                                                        c.connectionKey ===
                                                                        s.key,
                                                                )!,
                                                            )
                                                        )}
                                                    </div>
                                                </TableCell>
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                            {!sources.length && (
                                <p className="py-6 text-sm text-muted-foreground">
                                    {t.noSourcesConnected}
                                </p>
                            )}
                        </CardContent>
                    </Card>
                    {source && details && (
                        <Card>
                            <CardHeader>
                                <CardTitle>{source.name}</CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-4">
                                {Array.isArray(details.methods) &&
                                    (
                                        details.methods as Array<
                                            Record<string, unknown>
                                        >
                                    ).map((method) => (
                                        <div
                                            key={String(method.methodKey)}
                                            className="flex flex-wrap justify-between gap-2 rounded-md border p-3"
                                        >
                                            <div>
                                                <p className="font-medium">
                                                    {String(
                                                        method.name ||
                                                            method.methodKey,
                                                    )}
                                                </p>
                                                <p className="text-sm text-muted-foreground">
                                                    {String(
                                                        method.reasonCode ||
                                                            method.upstreamState ||
                                                            "",
                                                    )}
                                                </p>
                                            </div>
                                            <Button
                                                size="sm"
                                                disabled={
                                                    busy ||
                                                    method.supported ===
                                                        false ||
                                                    method.listed === false
                                                }
                                                onClick={() =>
                                                    run(async () => {
                                                        await request(
                                                            `onboarding/integrations/${
                                                                source.key
                                                            }/methods/${String(
                                                                method.methodKey,
                                                            )}/import`,
                                                            "POST",
                                                        );
                                                        await refresh();
                                                        setDetails(
                                                            await request<
                                                                Record<
                                                                    string,
                                                                    unknown
                                                                >
                                                            >(
                                                                `onboarding/integrations/${source.key}/methods`,
                                                            ),
                                                        );
                                                    })
                                                }
                                            >
                                                {t.importMethod}
                                            </Button>
                                        </div>
                                    ))}
                                {Array.isArray(details.actions) &&
                                    (
                                        details.actions as Array<
                                            Record<string, unknown>
                                        >
                                    ).map(
                                        (a) =>
                                            safeUrl(a.url) && (
                                                <a
                                                    key={String(a.key)}
                                                    className="block text-sm underline"
                                                    href={safeUrl(a.url)!}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                >
                                                    {String(a.label || a.key)}
                                                </a>
                                            ),
                                    )}
                                <details>
                                    <summary className="text-sm text-muted-foreground">
                                        {t.checkDetails}
                                    </summary>
                                    <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">
                                        {JSON.stringify(details, null, 2)}
                                    </pre>
                                </details>
                            </CardContent>
                        </Card>
                    )}
                </TabsContent>
                <TabsContent value="projects" className="space-y-4">
                    <div className="flex flex-wrap gap-2">
                        <Select
                            value={realmKey || undefined}
                            onValueChange={setRealmKey}
                        >
                            <SelectTrigger
                                className="w-full sm:w-64"
                                aria-label={t.currentProject}
                            >
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {data.summary.realms.map((r) => (
                                    <SelectItem
                                        key={r.realmKey}
                                        value={r.realmKey}
                                    >
                                        {r.name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Button
                            variant="outline"
                            onClick={() =>
                                setProject({
                                    name: "",
                                    domain:
                                        data.summary.identityDomains[0]
                                            ?.identityDomainId || "",
                                    redirect: "",
                                })
                            }
                        >
                            {t.newProject}
                        </Button>
                        {realm && (
                            <Button
                                variant="outline"
                                onClick={() =>
                                    setProject({
                                        realmKey: realm.realmKey,
                                        name: realm.name,
                                        domain: realm.identityDomainId,
                                        redirect: String(
                                            realm.publicConfig
                                                ?.completionRedirectUri || "",
                                        ),
                                    })
                                }
                            >
                                {t.setReturnURL}
                            </Button>
                        )}
                    </div>
                    {realm && (
                        <p className="text-sm text-muted-foreground">
                            SDK realmKey: <code>{realm.realmKey}</code>
                        </p>
                    )}
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.projectLoginMethods}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="overflow-x-auto rounded-md border">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{t.method}</TableHead>
                                            <TableHead>
                                                {t.configuration}
                                            </TableHead>
                                            <TableHead>
                                                {t.publication}
                                            </TableHead>
                                            <TableHead>{t.actions}</TableHead>
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {data.summary.connections.map((c) => {
                                            const binding =
                                                data.summary.bindings.find(
                                                    (b) =>
                                                        b.realmId ===
                                                            realm?.realmId &&
                                                        b.connectionId ===
                                                            c.connectionId,
                                                );
                                            return (
                                                <TableRow key={c.connectionKey}>
                                                    <TableCell>
                                                        {c.displayName ||
                                                            c.connectionKey}
                                                    </TableCell>
                                                    <TableCell>
                                                        {c.check
                                                            ?.configuration ||
                                                            "—"}
                                                    </TableCell>
                                                    <TableCell>
                                                        {binding?.enabled
                                                            ? `${
                                                                  binding
                                                                      .bindingConfig
                                                                      ?.displayName ||
                                                                  c.displayName ||
                                                                  c.connectionKey
                                                              } · ${
                                                                  binding.displayOrder
                                                              }`
                                                            : t.unpublished}
                                                    </TableCell>
                                                    <TableCell>
                                                        <div className="flex flex-wrap gap-2">
                                                            <Button
                                                                size="sm"
                                                                variant="outline"
                                                                disabled={
                                                                    !realm ||
                                                                    busy ||
                                                                    !c.enabled ||
                                                                    c.check
                                                                        ?.configuration !==
                                                                        "passed"
                                                                }
                                                                onClick={() =>
                                                                    setPublishing(
                                                                        {
                                                                            connection:
                                                                                c,
                                                                            name:
                                                                                binding
                                                                                    ?.bindingConfig
                                                                                    ?.displayName ||
                                                                                c.displayName ||
                                                                                c.connectionKey,
                                                                            order:
                                                                                binding?.displayOrder ||
                                                                                0,
                                                                            isDefault:
                                                                                binding?.isDefault ||
                                                                                false,
                                                                        },
                                                                    )
                                                                }
                                                            >
                                                                {
                                                                    t.publishSettings
                                                                }
                                                            </Button>
                                                            {binding?.enabled && (
                                                                <Button
                                                                    size="sm"
                                                                    variant="ghost"
                                                                    disabled={
                                                                        busy
                                                                    }
                                                                    onClick={() =>
                                                                        manage(
                                                                            t.unpublishFromProject,
                                                                            (
                                                                                mode,
                                                                            ) =>
                                                                                request(
                                                                                    `control/realms/${
                                                                                        realm!
                                                                                            .realmKey
                                                                                    }/connections/${
                                                                                        c.connectionKey
                                                                                    }`,
                                                                                    "POST",
                                                                                    {
                                                                                        enabled:
                                                                                            false,
                                                                                        sessionAction:
                                                                                            mode,
                                                                                    },
                                                                                ),
                                                                        )
                                                                    }
                                                                >
                                                                    {
                                                                        t.unpublish
                                                                    }
                                                                </Button>
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })}
                                    </TableBody>
                                </Table>
                            </div>
                        </CardContent>
                    </Card>
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.publicMethodsPreview}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            {publicError ? (
                                <p role="alert">{publicError}</p>
                            ) : publicMethods.length ? (
                                publicMethods.map((m) => (
                                    <Badge
                                        key={m.connectionKey}
                                        variant="outline"
                                        className="mr-2"
                                    >
                                        {m.name || m.connectionKey}
                                    </Badge>
                                ))
                            ) : (
                                <p className="text-sm text-muted-foreground">
                                    {t.noAvailableLoginMethods}
                                </p>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>
                <TabsContent value="advanced" className="space-y-4">
                    <Card>
                        <CardHeader>
                            <CardTitle>
                                {t.identityDirectoriesAndLinkPolicies}
                            </CardTitle>
                            <CardAction>
                                <Button
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() =>
                                        setDomain({ name: "", policy: "" })
                                    }
                                >
                                    {t.newDirectory}
                                </Button>
                            </CardAction>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {data.summary.identityDomains.map((d) => (
                                <div
                                    key={d.domainKey}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                                >
                                    <div>
                                        <p className="font-medium">{d.name}</p>
                                        <p className="text-xs text-muted-foreground">
                                            {d.domainKey}
                                        </p>
                                    </div>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                            setDomain({
                                                key: d.domainKey,
                                                name: d.name,
                                                policy: JSON.stringify(
                                                    d.linkPolicy,
                                                    null,
                                                    2,
                                                ),
                                            })
                                        }
                                    >
                                        {t.linkPolicy}
                                    </Button>
                                </div>
                            ))}
                        </CardContent>
                    </Card>
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.archivedAndTestMethods}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {[...data.archived, ...data.tests].map((c) => (
                                <div
                                    key={c.connectionKey}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
                                >
                                    <span>
                                        {c.displayName || c.connectionKey}
                                    </span>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() =>
                                            manage(
                                                c.archivedAt
                                                    ? t.restorePaused
                                                    : t.archive,
                                                () =>
                                                    request(
                                                        `control/connections/${
                                                            c.connectionKey
                                                        }/${
                                                            c.archivedAt
                                                                ? "restore"
                                                                : "archive"
                                                        }`,
                                                        "POST",
                                                    ),
                                                false,
                                            )
                                        }
                                    >
                                        {c.archivedAt
                                            ? t.restorePaused
                                            : t.archive}
                                    </Button>
                                </div>
                            ))}
                            {!data.archived.length && !data.tests.length && (
                                <p className="text-sm text-muted-foreground">
                                    {t.noResources}
                                </p>
                            )}
                        </CardContent>
                    </Card>
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.identifierDisputes}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {data.disputes.map((d) => (
                                <div
                                    key={d.id}
                                    data-testid={`auth-dispute-${d.id}`}
                                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                                >
                                    <div className="min-w-0 space-y-1 text-sm">
                                        <p>
                                            {d.kind === "email"
                                                ? t.emailIdentifier
                                                : t.phoneIdentifier}{" "}
                                            ·{" "}
                                            {d.status === "open"
                                                ? t.disputeOpen
                                                : t.disputeReviewed}
                                        </p>
                                        <p className="break-all text-xs text-muted-foreground">
                                            {t.identityDirectory}:{" "}
                                            {data.summary.identityDomains.find(
                                                (domain) =>
                                                    domain.identityDomainId ===
                                                    d.identityDomainId,
                                            )?.name || d.identityDomainId}
                                        </p>
                                        <p className="break-all text-xs text-muted-foreground">
                                            {t.requestingAccount}:{" "}
                                            {d.actorUserId} · {t.currentOwner}:{" "}
                                            {d.ownerUserId || "—"}
                                        </p>
                                        {d.decision && (
                                            <p className="text-xs">
                                                {d.decision === "no-transfer"
                                                    ? t.noOwnershipTransfer
                                                    : t.manualRecoveryRequired}
                                            </p>
                                        )}
                                    </div>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={d.status !== "open" || busy}
                                        onClick={() => {
                                            setError("");
                                            setReviewDecision("no-transfer");
                                            setReviewing(d);
                                        }}
                                    >
                                        {t.recordReview}
                                    </Button>
                                </div>
                            ))}
                            {!data.disputes.length && (
                                <p className="text-sm text-muted-foreground">
                                    {t.noDisputes}
                                </p>
                            )}
                        </CardContent>
                    </Card>
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.runtimeReadiness}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-4">
                            <dl className="grid gap-2 text-sm sm:grid-cols-[14rem_1fr]">
                                <dt className="text-muted-foreground">
                                    {t.databaseStorage}
                                </dt>
                                <dd>
                                    {data.readiness.databaseProvider} ·{" "}
                                    {data.readiness.persistentDatabase
                                        ? t.persistentStorage
                                        : t.ephemeralStorage}
                                </dd>
                                <dt className="text-muted-foreground">
                                    {t.authenticationState}
                                </dt>
                                <dd>
                                    {data.readiness.authStateProvider} ·{" "}
                                    {data.readiness.atomicState
                                        ? t.atomicCache
                                        : t.developmentCache}
                                </dd>
                                <dt className="text-muted-foreground">
                                    {t.deploymentShape}
                                </dt>
                                <dd>
                                    {data.readiness.requiresSingleInstance
                                        ? t.singleInstance
                                        : t.sharedInfrastructure}
                                </dd>
                                <dt className="text-muted-foreground">
                                    {t.productionPrerequisites}
                                </dt>
                                <dd>
                                    <Badge
                                        variant={
                                            data.readiness.productionReady
                                                ? "default"
                                                : "secondary"
                                        }
                                    >
                                        {data.readiness.productionReady
                                            ? t.prerequisitesMet
                                            : t.prerequisitesMissing}
                                    </Badge>
                                </dd>
                            </dl>
                            <p className="text-xs text-muted-foreground">
                                {t.readinessScope}
                            </p>
                        </CardContent>
                    </Card>
                </TabsContent>
            </Tabs>
            <Dialog
                open={!!reviewing}
                onOpenChange={(open) => {
                    if (!open && !busy) setReviewing(null);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t.recordReview}</DialogTitle>
                        <DialogDescription>
                            {t.reviewDoesNotTransfer}
                        </DialogDescription>
                    </DialogHeader>
                    <Label htmlFor="dispute-decision">{t.reviewDecision}</Label>
                    <Select
                        value={reviewDecision}
                        disabled={busy}
                        onValueChange={(value) =>
                            setReviewDecision(value as typeof reviewDecision)
                        }
                    >
                        <SelectTrigger id="dispute-decision">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="no-transfer">
                                {t.noOwnershipTransfer}
                            </SelectItem>
                            <SelectItem value="manual-recovery-required">
                                {t.manualRecoveryRequired}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                    {error && (
                        <p role="alert" className="text-sm text-destructive">
                            {error}
                        </p>
                    )}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => setReviewing(null)}
                        >
                            {t.cancel}
                        </Button>
                        <Button
                            disabled={busy}
                            onClick={() =>
                                run(async () => {
                                    if (!reviewing) return;
                                    await request(
                                        `control/identifier-disputes/${reviewing.id}/review`,
                                        "POST",
                                        { decision: reviewDecision },
                                    );
                                    setReviewing(null);
                                    await refresh();
                                })
                            }
                        >
                            {t.confirm}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!sourceForm}
                onOpenChange={(open) => {
                    if (!open && !busy) setSourceForm(null);
                }}
            >
                <DialogContent className="max-h-[85vh] overflow-y-auto w-[min(92vw,42rem)]">
                    <DialogHeader>
                        <DialogTitle>{t.connectAndConfigureSource}</DialogTitle>
                        <DialogDescription>
                            {t.credentialsDescription}
                        </DialogDescription>
                    </DialogHeader>
                    {sourceForm && (
                        <form
                            className="space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                void run(async () => {
                                    const values = Object.fromEntries(
                                        Object.entries(
                                            sourceForm.values,
                                        ).filter(
                                            ([, v]) =>
                                                v !== "" && v !== undefined,
                                        ),
                                    );
                                    if (sourceForm.source)
                                        await request(
                                            `onboarding/sources/${sourceForm.source.type}/${sourceForm.source.key}/configuration`,
                                            "POST",
                                            {
                                                displayName:
                                                    sourceForm.displayName,
                                                values,
                                            },
                                        );
                                    else
                                        await request(
                                            "onboarding/sources",
                                            "POST",
                                            {
                                                providerKind: sourceForm.kind,
                                                displayName:
                                                    sourceForm.displayName,
                                                values,
                                            },
                                        );
                                    setSourceForm(null);
                                    await refresh();
                                });
                            }}
                        >
                            {!sourceForm.source && (
                                <>
                                    <Label>{t.provider}</Label>
                                    <Select
                                        disabled={busy}
                                        value={sourceForm.kind}
                                        onValueChange={(kind) => {
                                            const m = catalog.find(
                                                (m) => m.providerKind === kind,
                                            )!;
                                            setSourceForm({
                                                ...sourceForm,
                                                kind,
                                                values: initialValues(m),
                                            });
                                        }}
                                    >
                                        <SelectTrigger aria-label={t.provider}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {catalog.map((m) => (
                                                <SelectItem
                                                    key={m.providerKind}
                                                    value={m.providerKind}
                                                >
                                                    {m.displayName ||
                                                        m.providerKind}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </>
                            )}
                            <div className="space-y-2">
                                <Label htmlFor="source-name">
                                    {t.sourceName}
                                </Label>
                                <Input
                                    id="source-name"
                                    disabled={busy}
                                    required
                                    maxLength={100}
                                    value={sourceForm.displayName}
                                    onChange={(e) =>
                                        setSourceForm({
                                            ...sourceForm,
                                            displayName: e.target.value,
                                        })
                                    }
                                />
                            </div>
                            {manifest && (
                                <ProviderFields
                                    disabled={busy}
                                    fields={[
                                        ...(manifest.sourcePublicFields || []),
                                        ...(manifest.runtimeSecretFields || []),
                                    ]}
                                    values={sourceForm.values}
                                    configured={Object.fromEntries(
                                        (
                                            manifest.runtimeSecretFields || []
                                        ).map((field) => [
                                            field.key,
                                            !!sourceForm.source?.credentialRef,
                                        ]),
                                    )}
                                    change={(key, value) =>
                                        setSourceForm({
                                            ...sourceForm,
                                            values: {
                                                ...sourceForm.values,
                                                [key]: value,
                                            },
                                        })
                                    }
                                />
                            )}
                            {error && (
                                <p
                                    role="alert"
                                    className="text-sm text-destructive"
                                >
                                    {error}
                                </p>
                            )}
                            <DialogFooter>
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => setSourceForm(null)}
                                >
                                    {t.cancel}
                                </Button>
                                <Button disabled={busy}>{t.saveSource}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!project}
                onOpenChange={(open) => !open && !busy && setProject(null)}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t.projectLoginConfiguration}</DialogTitle>
                        <DialogDescription>
                            {t.returnUrlDescription}
                        </DialogDescription>
                    </DialogHeader>
                    {project && (
                        <form
                            className="space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                void run(async () => {
                                    if (project.realmKey)
                                        await request(
                                            `control/realms/${project.realmKey}`,
                                            "POST",
                                            {
                                                publicConfig: {
                                                    ...realm?.publicConfig,
                                                    completionRedirectUri:
                                                        project.redirect,
                                                },
                                            },
                                        );
                                    else {
                                        const result = await request<{
                                            realmKey: string;
                                        }>("control/realms", "POST", {
                                            realmKey:
                                                "project-" +
                                                crypto.randomUUID().slice(0, 8),
                                            name: project.name,
                                            identityDomainId: project.domain,
                                            publicConfig: project.redirect
                                                ? {
                                                      completionRedirectUri:
                                                          project.redirect,
                                                  }
                                                : {},
                                        });
                                        setRealmKey(result.realmKey);
                                    }
                                    setProject(null);
                                    await refresh();
                                });
                            }}
                        >
                            {!project.realmKey && (
                                <>
                                    <Label htmlFor="project-name">
                                        {t.projectName}
                                    </Label>
                                    <Input
                                        id="project-name"
                                        disabled={busy}
                                        required
                                        value={project.name}
                                        onChange={(e) =>
                                            setProject({
                                                ...project,
                                                name: e.target.value,
                                            })
                                        }
                                    />
                                    <Label>{t.identityDirectory}</Label>
                                    <Select
                                        disabled={busy}
                                        value={project.domain}
                                        onValueChange={(domain) =>
                                            setProject({ ...project, domain })
                                        }
                                    >
                                        <SelectTrigger
                                            aria-label={t.identityDirectory}
                                        >
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {data.summary.identityDomains.map(
                                                (d) => (
                                                    <SelectItem
                                                        key={d.identityDomainId}
                                                        value={
                                                            d.identityDomainId
                                                        }
                                                    >
                                                        {d.name}
                                                    </SelectItem>
                                                ),
                                            )}
                                        </SelectContent>
                                    </Select>
                                </>
                            )}
                            <Label htmlFor="project-redirect">
                                {t.loginReturnURL}
                            </Label>
                            <Input
                                disabled={busy}
                                id="project-redirect"
                                type="url"
                                value={project.redirect}
                                onChange={(e) =>
                                    setProject({
                                        ...project,
                                        redirect: e.target.value,
                                    })
                                }
                            />
                            {error && <p role="alert">{error}</p>}
                            <DialogFooter>
                                <Button disabled={busy}>{t.saveProject}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!publishing}
                onOpenChange={(open) => !open && !busy && setPublishing(null)}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t.publishToProject}</DialogTitle>
                        <DialogDescription>{realm?.name}</DialogDescription>
                    </DialogHeader>
                    {publishing && (
                        <form
                            className="space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                void run(async () => {
                                    const existing = data.summary.bindings.find(
                                        (b) =>
                                            b.realmId === realm?.realmId &&
                                            b.connectionId ===
                                                publishing.connection
                                                    .connectionId,
                                    );
                                    await request(
                                        `control/realms/${realmKey}/connections${
                                            existing
                                                ? "/" +
                                                  publishing.connection
                                                      .connectionKey
                                                : ""
                                        }`,
                                        "POST",
                                        {
                                            ...(existing
                                                ? {}
                                                : {
                                                      connectionId:
                                                          publishing.connection
                                                              .connectionId,
                                                  }),
                                            enabled: true,
                                            isDefault: publishing.isDefault,
                                            displayOrder: publishing.order,
                                            bindingConfig: {
                                                displayName: publishing.name,
                                            },
                                        },
                                    );
                                    setPublishing(null);
                                    await refresh();
                                });
                            }}
                        >
                            <Label htmlFor="publish-name">
                                {t.publicButtonLabel}
                            </Label>
                            <Input
                                disabled={busy}
                                id="publish-name"
                                required
                                value={publishing.name}
                                onChange={(e) =>
                                    setPublishing({
                                        ...publishing,
                                        name: e.target.value,
                                    })
                                }
                            />
                            <Label htmlFor="publish-order">
                                {t.displayOrder}
                            </Label>
                            <Input
                                disabled={busy}
                                id="publish-order"
                                type="number"
                                min={0}
                                max={1000}
                                value={publishing.order}
                                onChange={(e) =>
                                    setPublishing({
                                        ...publishing,
                                        order: Number(e.target.value),
                                    })
                                }
                            />
                            <label className="flex gap-2 text-sm">
                                <Checkbox
                                    disabled={busy}
                                    checked={publishing.isDefault}
                                    onCheckedChange={(checked) =>
                                        setPublishing({
                                            ...publishing,
                                            isDefault: checked === true,
                                        })
                                    }
                                />
                                {t.defaultLoginMethod}
                            </label>
                            {error && <p role="alert">{error}</p>}
                            <DialogFooter>
                                <Button disabled={busy}>{t.publish}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!domain}
                onOpenChange={(open) => !open && !busy && setDomain(null)}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {domain?.key
                                ? t.identityDirectoryLinkPolicy
                                : t.newIdentityDirectory}
                        </DialogTitle>
                        <DialogDescription>
                            {t.ownershipDescription}
                        </DialogDescription>
                    </DialogHeader>
                    {domain && (
                        <form
                            className="space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                void run(async () => {
                                    if (domain.key) {
                                        let policy;
                                        try {
                                            policy = JSON.parse(domain.policy);
                                        } catch {
                                            throw new Error(
                                                t.invalidPolicyJSON,
                                            );
                                        }
                                        await request(
                                            `control/identity-domains/${domain.key}/link-policy`,
                                            "POST",
                                            { policy },
                                        );
                                    } else
                                        await request(
                                            "control/identity-domains",
                                            "POST",
                                            {
                                                domainKey:
                                                    "domain-" +
                                                    crypto
                                                        .randomUUID()
                                                        .slice(0, 8),
                                                name: domain.name,
                                            },
                                        );
                                    setDomain(null);
                                    await refresh();
                                });
                            }}
                        >
                            {domain.key ? (
                                <>
                                    <Label htmlFor="domain-policy">
                                        {t.linkRulesJSON}
                                    </Label>
                                    <Textarea
                                        disabled={busy}
                                        id="domain-policy"
                                        rows={10}
                                        value={domain.policy}
                                        onChange={(e) =>
                                            setDomain({
                                                ...domain,
                                                policy: e.target.value,
                                            })
                                        }
                                    />
                                </>
                            ) : (
                                <>
                                    <Label htmlFor="domain-name">
                                        {t.directoryName}
                                    </Label>
                                    <Input
                                        disabled={busy}
                                        id="domain-name"
                                        required
                                        value={domain.name}
                                        onChange={(e) =>
                                            setDomain({
                                                ...domain,
                                                name: e.target.value,
                                            })
                                        }
                                    />
                                </>
                            )}
                            {error && <p role="alert">{error}</p>}
                            <DialogFooter>
                                <Button disabled={busy}>{t.save}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!confirm}
                onOpenChange={(open) => !open && !busy && setConfirm(null)}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{confirm?.title}</DialogTitle>
                        <DialogDescription>
                            {confirm?.sessionChoice
                                ? t.sessionDescription
                                : t.localResourceDescription}
                        </DialogDescription>
                    </DialogHeader>
                    {confirm?.sessionChoice && (
                        <Select
                            disabled={busy}
                            value={sessionAction}
                            onValueChange={(v) =>
                                setSessionAction(v as "pause" | "revoke")
                            }
                        >
                            <SelectTrigger aria-label={t.sessionAction}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="pause">
                                    {t.pauseNewLoginRetainSessions}
                                </SelectItem>
                                <SelectItem value="revoke">
                                    {t.revokeExistingSessions}
                                </SelectItem>
                            </SelectContent>
                        </Select>
                    )}
                    {error && <p role="alert">{error}</p>}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => setConfirm(null)}
                        >
                            {t.cancel}
                        </Button>
                        <Button
                            disabled={busy}
                            onClick={() =>
                                run(async () => {
                                    await confirm?.action(sessionAction);
                                    setConfirm(null);
                                    await refresh();
                                })
                            }
                        >
                            {t.confirm}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!settings}
                onOpenChange={(open) => !open && !busy && setSettings(null)}
            >
                <DialogContent className="max-h-[85vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>
                            {t.providerLoginAndDeliverySettings}
                        </DialogTitle>
                        <DialogDescription>
                            {t.providerSettingsDescription}
                        </DialogDescription>
                    </DialogHeader>
                    {settings && (
                        <>
                            <Label htmlFor="auth-settings-method">
                                {t.settingsMethod}
                            </Label>
                            <Select
                                disabled={busy}
                                value={settings.method}
                                onValueChange={(method) => {
                                    const m = settings.methods.find(
                                        (m) => m.methodKey === method,
                                    );
                                    setSettings({
                                        ...settings,
                                        method,
                                        values: {
                                            enabled: m?.enabled ?? false,
                                            ...Object.fromEntries(
                                                (m?.fields || [])
                                                    .filter(
                                                        (f) =>
                                                            f.type !== "secret",
                                                    )
                                                    .map((f) => [
                                                        f.key,
                                                        m?.[f.key] ??
                                                            f.defaultValue ??
                                                            "",
                                                    ]),
                                            ),
                                        },
                                    });
                                }}
                            >
                                <SelectTrigger id="auth-settings-method">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    {settings.methods.map((m) => (
                                        <SelectItem
                                            key={m.methodKey}
                                            value={m.methodKey}
                                        >
                                            {localizedUi(m, locale).name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {settingsMethod &&
                                typeof settingsMethod.help === "string" && (
                                    <p className="text-sm text-muted-foreground">
                                        {String(
                                            localizedUi(settingsMethod, locale)
                                                .help,
                                        )}
                                    </p>
                                )}
                            {providerCallback && (
                                <div className="space-y-2">
                                    <Label htmlFor="provider-oauth-callback">
                                        {t.providerCallback}
                                    </Label>
                                    <div className="flex items-center gap-2">
                                        <Input
                                            id="provider-oauth-callback"
                                            value={providerCallback}
                                            readOnly
                                        />
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            disabled={busy}
                                            onClick={async () =>
                                                setCallbackCopy({
                                                    url: providerCallback,
                                                    copied: await copyText(
                                                        providerCallback,
                                                    ),
                                                })
                                            }
                                        >
                                            {t.copyCallback}
                                        </Button>
                                    </div>
                                    <p className="text-xs text-muted-foreground">
                                        {t.providerCallbackHint}
                                    </p>
                                    {callbackCopy?.url === providerCallback && (
                                        <p role="status" className="text-xs">
                                            {callbackCopy.copied
                                                ? t.callbackCopied
                                                : t.callbackCopyFailed}
                                        </p>
                                    )}
                                </div>
                            )}
                            {providerHelp && (
                                <a
                                    href={providerHelp}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-sm underline"
                                >
                                    {t.providerDocumentation}
                                </a>
                            )}
                            <label className="flex gap-2 text-sm">
                                <Checkbox
                                    disabled={busy}
                                    checked={settings.values.enabled === true}
                                    onCheckedChange={(checked) =>
                                        setSettings({
                                            ...settings,
                                            values: {
                                                ...settings.values,
                                                enabled: checked === true,
                                            },
                                        })
                                    }
                                />
                                {t.enableMethodOrDeliveryChannel}
                            </label>
                            <ProviderFields
                                disabled={busy}
                                fields={
                                    settings.methods.find(
                                        (m) => m.methodKey === settings.method,
                                    )?.fields || []
                                }
                                values={settings.values}
                                configured={Object.fromEntries(
                                    (settingsMethod?.fields || [])
                                        .filter(
                                            (field) => field.type === "secret",
                                        )
                                        .map((field) => [
                                            field.key,
                                            settingsMethod?.[
                                                field.key + "Configured"
                                            ] === true,
                                        ]),
                                )}
                                change={(key, value) =>
                                    setSettings({
                                        ...settings,
                                        values: {
                                            ...settings.values,
                                            [key]: value,
                                        },
                                    })
                                }
                            />
                            {error && <p role="alert">{error}</p>}
                            <DialogFooter>
                                <Button
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => {
                                        const source = sources.find(
                                            (source) =>
                                                source.type === "integration" &&
                                                source.key === settings.key,
                                        );
                                        if (source) void openSettings(source);
                                    }}
                                >
                                    {t.reloadSettings}
                                </Button>
                                <Button
                                    disabled={busy || !settings.method}
                                    onClick={() =>
                                        run(async () => {
                                            await request(
                                                `onboarding/integrations/${settings.key}/settings`,
                                                "POST",
                                                {
                                                    operationKey: "configure",
                                                    expectedRevision:
                                                        settings.revision,
                                                    input: {
                                                        key: settings.method,
                                                        values: Object.fromEntries(
                                                            Object.entries(
                                                                settings.values,
                                                            ).filter(
                                                                ([, value]) =>
                                                                    value !==
                                                                    "",
                                                            ),
                                                        ),
                                                    },
                                                },
                                            );
                                            setSettings(null);
                                            await refresh();
                                        })
                                    }
                                >
                                    {t.saveSettings}
                                </Button>
                            </DialogFooter>
                        </>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}
