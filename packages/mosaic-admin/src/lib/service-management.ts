import { core, CoreError } from "./core";
import { matches } from "@mosaic-base/permission";
export type ServiceEntry = {
    id?: number;
    configurationRevision?: number;
    builtin?: boolean;
    key: string;
    name: string;
    baseUrl: string;
    scope?: string;
    enabled?: boolean;
    entryType?: "none" | "embed" | "zone";
    embedUrl?: string;
    pathPattern?: string;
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
    ["DELETE", `federation/applications/${key}`, ""],
    ["GET", "services", "system/services"],
    ["GET", "services/status", "system/services/status"],
    ["GET", "services/manifests", "system/services/manifests"],
    ["GET", `service-applications/${key}/operations`, ""],
    ["POST", `service-applications/${key}/diagnose`, ""],
    ["GET", `services/${key}/impact`, ""],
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
    // 诊断是主动但只读的检查:权限沿 service:read(与 Core 一致),
    // 但它是 POST,跨站Origin检查不能因为"按读授权"就被跳过
    const diagnose = request.method === "POST" && new RegExp(`^service-applications/${key}/diagnose$`).test(route);
    const read = request.method === "GET" || diagnose,
        permission = read ? "platform:service:read" : "platform:service:write";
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
    if (!read && route.startsWith("federation/")) body = federationWrite(route, request.method, body);
    if (!read && ((new RegExp(`^services/${key}$`).test(route) && ["PUT", "DELETE"].includes(request.method)) || /\/(gateway\/rollback|manifest\/(approve|reject))$/.test(route))) {
        const input = body as Record<string, unknown> | undefined;
        if (!input || !Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < 1 || Number(input.expectedRevision) >= 2147483647 || !Number.isSafeInteger(input.expectedServiceId) || Number(input.expectedServiceId) < 1) throw new CoreError("validation",400);
        if (/\/manifest\/(approve|reject)$/.test(route) && (typeof input.expectedFingerprint !== "string" || !/^[a-f0-9]{64}$/.test(input.expectedFingerprint))) throw new CoreError("validation",400);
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
    return Response.json(await core(path, token, request.method, body), { headers: {"Cache-Control":"no-store"} });
}

function federationWrite(route: string, method: string, value: unknown) {
    const record = (value: unknown): Record<string, unknown> => {
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new CoreError("validation", 400);
        return value as Record<string, unknown>;
    };
    const input = record(value), isModule = route.startsWith("federation/modules"), createModule = isModule && method === "POST";
    const fields = method === "DELETE" ? ["expectedRevision"] : isModule ? ["key", "name", "target", "entry", "expose", "enabled", ...(!createModule ? ["expectedRevision"] : [])] : ["appId", "name", "enabled", "ownerServiceKey", "entryServiceKeys", "browser", "node", "expectedRevision"];
    if (Object.keys(input).some(key => !fields.includes(key))) throw new CoreError("validation", 400);
    if (!createModule && (!Number.isSafeInteger(input.expectedRevision) || Number(input.expectedRevision) < (!isModule && method === "PUT" ? 0 : 1) || Number(input.expectedRevision) >= 2147483647)) throw new CoreError("validation", 400);
    if (!isModule && method === "PUT") {
        if (input.entryServiceKeys !== undefined && (!Array.isArray(input.entryServiceKeys) || input.entryServiceKeys.length > 32 || input.entryServiceKeys.some(value => typeof value !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(value)))) throw new CoreError("validation", 400);
        for (const target of ["browser", "node"]) {
            if (target === "node" && input.node === null) continue;
            const part = record(input[target]);
            if (Object.keys(part).some(key => !["shell", "bindings"].includes(key)) || typeof part.shell !== "string") throw new CoreError("validation", 400);
            const bindings = record(part.bindings);
            if (Object.keys(bindings).length > 100 || Object.entries(bindings).some(([capability, module]) => !/^[a-z][a-zA-Z0-9_.-]{0,99}$/.test(capability) || typeof module !== "string")) throw new CoreError("validation", 400);
        }
    }
    return input;
}
