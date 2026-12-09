import { BadRequestException, ConflictException, ForbiddenException, GoneException, Inject, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Repository } from "typeorm";
import { convertGitHubAppManifest, GitHubAppClientOptions, GitHubAppInstallation, GitHubAppManifestCredentials, inspectGitHubAppInstallation, RepositoryProviderError } from "@mosaic-base/repository-provider";
import { UserType } from "../../../shared/enums/user.enum";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { databaseTransaction } from "../../../shared/database/transaction";
import { SecretsService } from "../../secrets/secrets.service";
import { verifyGithubSignature } from "../codesource/webhook-signature";
import { GitHubAppFlowEntity } from "./github-app.entity";
import { mapRepositoryProviderError, RepositoryActor } from "./managed-repositories.service";
import { RepositoryConnectionEntity } from "./storage.entity";

export const GITHUB_APP_CLIENT = Symbol("GITHUB_APP_CLIENT");
export interface GitHubAppClient {
    convert(options: GitHubAppClientOptions, code: string): Promise<GitHubAppManifestCredentials>;
    inspect(options: GitHubAppClientOptions, input: { appId: string; privateKey: string; installationId: string }): Promise<GitHubAppInstallation>;
}
export const githubAppClient: GitHubAppClient = { convert: convertGitHubAppManifest, inspect: inspectGitHubAppInstallation };

type BeginInput = { name: string; organization: string; publicApiUrl: string; adminOrigin: string; webhookEnabled: boolean; operatorIds: string[] };
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ORGANIZATION = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const NUMERIC_ID = /^[1-9][0-9]{0,19}$/;
const ACTOR_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const keySuffix = (id: string) => id.replace(/-/g, "").toUpperCase();
const githubOptions = { baseUrl: "https://github.com" };
const unique = (error: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(error?.driverError?.code ?? error?.code);

function failureCode(error: unknown, fallback: string) {
    if (error instanceof RepositoryProviderError) return error.code;
    return error instanceof Error && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.message) ? error.message : fallback;
}

function publicApiUrl(value: string) {
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException("INVALID_GITHUB_PUBLIC_URL"); }
    const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if (!["https:", "http:"].includes(url.protocol) || process.env.NODE_ENV === "production" && url.protocol !== "https:" ||
        url.protocol === "http:" && !local || url.username || url.password || url.search || url.hash || /[\\\x00-\x1f\x7f]/.test(value))
        throw new BadRequestException("INVALID_GITHUB_PUBLIC_URL");
    return (url.origin + url.pathname).replace(/\/+$/, "");
}

function adminOrigin(value: string) {
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException("INVALID_GITHUB_ADMIN_ORIGIN"); }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash)
        throw new BadRequestException("INVALID_GITHUB_ADMIN_ORIGIN");
    return url.origin;
}

@Injectable()
export class GitHubAppsService {
    constructor(
        @InjectRepository(GitHubAppFlowEntity) private readonly flows: Repository<GitHubAppFlowEntity>,
        @InjectRepository(RepositoryConnectionEntity) private readonly connections: Repository<RepositoryConnectionEntity>,
        private readonly secrets: SecretsService,
        private readonly logs: OperationLogService,
        @Inject(GITHUB_APP_CLIENT) private readonly client: GitHubAppClient,
    ) {}

    async list(actor: RepositoryActor) {
        this.assertAdmin(actor);
        const rows = await this.flows.find({ order: { createdAt: "DESC" } });
        const now = new Date();
        for (const row of rows) {
            if (["creating", "converting", "created", "installing"].includes(row.state) && row.expiresAt <= now)
                await this.flows.update(row.id, { state: "expired", lastError: "GITHUB_APP_FLOW_EXPIRED" });
        }
        return rows.map(row => this.view(row));
    }

