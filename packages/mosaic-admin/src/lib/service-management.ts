import { core, CoreError } from "./core";
import { matches } from "@mosaic-base/permission";
export type ServiceEntry = {
    builtin?: boolean;
    key: string;
    name: string;
    baseUrl: string;
    scope?: string;
    enabled?: boolean;
    entryType?: "none" | "embed" | "zone";
    embedUrl?: string;
    pathPrefix?: string;
    parentKey?: string;
    menuTitle?: string;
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
};
export async function serviceWorkspace(
    token: string,
): Promise<ServiceWorkspace> {
    const [entries, statuses, manifests, events] = await Promise.all([
        core<ServiceEntry[]>("system/services", token),
        core<ServiceStatus[]>("system/services/status", token),
        core<Array<Record<string, unknown>>>(
            "system/services/manifests",
            token,
        ),
        core<ServiceEvent[]>("system/events?limit=30", token),
    ]);
    return { entries, statuses, manifests, events };
}
const key = "[a-z][a-z0-9-]{0,49}";
const routes: Array<[string, string, string]> = [
    ["GET", "federation/modules", "system/federation/modules"],
    ["POST", "federation/modules", "system/federation/modules"],
    ["GET", `federation/modules/${key}`, ""],
    ["PUT", `federation/modules/${key}`, ""],
    ["DELETE", `federation/modules/${key}`, ""],
    ["GET", "federation/applications", "system/federation/applications"],
    ["GET", `federation/applications/${key}`, ""],
    ["PUT", `federation/applications/${key}`, ""],
    ["GET", "services", "system/services"],
    ["GET", "services/status", "system/services/status"],
    ["GET", "services/manifests", "system/services/manifests"],
    ["GET", "events", "system/events"],
    ["POST", "services", "system/services"],
    ["POST", "services/discover", "system/services/discover"],
    ["PUT", `services/${key}`, ""],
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
    user: { perms: string[] },
    token: string,
    origin: string,
) {
    const match = routes.find(
        ([method, path]) =>
            method === request.method && new RegExp(`^${path}$`).test(route),
    );
    if (!match) throw new CoreError("notFound", 404);
    const read = request.method === "GET",
        permission = read ? "platform:service:read" : "platform:service:write";
    if (!user.perms.some((p) => matches(p, permission)))
        throw new CoreError("forbidden", 403);
    if (!read && request.headers.get("origin") !== origin)
        throw new CoreError("forbidden", 403);
    let body: unknown;
    if (["POST", "PUT"].includes(request.method)) {
        const raw = await request.text();
        if (raw.length > 262144) throw new CoreError("validation", 400);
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
    let path = match[2] || `system/${route}`;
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
    return Response.json(await core(path, token, request.method, body));
}
