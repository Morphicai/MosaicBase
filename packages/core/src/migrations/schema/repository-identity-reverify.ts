import { createHash } from "node:crypto";
import { QueryRunner } from "typeorm";
import { canonicalRepositoryBaseUrl, createRepositoryProvider, inspectGitHubAppInstallation } from "@mosaic-base/repository-provider";
import type { ProviderNamespace, Repository } from "@mosaic-base/repository-provider";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../../system/client-auth/auth-secret-cipher";

export interface VerifiedConnectionIdentity {
    connectionId: string;
    instanceKey: string;
    identityId: string;
    identityName: string;
    namespaces: Array<Required<Pick<ProviderNamespace, "id" | "path" | "kind" | "parentId" | "depth">>>;
    repositories: Array<{ managedRepositoryId: string; remote: Repository }>;
}
export type RepositoryIdentityReverifier = (
    runner: QueryRunner, connection: Record<string, any>, repositories: Record<string, any>[],
) => Promise<VerifiedConnectionIdentity>;

/** Production migration reverify. No inferred identity fallback exists in runtime repository code. */
export async function reverifyConnectionIdentity(
    runner: QueryRunner, connection: Record<string, any>, repositories: Record<string, any>[],
): Promise<VerifiedConnectionIdentity> {
    const providerKind = connection.provider;
    if (!["github", "gitea", "gitlab"].includes(providerKind)) throw new Error("REPO_CONNECTION_PROVIDER_UNSUPPORTED");
    const baseUrl = await canonicalRepositoryBaseUrl(connection.base_url);
    if (baseUrl !== connection.base_url) throw new Error("REPO_CONNECTION_BASE_URL_NOT_CANONICAL");
    let provider: ReturnType<typeof createRepositoryProvider>;
    let identity: { id: string; username: string };
    if (providerKind === "github") {
        const apps = await runner.query(`SELECT * FROM op_repo_github_app WHERE connection_id = ${placeholder(runner, 1)} LIMIT 1`, [connection.id]);
        const app = apps[0];
        if (!app?.app_id || !app.installation_id || !app.private_key_ref || app.state !== "installed") throw new Error("GITHUB_APP_REVERIFY_FAILED");
        const privateKey = await resolveMigrationSecret(runner, app.private_key_ref);
        const installation = await inspectGitHubAppInstallation({ baseUrl }, { appId: app.app_id, privateKey, installationId: app.installation_id });
        if (installation.id !== app.installation_id || installation.appId !== app.app_id || installation.suspended ||
            installation.account.type !== "Organization") throw new Error("GITHUB_APP_REVERIFY_FAILED");
        identity = { id: installation.id, username: installation.account.path };
        provider = createRepositoryProvider("github", { baseUrl, credential: async () => ({ kind: "github-app",
            appId: app.app_id, installationId: app.installation_id, privateKey }) });
    } else {
        const token = await resolveMigrationSecret(runner, connection.credential_ref);
        provider = createRepositoryProvider(providerKind, { baseUrl, credential: async () => ({ kind: "access-token", token }) });
        identity = await provider.inspectConnection();
    }
    if (identity.id !== connection.identity_id) throw new Error("REPO_CONNECTION_IDENTITY_CHANGED");
    const storedNamespaces = parseJson(connection.namespaces_json, "REPO_NAMESPACE_REVERIFY_FAILED") as ProviderNamespace[];
    const namespaces = [] as VerifiedConnectionIdentity["namespaces"];
    for (const stored of storedNamespaces) {
        const remote = await provider.getNamespace({ id: stored.id });
        if (remote.id !== stored.id || remote.kind === undefined || remote.parentId === undefined || remote.depth === undefined)
            throw new Error("REPO_NAMESPACE_REVERIFY_FAILED");
        namespaces.push({ id: remote.id, path: remote.path, kind: remote.kind, parentId: remote.parentId, depth: remote.depth });
    }
    const verifiedRepositories: VerifiedConnectionIdentity["repositories"] = [];
    for (const managed of repositories) {
        const remote = await provider.getRepository(managed.remote_id);
        const namespace = namespaces.find(item => item.id === remote.namespace.id);
        if (remote.id !== managed.remote_id || !namespace || managed.namespace_id !== remote.namespace.id ||
            remote.namespace.kind === undefined || remote.namespace.parentId === undefined || remote.namespace.depth === undefined)
            throw new Error("REPO_REPOSITORY_REVERIFY_FAILED");
        verifiedRepositories.push({ managedRepositoryId: managed.id, remote });
    }
    return {
        connectionId: connection.id,
        instanceKey: createHash("sha256").update(`${providerKind}\n${baseUrl}\n${identity.id}`).digest("hex"),
        identityId: identity.id, identityName: identity.username, namespaces, repositories: verifiedRepositories,
    };
}

async function resolveMigrationSecret(runner: QueryRunner, ref: string): Promise<string> {
    const [group, key] = String(ref).split("/");
    if (!group || !key) throw new Error("REPO_CREDENTIAL_REF_INVALID");
    const rows = await runner.query(`SELECT v.encrypted_payload AS encrypted_payload, v.iv AS iv, v.auth_tag AS auth_tag
        FROM op_secret_group g JOIN op_secret s ON s.group_id = g.group_id JOIN op_secret_value v ON v.secret_id = s.secret_id
        WHERE g.name = ${placeholder(runner, 1)} AND s.key_name = ${placeholder(runner, 2)} AND v.env = ${placeholder(runner, 3)} AND v.is_active = ${placeholder(runner, 4)} LIMIT 1`,
    [group, key, "default", runner.connection.options.type === "postgres" ? true : 1]);
    const row = rows[0];
    if (!row) throw new Error("REPO_CREDENTIAL_NOT_FOUND");
    const cipher = new AuthSecretCipher(readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY));
    const payload = cipher.decrypt({ encryptedPayload: row.encrypted_payload, iv: row.iv, authTag: row.auth_tag });
    if (typeof payload[key] !== "string") throw new Error("REPO_CREDENTIAL_NOT_FOUND");
    return payload[key];
}

function placeholder(runner: QueryRunner, index: number): string {
    return runner.connection.options.type === "postgres" ? `$${index}` : "?";
}
function parseJson(value: unknown, code: string): unknown {
    try { return JSON.parse(String(value)); } catch { throw new Error(code); }
}