    async begin(actor: RepositoryActor, input: BeginInput) {
        this.assertAdmin(actor);
        if (!NAME.test(input.name) || !ORGANIZATION.test(input.organization) || typeof input.webhookEnabled !== "boolean")
            throw new BadRequestException("INVALID_GITHUB_APP_FLOW");
        if (!Array.isArray(input.operatorIds) || input.operatorIds.length > 100 || input.operatorIds.some(id => !ACTOR_ID.test(id)))
            throw new BadRequestException("INVALID_REPO_OPERATORS");
        if (await this.connections.findOne({ name: input.name })) throw new ConflictException("REPO_CONNECTION_NAME_TAKEN");
        const api = publicApiUrl(input.publicApiUrl);
        const returnOrigin = adminOrigin(input.adminOrigin);
        if (api.length > 1000) throw new BadRequestException("INVALID_GITHUB_PUBLIC_URL");
        const id = randomUUID();
        const createState = token();
        const setupState = token();
        const callback = `${api}/system/deploy/repositories/github/callback`;
        const setupUrl = `${api}/system/deploy/repositories/github/setup?state=${encodeURIComponent(setupState)}`;
        const webhookUrl = `${api}/system/deploy/repositories/github/webhook/${id}`;
        const row = this.flows.create({ id, name: input.name, organization: input.organization, publicApiUrl: api, adminOrigin: returnOrigin,
            operators: [...new Set(input.operatorIds)],
            webhookEnabled: input.webhookEnabled, webhookUrl, createStateHash: digest(createState), setupStateHash: digest(setupState),
            state: "creating", appId: null, appSlug: null, clientId: null, privateKeyRef: null, webhookSecretRef: null,
            clientSecretRef: null, installationId: null, connectionId: null, lastError: null,
            expiresAt: new Date(Date.now() + 30 * 60_000), convertedAt: null, installedAt: null, createdBy: actor.id });
        await this.flows.insert(row);
        await this.audit(actor.id, "github-app-flow-created", { flowId: id, organization: input.organization, webhookEnabled: input.webhookEnabled });
        return { ...this.view(row),
            creationUrl: `https://github.com/organizations/${encodeURIComponent(input.organization)}/settings/apps/new?state=${encodeURIComponent(createState)}`,
            manifest: { name: `Mosaic ${input.name}`, url: returnOrigin, description: "Mosaic Base repository integration",
                public: false, redirect_url: callback, setup_url: setupUrl, setup_on_update: true,
                ...(input.webhookEnabled ? { hook_attributes: { url: webhookUrl, active: true }, default_events: ["push"] } : {}),
                default_permissions: { contents: "read", administration: "write", metadata: "read" } } };
    }

    async convert(state: string, code: string) {
        const row = await this.flows.findOne({ createStateHash: digest(state) });
        if (!row) throw new BadRequestException("GITHUB_APP_STATE_INVALID");
        if (row.state === "created" || row.state === "installed") return this.redirect(row, row.state);
        this.requireActive(row, "creating");
        const claimed = await this.flows.update({ id: row.id, state: "creating" }, { state: "converting", lastError: null });
        if (!claimed.affected) throw new ConflictException("GITHUB_APP_FLOW_IN_PROGRESS");
        let credentials: GitHubAppManifestCredentials;
        try { credentials = await this.client.convert(githubOptions, code); }
        catch (error) {
            await this.flows.update(row.id, { state: "creating", lastError: failureCode(error, "GITHUB_APP_CONVERSION_FAILED") });
            return mapRepositoryProviderError(error);
        }
        const suffix = keySuffix(row.id);
        const privateKeyRef = `github-apps/PRIVATE_${suffix}`;
        const webhookSecretRef = `github-apps/WEBHOOK_${suffix}`;
        const clientSecretRef = `github-apps/CLIENT_SECRET_${suffix}`;
        try {
            if (row.webhookEnabled && !credentials.webhookSecret) throw new Error("GITHUB_APP_WEBHOOK_SECRET_MISSING");
            await databaseTransaction(this.flows.manager, async manager => {
                const owner = { type: "github-app", id: row.id };
                const caller = `github-app:${row.id}`;
                await this.secrets.writeInternal(privateKeyRef, "default", credentials.privateKey, caller, manager, owner);
                if (credentials.webhookSecret)
                    await this.secrets.writeInternal(webhookSecretRef, "default", credentials.webhookSecret, caller, manager, owner);
                await this.secrets.writeInternal(clientSecretRef, "default", credentials.clientSecret, caller, manager, owner);
                await manager.getRepository(GitHubAppFlowEntity).update(row.id, { state: "created", appId: credentials.appId,
                    appSlug: credentials.slug, clientId: credentials.clientId, privateKeyRef,
                    webhookSecretRef: credentials.webhookSecret ? webhookSecretRef : null, clientSecretRef,
                    convertedAt: new Date(), expiresAt: new Date(Date.now() + 24 * 60 * 60_000), lastError: null });
            });
        } catch {
            await this.flows.update(row.id, { state: "unconfirmed", lastError: "GITHUB_APP_CREDENTIAL_SAVE_FAILED" });
            throw new ConflictException("GITHUB_APP_CREDENTIAL_SAVE_FAILED");
        }
        await this.audit(row.createdBy, "github-app-credentials-stored", { flowId: row.id, appId: credentials.appId });
        return this.redirect({ ...row, appSlug: credentials.slug }, "created");
    }

