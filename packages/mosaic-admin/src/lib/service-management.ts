import type { ApplicationDeclaration, MfRegistry } from "./service-workspace-contract";
import { core, CoreError } from "./core";
import { matches } from "@mosaic-base/permission";
import type { MetadataReference, MetadataTextValue } from "@mosaic-base/site-contract";
export type ServiceEntry = {
    id?: number;
    configurationRevision?: number;
    commerceBindingStarted?: true;
    builtin?: boolean;
    declarationManaged?: boolean;
    declarationOwnerId?: number | null;
    pageTargetServiceKey?: string;
    gatewayRollbackAvailable?: boolean;
    key: string;
    name: string;
    baseUrl: string;
    scope?: string;
    enabled?: boolean;
    entryType?: "none" | "embed" | "zone";
    embedUrl?: string;
    pathPattern?: string;
    portalVisibility?: "primary" | "mapped-only";
    parentKey?: string;
    menuTitle?: string;
    menuTitleReference?: MetadataReference | MetadataTextValue | null;
    menuIcon?: string;
    permCode?: string | null;
    permCodes?: string[] | null;
    healthPath?: string;
    metricsPath?: string;
    toolsPath?: string;
    trustLevel?: string;
    grants?: string[];
    gatewayTargets?: Record<string, { serviceKey: string; basePath?: string }>;
    gatewayConfigVersion?: number;
    installStatus?: string;
    installError?: string;
};
export type ServiceStatus = {
    key: string;
    name: string;
    baseUrl: string;
    ok: boolean;
    latencyMs: number | null;
    error?: string;
    checkedAt: string;
    metrics?: Record<string, unknown>;
};
export type ServiceEvent = {
    id: number;
    type: string;
    source: string;
    by: string | null;
    payload: unknown;
    createdAt: string;
};
export type ServiceWorkspace = {
    entries: ServiceEntry[];
    statuses: ServiceStatus[];
    manifests: Array<Record<string, unknown>>;
    events: ServiceEvent[];
    declarations: ApplicationDeclaration[];
    mfRegistry: MfRegistry | null;
};
export async function serviceWorkspace(
    token: string,
    canReadMf: boolean,
): Promise<ServiceWorkspace> {
    const [entries, statuses, manifests, events, declarations, mfRegistry] = await Promise.all([
        core<ServiceEntry[]>("system/services", token),
        core<ServiceStatus[]>("system/services/status", token),
        core<Array<Record<string, unknown>>>(
            "system/services/manifests",
            token,
        ),
        core<ServiceEvent[]>("system/events?limit=30", token),
        core<ApplicationDeclaration[]>("system/application-declarations", token),
        canReadMf ? core<MfRegistry>("system/mf/registry", token).catch(() => null) : null,
    ]);
    return { entries, statuses, manifests, events, declarations, mfRegistry };
}
const key = "[a-z][a-z0-9-]{0,49}";
const routes: Array<[string, string, string]> = [
    ["GET", "mf/registry", "system/mf/registry"],
    ["POST", "mf/selection", "system/mf/selection"],
    ["POST", "mf/identities", "system/mf/identities"],
    ["POST", "mf/identities/revoke", "system/mf/identities/revoke"],
    ["GET", "application-declarations", "system/application-declarations"],
    ["GET", `application-declarations/${key}`, ""],
    ["DELETE", `application-declarations/${key}`, ""],
    ["POST", "application-declarations", "system/application-declarations"],
    ["POST", `application-declarations/${key}/(approve|commerce-impact|enabled|pages/enabled|publication|source|esmapp/revoke)`, ""],
    ["GET", "services", "system/services"],
    ["GET", "services/status", "system/services/status"],
    ["GET", "services/manifests", "system/services/manifests"],
    ["GET", "portal-domains(/history)?", ""],
    ["POST", "portal-domains/(preview|publish|disable|rollback|identity)", ""],
    ["POST", "portal-domains/requests/[a-f0-9-]{36}/approve", ""],
    ["GET", `service-applications/${key}/operations`, ""],
    ["POST", `service-applications/${key}/diagnose`, ""],
    ["GET", `services/${key}/impact`, ""],
    ["GET", "events", "system/events"],
    ["POST", "services", "system/services"],
    ["POST", "services/discover", "system/services/discover"],
    ["PUT", `services/${key}`, ""],
    ["PUT", `services/${key}/menu-title`, ""],
    ["DELETE", `services/${key}`, ""],
    [
        "POST",
        `services/${key}/(install/retry|manifest/approve|manifest/reject|gateway/rollback)`,
        "",
    ],
];
export async function serviceManagement(
    request: Request,
    route: string,
    user: { perms: string[]; type?: number },
    token: string,
    origin: string,
) {
    const match = routes.find(
        ([method, path]) =>
            method === request.method && new RegExp(`^${path}$`).test(route),
    );
    if (!match) throw new CoreError("notFound", 404);
    if (route === "portal-domains/identity" && user.type !== 0) throw new CoreError("forbidden", 403);
    // 诊断是主动但只读的检查:权限沿 service:read(与 Core 一致),
    // 但它是 POST,跨站Origin检查不能因为"按读授权"就被跳过
    const diagnose = request.method === "POST" && new RegExp(`^service-applications/${key}/diagnose$`).test(route);
    const read = request.method === "GET" || diagnose,
        permission = route === "mf/registry" ? "platform:mf:read"
            : route === "mf/selection" ? "platform:mf:activate"
            : route.startsWith("mf/identities") ? "platform:mf:grant"
            : read ? "platform:service:read" : "platform:service:write";
    if (!user.perms.some((p) => matches(p, permission)))
        throw new CoreError("forbidden", 403);
    if (request.method !== "GET" && request.headers.get("origin") !== origin)
        throw new CoreError("forbidden", 403);
    let body: unknown;
    if (["POST", "PUT", "DELETE"].includes(request.method)) {
        const raw = await request.text();
        if (new TextEncoder().encode(raw).byteLength > 262144) throw new CoreError("validation", 400);
        if (raw) {
            if (
                !request.headers
                    .get("content-type")
                    ?.includes("application/json")
            )
                throw new CoreError("validation", 400);
            try {
                body = JSON.parse(raw);
            } catch {
                throw new CoreError("validation", 400);
            }
            if (!body || typeof body !== "object" || Array.isArray(body))
                throw new CoreError("validation", 400);
        }
    }
    if (diagnose && body && Object.keys(body).length) throw new CoreError("validation", 400);
    if (!read && ((new RegExp(`^services/${key}$`).test(route) && ["PUT", "DELETE"].includes(request.method)) || /\/(menu-title|gateway\/rollback|manifest\/(approve|reject))$/.test(route))) {
        const input = body as Record<string, unknown> | undefined;
        if (!input || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 || Number(input.expectedRevision) >= 2147483647 || !Number.isSafeInteger(input.expectedServiceId) || Number(input.expectedServiceId) < 1) throw new CoreError("validation",400);
        if (/\/manifest\/(approve|reject)$/.test(route) && (typeof input.expectedFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedFingerprint))) throw new CoreError("validation",400);
    }
    let path = match[2] || `system/${route}`;
    if (route === "portal-domains/history") {
        const origin = new URL(request.url).searchParams.get("origin") ?? "";
        path += "?" + new URLSearchParams({ origin });
    }
    if (route === "events") {
        const limit = Math.min(
            100,
            Math.max(
                1,
                Number(new URL(request.url).searchParams.get("limit")) || 30,
            ),
        );
        path += `?limit=${limit}`;
    }
    return Response.json(await core(path, token, request.method, body), { headers: {"Cache-Control":"no-store"} });
}
