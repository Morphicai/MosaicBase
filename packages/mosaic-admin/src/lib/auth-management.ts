import { core, CoreError } from "./core";
import type { MetadataReference, MetadataTextValue } from "@mosaic-base/site-contract";
import type {
    OnboardingFieldDefinition,
    OnboardingAdapterManifest,
} from "@mosaic-base/auth-provider-contract";
export type ProviderField = OnboardingFieldDefinition;
export type ProviderManifest = OnboardingAdapterManifest;
export type AuthConnection = {
    connectionId: string;
    connectionKey: string;
    displayName?: string;
    driverKey: string;
    methodKind: string;
    /** 对外展示归属(由发布关系推导,D9);applicationKeys 为全量应用归属列表。 */
    entryDomain?: string;
    applicationKeys?: string[];
    resourceKind?: string;
    enabled: boolean;
    archivedAt?: string;
    credentialRef?: string;
    integrationId?: string;
    publicConfig: Record<string, unknown> | null;
    check?: { configuration?: string; reasonCode?: string };
};
export type AuthIntegration = {
    integrationId: string;
    integrationKey: string;
    providerKind: string;
    displayName?: string;
    enabled: boolean;
    credentialRef?: string;
    publicConfig: Record<string, unknown> | null;
};
export type AuthRealm = {
    realmId: string;
    realmKey: string;
    name: string;
    identityDomainId: string;
    /** 应用归属(Realm 持标量 applicationKey,D9);entryDomain 为兼容展示字段。 */
    applicationKey?: string;
    entryDomain?: string;
    publicConfig: Record<string, unknown> | null;
};
export type AuthDomain = {
    identityDomainId: string;
    domainKey: string;
    name: string;
    linkPolicy: Record<string, unknown>;
};
export type AuthBinding = {
    realmId: string;
    connectionId: string;
    enabled: boolean;
    displayOrder: number;
    isDefault: boolean;
    bindingConfig?: { displayName?: string; displayNameReference?: MetadataReference | MetadataTextValue | null };
};
export type AuthDispute = {
    id: string;
    identityDomainId: string;
    kind: "email" | "phone";
    actorUserId: string;
    ownerUserId: string | null;
    status: "open" | "reviewed";
    decision: "no-transfer" | "manual-recovery-required" | null;
    createdAt: string;
};
export type AuthReadiness = {
    databaseProvider: string;
    cacheProvider: string;
    authStateProvider: string;
    persistentDatabase: boolean;
    atomicState: boolean;
    requiresSingleInstance: boolean;
    productionReady: boolean;
    mode: string;
    message: string;
};
export type AuthSnapshot = {
    identityDomains: AuthDomain[];
    realms: AuthRealm[];
    connections: AuthConnection[];
    bindings: AuthBinding[];
};
export type AuthWorkspace = {
    summary: AuthSnapshot;
    catalog: ProviderManifest[];
    integrations: AuthIntegration[];
    archived: AuthConnection[];
    tests: AuthConnection[];
    readiness: AuthReadiness;
    disputes: AuthDispute[];
};
/** 管理员身份链接(预绑定)视图;状态与 Core 的 AdminAuthIdentityStatus 一致。 */
export type AdminIdentity = {
    adminIdentityId: string;
    userId: string;
    connectionId: string;
    connectionKey: string;
    driverKey: string;
    issuer: string;
    subject: string;
    status: "pending" | "linked" | "revoked";
    verifiedAt: string | null;
    lastAuthenticatedAt: string | null;
    createdAt: string;
};
/** 管理端邀请视图;状态与 Core 的 AdminInvitationStatus 一致;token 永不出现在视图里。 */
export type AdminInvitation = {
    invitationId: string;
    email: string;
    status: "pending" | "accepted" | "revoked" | "expired" | "delivery_failed";
    expiresAt: string;
    acceptedAt: string | null;
    targetUserId: string | null;
    newAccount: { account: string; fullName?: string } | null;
    connectionKey: string | null;
    connectionDisplayName: string | null;
    connectionUnavailable: boolean;
    emailVerifiedAt: string | null;
    deliveryLocale?: string | null;
    deliveryUnconfirmed?: boolean;
    createdBy: string | null;
    createdAt: string;
};
/** SQLite emits generated integer IDs as numbers; management forms submit string IDs. */
export function authSnapshot(data: AuthSnapshot): AuthSnapshot {
    return {
        ...data,
        identityDomains: data.identityDomains.map((d) => ({
            ...d,
            identityDomainId: String(d.identityDomainId),
        })),
        realms: data.realms.map((r) => ({
            ...r,
            realmId: String(r.realmId),
            identityDomainId: String(r.identityDomainId),
        })),
        connections: data.connections.map((c) => ({
            ...c,
            connectionId: String(c.connectionId),
            ...(c.integrationId == null
                ? {}
                : { integrationId: String(c.integrationId) }),
        })),
        bindings: data.bindings.map((b) => ({
            ...b,
            realmId: String(b.realmId),
            connectionId: String(b.connectionId),
        })),
    };
}
export async function authWorkspace(token: string): Promise<AuthWorkspace> {
    const [
        summary,
        catalog,
        integrations,
        archived,
        tests,
        readiness,
        disputes,
    ] = await Promise.all([
        core<AuthSnapshot>("auth/control/summary", token),
        core<ProviderManifest[]>("auth/onboarding/catalog", token),
        core<AuthIntegration[]>("auth/onboarding/integrations", token),
        core<AuthConnection[]>("auth/control/connections/archived", token),
        core<AuthConnection[]>("auth/control/connections/test", token),
        core<AuthReadiness>("auth/control/readiness", token),
        core<AuthDispute[]>("auth/control/identifier-disputes", token),
    ]);
    return {
        summary: authSnapshot(summary),
        catalog,
        integrations,
        archived,
        tests,
        readiness,
        disputes,
    };
}
/** 管理端邀请列表(仅超管;服务端页面直取,不经浏览器 BFF 白名单)。 */
export async function adminInvitationList(token: string): Promise<AdminInvitation[]> {
    return adminInvitationRows(await core<AdminInvitation[]>("auth/control/admin-invitations", token));
}
/** 用户管理页预绑定下拉用的管理域 Connection 精简列表(只含未归档且启用的来源)。 */
export async function adminDomainConnections(token: string): Promise<Array<{ connectionKey: string; displayName: string; driverKey: string }>> {
    const summary = authSnapshot(await core<AuthSnapshot>("auth/control/summary", token));
    return summary.connections
        .filter((connection) => connection.entryDomain === "admin" && connection.enabled && !connection.archivedAt)
        .map((connection) => ({ connectionKey: connection.connectionKey, displayName: connection.displayName || connection.connectionKey, driverKey: connection.driverKey }));
}
/** invitationId/targetUserId 统一字符串(SQLite 数字主键兼容)。 */
function adminInvitationRows(rows: AdminInvitation[]): AdminInvitation[] {
    return rows.map((row) => ({
        ...row,
        invitationId: String(row.invitationId),
        ...(row.targetUserId == null ? {} : { targetUserId: String(row.targetUserId) }),
    }));
}
/** adminIdentityId/userId/connectionId 统一字符串(SQLite 数字主键兼容)。 */
function adminIdentities(rows: AdminIdentity[]): AdminIdentity[] {
    return rows.map((row) => ({
        ...row,
        adminIdentityId: String(row.adminIdentityId),
        userId: String(row.userId),
        connectionId: String(row.connectionId),
    }));
}
const key = "[A-Za-z0-9_-]{1,100}";
const routes: Array<[string, string]> = [
    [
        "GET",
        "auth/control/(summary|readiness|identifier-disputes|connections/(archived|test))",
    ],
    ["GET", "auth/control/admin-identities"],
    ["GET", "auth/control/admin-invitations"],
    ["GET", "auth/control/invitation-delivery"], ["POST", "auth/control/invitation-delivery"],
    ["POST", `auth/control/(identity-domains|connections|realms|admin-identities|admin-invitations)`],
    ["POST", `auth/control/admin-identities/${key}/revoke`],
    ["POST", `auth/control/admin-invitations/${key}/(revoke|resend)`],
    ["POST", `auth/control/identity-domains/${key}/link-policy`],
    ["POST", "auth/control/identifier-disputes/[1-9][0-9]{0,19}/review"],
    ["POST", `auth/control/realms/${key}(/connections(/${key})?)?`],
    [
        "POST",
        `auth/control/connections/${key}/(status|configuration|archive|restore)`,
    ],
    ["GET", "auth/onboarding/(catalog|integrations)"],
    ["POST", "auth/onboarding/(sources|integrations)"],
    [
        "POST",
        `auth/onboarding/sources/(integration|connection)/${key}/configuration`,
    ],
    ["GET", `auth/onboarding/sources/(integration|connection)/${key}/checks`],
    [
        "GET",
        `auth/onboarding/integrations/${key}/(methods|inspection|settings)`,
    ],
    [
        "POST",
        `auth/onboarding/integrations/${key}/(configuration|status|inspect|settings)`,
    ],
    ["POST", `auth/onboarding/integrations/${key}/methods/${key}/import`],
    ["DELETE", `auth/onboarding/integrations/${key}`],
    ["POST", `auth/onboarding/connections/${key}/check`],
    ["GET", `auth/realms/${key}/public-config`],
    ["GET", "auth/admin/public-config"],
];
export async function authManagement(
    request: Request,
    route: string,
    user: { type: number },
    token: string,
    origin: string,
): Promise<Response> {
    if (user.type !== 0) throw new CoreError("forbidden", 403);
    if (
        !routes.some(
            ([method, path]) =>
                method === request.method &&
                new RegExp(`^${path}$`).test(route),
        )
    )
        throw new CoreError("notFound", 404);
    if (request.method !== "GET" && request.headers.get("origin") !== origin)
        throw new CoreError("forbidden", 403);
    let body: unknown;
    if (request.method === "POST") {
        if (!request.headers.get("content-type")?.includes("application/json"))
            throw new CoreError("validation", 400);
        const raw = await request.text();
        if (raw.length > 262144) throw new CoreError("validation", 400);
        try {
            body = JSON.parse(raw);
        } catch {
            throw new CoreError("validation", 400);
        }
        if (!body || typeof body !== "object" || Array.isArray(body))
            throw new CoreError("validation", 400);
    }
    let forward = route;
    if (route === "auth/control/admin-identities" && request.method === "GET") {
        // userId 为必填数字查询参数;BFF 先拒绝非法值再拼接转发(Core 侧同样校验)。
        const userId = new URL(request.url).searchParams.get("userId") || "";
        if (!/^\d+$/.test(userId)) throw new CoreError("validation", 400);
        forward = `${route}?userId=${userId}`;
    }
    const data = await core<unknown>(forward, token, request.method, body);
    return Response.json(
        route === "auth/control/summary"
            ? authSnapshot(data as AuthSnapshot)
            : route === "auth/control/admin-identities" && request.method === "GET"
              ? adminIdentities(data as AdminIdentity[])
              : route === "auth/control/admin-invitations" && request.method === "GET"
                ? adminInvitationRows(data as AdminInvitation[])
                : route.startsWith("auth/control/admin-invitations/") || (route === "auth/control/admin-invitations" && request.method === "POST")
                  ? data && typeof data === "object" && !Array.isArray(data) ? adminInvitationRows([data as AdminInvitation])[0] : data
                  : data,
    );
}