    async install(state: string, installationId: string) {
        if (!NUMERIC_ID.test(installationId)) throw new BadRequestException("GITHUB_APP_INSTALLATION_INVALID");
        const row = await this.flows.findOne({ setupStateHash: digest(state) });
        if (!row) throw new BadRequestException("GITHUB_APP_STATE_INVALID");
        if (row.state === "installed") {
            if (row.installationId !== installationId) throw new ConflictException("GITHUB_APP_INSTALLATION_CHANGED");
            return this.redirect(row, "installed");
        }
        this.requireActive(row, "created");
        if (!row.appId || !row.privateKeyRef) throw new ConflictException("GITHUB_APP_NOT_CREATED");
        const claimed = await this.flows.update({ id: row.id, state: "created" }, { state: "installing", lastError: null });
        if (!claimed.affected) throw new ConflictException("GITHUB_APP_FLOW_IN_PROGRESS");
        let installation: GitHubAppInstallation;
        try {
            const privateKey = await this.secrets.resolve(row.privateKeyRef, "default", `github-app:${row.id}`);
            installation = await this.client.inspect(githubOptions, { appId: row.appId, privateKey, installationId });
            if (installation.id !== installationId || installation.appId !== row.appId || installation.suspended ||
                installation.account.type !== "Organization" || installation.account.path.toLowerCase() !== row.organization.toLowerCase())
                throw new ForbiddenException("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
            if (installation.permissions.contents !== "read" || installation.permissions.administration !== "write")
                throw new ForbiddenException("GITHUB_APP_PERMISSIONS_INSUFFICIENT");
        } catch (error) {
            const code = failureCode(error, "GITHUB_APP_INSTALLATION_FAILED");
            await this.flows.update(row.id, { state: "created", lastError: code });
            if (error instanceof RepositoryProviderError) return mapRepositoryProviderError(error);
            throw error;
        }
        const connectionId = randomUUID();
        const connection = this.connections.create({ id: connectionId, name: row.name, provider: "github", baseUrl: "https://github.com",
            instanceKey: digest(`github\nhttps://github.com\n${installationId}`), authMode: "github-app", credentialRef: row.privateKeyRef,
            namespaces: [{ id: installation.account.id, path: installation.account.path }], operators: row.operators, identityId: installationId,
            identityName: installation.account.path, enabled: true, lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED", createdBy: row.createdBy });
        try {
            await databaseTransaction(this.flows.manager, async manager => {
                await manager.getRepository(RepositoryConnectionEntity).insert(connection);
                await manager.getRepository(GitHubAppFlowEntity).update(row.id, { state: "installed", installationId, connectionId,
                    installedAt: new Date(), lastError: null });
            });
        } catch (error) {
            const code = unique(error) ? "GITHUB_APP_CONNECTION_CONFLICT" : "GITHUB_APP_INSTALLATION_SAVE_FAILED";
            await this.flows.update(row.id, { state: unique(error) ? "created" : "unconfirmed", lastError: code });
            throw new ConflictException(code);
        }
        await this.audit(row.createdBy, "github-app-installed", { flowId: row.id, connectionId, installationId });
        return this.redirect({ ...row, connectionId }, "installed");
    }

    async webhook(flowId: string, body: Buffer, headers: Record<string, unknown>) {
        if (!/^[a-f0-9-]{36}$/.test(flowId) || !Buffer.isBuffer(body)) throw new BadRequestException("GITHUB_WEBHOOK_INVALID");
        const row = await this.flows.findOne(flowId);
        if (!row?.webhookSecretRef) throw new NotFoundException("GITHUB_APP_FLOW_NOT_FOUND");
        const secret = await this.secrets.resolve(row.webhookSecretRef, "default", `github-app:${row.id}`);
        const signature = typeof headers["x-hub-signature-256"] === "string" ? headers["x-hub-signature-256"] : undefined;
        if (!verifyGithubSignature(body.toString("utf8"), signature, secret)) throw new UnauthorizedException("GITHUB_WEBHOOK_SIGNATURE_INVALID");
        let payload: any;
        try { payload = JSON.parse(body.toString("utf8")); } catch { throw new BadRequestException("GITHUB_WEBHOOK_INVALID"); }
        const event = typeof headers["x-github-event"] === "string" ? headers["x-github-event"] : "";
        if (event === "ping") return { accepted: true, automaticDeployment: false };
        if (String(payload?.installation?.id ?? "") !== row.installationId) throw new ForbiddenException("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        if (event === "installation" && ["deleted", "suspend"].includes(payload?.action)) {
            await databaseTransaction(this.flows.manager, async manager => {
                await manager.getRepository(GitHubAppFlowEntity).update(row.id, { state: "revoked", lastError: "GITHUB_APP_REVOKED" });
                if (row.connectionId) await manager.getRepository(RepositoryConnectionEntity).update(row.connectionId,
                    { enabled: false, lastCheckedAt: new Date(), lastCheckCode: "GITHUB_APP_REVOKED" });
            });
            await this.audit(row.createdBy, "github-app-revoked", { flowId: row.id, action: payload.action });
        } else if (event === "installation" && payload?.action === "unsuspend") {
            await this.flows.update(row.id, { state: "installed", lastError: "GITHUB_APP_ENABLE_REQUIRED" });
        }
        return { accepted: true, automaticDeployment: false };
    }

    private requireActive(row: GitHubAppFlowEntity, expected: GitHubAppFlowEntity["state"]) {
        if (row.expiresAt <= new Date()) {
            void this.flows.update(row.id, { state: "expired", lastError: "GITHUB_APP_FLOW_EXPIRED" });
            throw new GoneException("GITHUB_APP_FLOW_EXPIRED");
        }
        if (row.state !== expected) {
            if (["converting", "installing"].includes(row.state)) throw new ConflictException("GITHUB_APP_FLOW_IN_PROGRESS");
            throw new ConflictException(row.state === "unconfirmed" ? "GITHUB_APP_FLOW_UNCONFIRMED" : "GITHUB_APP_FLOW_STATE_INVALID");
        }
    }

    private view(row: GitHubAppFlowEntity) {
        const expired = ["creating", "converting", "created", "installing"].includes(row.state) && row.expiresAt <= new Date();
        return { id: row.id, name: row.name, organization: row.organization, state: expired ? "expired" : row.state,
            appId: row.appId, appSlug: row.appSlug, installationId: row.installationId, connectionId: row.connectionId,
            webhookMode: row.webhookEnabled ? "webhook" : "manual", webhookUrl: row.webhookUrl, lastError: expired ? "GITHUB_APP_FLOW_EXPIRED" : row.lastError,
            expiresAt: row.expiresAt, createdAt: row.createdAt,
            installUrl: row.state === "created" && row.appSlug ? `https://github.com/apps/${encodeURIComponent(row.appSlug)}/installations/new` : null };
    }

    private redirect(row: GitHubAppFlowEntity, state: string) {
        return `${row.adminOrigin}/repositories?githubFlow=${encodeURIComponent(row.id)}&githubState=${encodeURIComponent(state)}`;
    }

    private assertAdmin(actor: RepositoryActor) {
        if (actor.type !== UserType.SUPER_ADMIN) throw new ForbiddenException("REPO_CONNECTION_ADMIN_REQUIRED");
    }

    private audit(actorId: string, action: string, data: Record<string, unknown>) {
        return this.logs.createLog({ module: "managed-repository", action, description: action, userId: actorId, afterData: data });
    }
}
