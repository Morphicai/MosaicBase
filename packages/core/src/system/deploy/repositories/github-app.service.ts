import { ConfigService } from "@nestjs/config";
import { OAuthService } from "../../oauth/oauth.service";
import { onboardingOrigins } from "../onboarding/onboarding-origins";
import { CallbackRequest, CallbackWork, OnboardingCallbackService, unmeteredCallback } from "../onboarding/onboarding-callback.service";
import { BadRequestException, ConflictException, ForbiddenException, GoneException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "node:crypto";
import { In, IsNull, Not, Repository } from "typeorm";
import { assertSupportedGitHubApiVersion, GITHUB_API_VERSION, GitHubAppClientOptions, GitHubAppInstallation,
    GitHubAppManifestCredentials, convertGitHubAppManifest, inspectGitHubAppInstallation, RepositoryProviderError } from "@mosaic-base/repository-provider";
import { matches } from "@mosaic-base/permission";
import { AuthService } from "../../auth/auth.service";
import { UserType } from "../../../shared/enums/user.enum";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { databaseTransaction } from "../../../shared/database/transaction";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { verifyGithubSignature } from "../codesource/webhook-signature";
import { GitHubAppFlowEntity, isGitHubAppArchived } from "./github-app.entity";
import { CodeSourceEntity } from "../entities/code-source.entity";
import type { RepositoryActor } from "./managed-repositories.service";
import { isRepositoryConnectionRevoked, ManagedRepositoryEntity, RepositoryConnectionEntity, RepositoryGrantEntity } from "./storage.entity";

import { OnboardingAdapter, OnboardingError, OnboardingFlowService, OnboardingFlowView } from "../onboarding/onboarding-flow.service";
import { OnboardingFlowEntity } from "../onboarding/onboarding.entity";
import { SecretEnrollmentService } from "../onboarding/secret-enrollment.service";
import { RepositoryOnboardingCatalog } from "./repository-onboarding.catalog";
import { REMOTE_ENDPOINT_POLICY, RemoteEndpointPolicy } from "../onboarding/remote-endpoint-policy";

export const GITHUB_APP_CLIENT = Symbol("GITHUB_APP_CLIENT");
export interface GitHubAppClient {
    convert(options: GitHubAppClientOptions, code: string): Promise<GitHubAppManifestCredentials>;
    inspect(options: GitHubAppClientOptions, input: { appId: string; privateKey: string; installationId: string }): Promise<GitHubAppInstallation>;
}
export const githubAppClient: GitHubAppClient = { convert: convertGitHubAppManifest, inspect: inspectGitHubAppInstallation };

type BeginInput = { name: string; organization: string; webhookEnabled: boolean; operatorIds: string[] };
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ORGANIZATION = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const NUMERIC_ID = /^[1-9][0-9]{0,19}$/;
const ACTOR_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const manifestRejections = new Set(["INVALID_INPUT", "AUTHENTICATION_FAILED", "FORBIDDEN", "NOT_ACCESSIBLE", "CONFLICT", "REMOTE_REJECTED"]);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const keySuffix = (id: string) => id.replace(/-/g, "").toUpperCase();
const unique = (error: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(error?.driverError?.code ?? error?.code);

function publicApiUrl(value: string) {
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException("INVALID_GITHUB_PUBLIC_URL"); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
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
        @InjectRepository(GitHubAppFlowEntity) private readonly details: Repository<GitHubAppFlowEntity>,
        @InjectRepository(RepositoryConnectionEntity) private readonly connections: Repository<RepositoryConnectionEntity>,
        private readonly secretEnrollment: SecretEnrollmentService,
        private readonly logs: OperationLogService,
        @Inject(GITHUB_APP_CLIENT) private readonly client: GitHubAppClient,
        private readonly onboarding: OnboardingFlowService,
        private readonly catalog: RepositoryOnboardingCatalog,
        @Inject(REMOTE_ENDPOINT_POLICY) private readonly endpointPolicy: RemoteEndpointPolicy = new RemoteEndpointPolicy(),
        private readonly auth: AuthService,
        private readonly config: ConfigService,
        private readonly oauth: OAuthService,
        private readonly callbacks?: OnboardingCallbackService,
    ) {}

    /** GitHub onboarding never uses a caller transport: the shared endpoint policy is the only egress path. */
    private get githubOptions(): GitHubAppClientOptions { return { baseUrl: "https://github.com", fetch: this.endpointPolicy.fetch }; }

    async list(actor: RepositoryActor) {
        this.assertAdmin(actor);
        const details = await this.details.find({ order: { createdAt: "DESC" } });
        const result = [];
        for (const detail of details) {
            const flow = await this.onboarding.flows.findOneOrFail(detail.id);
            // Readback derives expiry without racing an active callback or changing its outcome.
            if (!isGitHubAppArchived(flow)) result.push(await this.view(flow, detail, actor));
        }
        return result;
    }

    async begin(actor: RepositoryActor, input: BeginInput) {
        this.assertAdmin(actor);
        if (!NAME.test(input.name) || !ORGANIZATION.test(input.organization) || typeof input.webhookEnabled !== "boolean")
            throw new BadRequestException("INVALID_GITHUB_APP_FLOW");
        if (!Array.isArray(input.operatorIds) || input.operatorIds.length > 100 || input.operatorIds.some(id => !ACTOR_ID.test(id)))
            throw new BadRequestException("INVALID_REPO_OPERATORS");
        if (await this.connections.findOne({ name: input.name })) throw new ConflictException("REPO_CONNECTION_NAME_TAKEN");
        const support = this.catalog.get();
        const adminClient = `admin:${actor.id}`;
        try {
            const origins = onboardingOrigins(this.config, this.oauth.issuer);
            const flow = await this.onboarding.start({ actorId: actor.id, clientId: adminClient, commandId: randomUUID(), flowVersion: 1,
                catalogRevision: support.catalogRevision, resource: { provider: "github", strategy: "github-app-manifest", options: {
                    name: input.name, baseUrl: "https://github.com", organization: input.organization, webhookEnabled: input.webhookEnabled,
                    operatorIds: [...new Set(input.operatorIds)],
                } } }, support);
            await this.onboarding.advance({ actorId: actor.id, clientId: adminClient, flowId: flow.flowId, commandId: randomUUID(),
                expectedRevision: 0, action: "external-authorization" }, this.setupAdapter(() => origins));
            const current = await this.onboarding.flows.findOneOrFail(flow.flowId);
            return { ...await this.view(current, undefined, actor), ...await this.creationAction(current) };
        } catch (error) { this.throwDomain(error); }
    }

    async reopenCreation(actor: RepositoryActor, id: string) {
        const flow = await this.manualFlow(actor, id);
        const detail = await this.details.findOneOrFail(id);
        const awaitingCreation = flow.state === "WAITING_EXTERNAL_AUTHORIZATION"
            || flow.state === "FAILED" && flow.retryable && flow.resumeState === "WAITING_EXTERNAL_AUTHORIZATION";
        if (!awaitingCreation || flow.unconfirmedAction || detail.appId)
            throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
        try {
            const origins = onboardingOrigins(this.config, this.oauth.issuer);
            if (flow.context?.publicApiUrl !== publicApiUrl(origins.api) || flow.context.adminOrigin !== origins.returnOrigin)
                throw new ConflictException("GITHUB_APP_CALLBACK_ADDRESS_CHANGED");
            return { ...await this.view(flow, detail, actor), ...await this.creationAction(flow) };
        } catch (error) { this.throwDomain(error); }
    }

    async cancel(actor: RepositoryActor, id: string) {
        const observed = await this.manualFlow(actor, id, false);
        await this.onboarding.reconcileFlowClaim(observed);
        const cancelled = await databaseTransaction(this.details.manager, async manager => {
            const flows = manager.getRepository(OnboardingFlowEntity);
            const flow = await flows.findOneOrFail({ where: { id }, ...deploymentWriteLock(manager) });
            if (flow.failureCode === "GITHUB_APP_FLOW_CANCELLED") return flow;
            if (flow.connectionId || ["READY", "REVOKED", "DISABLED", "EXPIRED"].includes(flow.state))
                throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
            if (flow.expiresAt <= new Date()) throw new GoneException("GITHUB_APP_FLOW_EXPIRED");
            if (flow.unconfirmedAction && !flow.failureCode) throw new ConflictException("GITHUB_APP_FLOW_IN_PROGRESS");
            // Keep the existing terminal storage state, with a separate user-facing cancellation outcome.
            const fields = { state: "EXPIRED" as const, revision: flow.revision + 1, failureCode: "GITHUB_APP_FLOW_CANCELLED",
                unconfirmedAction: null, resumeState: null, retryable: false };
            const saved = await flows.update({ id, revision: flow.revision }, fields);
            if (!saved.affected) throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
            return { ...flow, ...fields };
        });
        await this.audit(actor.id, "github-app-flow-cancelled", { flowId: id });
        return this.view(cancelled, undefined, actor);
    }

    async archive(actor: RepositoryActor, id: string) {
        this.assertAdmin(actor);
        const result = await databaseTransaction(this.details.manager, async manager => {
            const flows = manager.getRepository(OnboardingFlowEntity);
            const flow = await flows.findOne({ where: { id, providerKind: "github", strategy: "github-app-manifest", resourceType: "repository" },
                ...deploymentWriteLock(manager) });
            const detail = flow && await manager.getRepository(GitHubAppFlowEntity).findOne(id);
            if (!flow || !detail) throw new NotFoundException("GITHUB_APP_FLOW_NOT_FOUND");
            if (isGitHubAppArchived(flow)) return null;
            if (flow.unconfirmedAction || flow.connectionId !== detail.connectionId)
                throw new ConflictException("GITHUB_APP_ARCHIVE_NOT_READY");

            const connectionId = flow.connectionId;
            if (connectionId) {
                const connection = await manager.getRepository(RepositoryConnectionEntity).findOne({
                    where: { id: connectionId, provider: "github", authMode: "github-app", instanceId: flow.instanceId },
                    ...deploymentWriteLock(manager),
                });
                if (!connection || connection.enabled) throw new ConflictException("GITHUB_APP_ARCHIVE_NOT_READY");
                const repositories = await manager.getRepository(ManagedRepositoryEntity).find({ where: { connectionId } });
                const ids = repositories.map(repo => repo.id);
                if (repositories.some(repo => repo.bound) || ids.length && (
                    await manager.getRepository(CodeSourceEntity).count({ managedRepositoryId: In(ids) })
                    || await manager.getRepository(RepositoryGrantEntity).count({ repositoryId: In(ids), state: Not<RepositoryGrantEntity["state"]>("revoked") })
                )) throw new ConflictException("GITHUB_APP_ARCHIVE_IN_USE");
            } else if (flow.state !== "EXPIRED" && flow.expiresAt > new Date()) {
                throw new ConflictException("GITHUB_APP_ARCHIVE_NOT_READY");
            }

            const archivedAt = new Date().toISOString();
            const saved = await flows.update({ id, revision: flow.revision }, {
                revision: flow.revision + 1,
                state: connectionId ? "DISABLED" : "EXPIRED",
                context: { ...flow.context, githubAppArchivedAt: archivedAt },
            });
            if (!saved.affected) throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
            return { flowId: id, connectionId, archivedAt };
        });
        if (result) await this.audit(actor.id, "github-app-archived", result);
        return { archived: true };
    }

    async verifyInstallation(actor: RepositoryActor, id: string, installationId: string) {
        if (typeof installationId !== "string" || !NUMERIC_ID.test(installationId)) throw new BadRequestException("GITHUB_APP_INSTALLATION_INVALID");
        const flow = await this.manualFlow(actor, id);
        try {
            await this.installConnection(flow, installationId);
            const current = await this.onboarding.flows.findOneOrFail(id);
            await this.audit(actor.id, "github-app-installed", { flowId: id, connectionId: current.connectionId, installationId });
            return this.view(current, undefined, actor);
        } catch (error) { this.throwDomain(error); }
    }

    private async manualFlow(actor: RepositoryActor, id: string, live = true) {
        this.assertAdmin(actor);
        const flow = await this.onboarding.flows.findOne(id);
        if (!flow || isGitHubAppArchived(flow) || flow.providerKind !== "github" || flow.createdBy !== actor.id || flow.clientId !== `admin:${actor.id}`)
            throw new NotFoundException("GITHUB_APP_FLOW_NOT_FOUND");
        if (live) {
            try { this.assertLiveBrowserFlow(flow); } catch (error) { this.throwDomain(error); }
        }
        return flow;
    }

    private assertLiveBrowserFlow(flow: OnboardingFlowEntity) {
        if (isGitHubAppArchived(flow)) throw new GoneException("GITHUB_APP_ARCHIVED");
        if (flow.failureCode === "GITHUB_APP_FLOW_CANCELLED") throw new GoneException("GITHUB_APP_FLOW_CANCELLED");
        if (flow.expiresAt <= new Date() || flow.state === "EXPIRED") throw new OnboardingError("SETUP_FLOW_EXPIRED");
    }

    setupAdapter(origins: () => { api: string; returnOrigin: string }): OnboardingAdapter {
        return {
            supportsSnapshot: flow => flow.flowVersion === 1 && flow.resourceType === "repository"
                && flow.providerKind === "github" && flow.strategy === "github-app-manifest",
            execute: async (action, flow) => {
                if (action === "begin-installation") return {};
                if (action !== "external-authorization") throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
                if (await this.connections.findOne({ name: String(flow.options.name) }))
                    throw new OnboardingError("REPO_CONNECTION_NAME_TAKEN");
                const { api, returnOrigin } = origins();
                const publicUrl = publicApiUrl(api);
                const admin = adminOrigin(returnOrigin);
                const webhookUrl = `${publicUrl}/system/deploy/repositories/github/webhook/${flow.id}`;
                await databaseTransaction(this.details.manager, async manager => {
                    await manager.getRepository(OnboardingFlowEntity).update(flow.id,
                        { context: { publicApiUrl: publicUrl, adminOrigin: admin, webhookUrl } });
                    const details = manager.getRepository(GitHubAppFlowEntity);
                    if (!await details.findOne(flow.id)) await details.insert(details.create({ id: flow.id }));
                });
                await this.audit(flow.createdBy, "github-app-flow-created", { flowId: flow.id, organization: flow.options.organization,
                    webhookEnabled: flow.options.webhookEnabled });
                return {};
            },
        };
    }

    async setupBrowserAction(flow: OnboardingFlowEntity, origin?: { requestId?: string; grantId?: string }) {
        if (flow.state !== "WAITING_EXTERNAL_AUTHORIZATION" || flow.unconfirmedAction) return undefined;
        if (!flow.remoteIdentity?.appId) {
            const action = await this.creationAction(flow, origin);
            return { kind: "github-manifest" as const, url: action.creationUrl, method: "POST" as const, manifest: action.manifest,
                state: action.state, expiresAt: action.expiresAt };
        }
        const detail = await this.details.findOneOrFail(flow.id);
        if (detail.appSlug) return { kind: "github-installation", method: "GET",
            url: `https://github.com/apps/${encodeURIComponent(detail.appSlug)}/installations/new` };
        return undefined;
    }

    /** 把一个尚未使用的创建票据交给托管页:不新发创建票据,只补 GitHub 回调所需的安装票据。 */
    async manifestHandoff(token: string) {
        const ticket = await this.onboarding.findTicket(token, "github-create");
        const flow = await this.onboarding.flows.findOneOrFail(ticket.flowId);
        if (ticket.expiresAt <= new Date()) throw new GoneException({ code: "SETUP_FLOW_EXPIRED", message: "SETUP_FLOW_EXPIRED" });
        if (ticket.state !== "active" || flow.state !== "WAITING_EXTERNAL_AUTHORIZATION"
            || flow.unconfirmedAction || flow.remoteIdentity?.appId)
            throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
        return { organization: String(flow.options.organization), expiresAt: ticket.expiresAt, ...await this.creationManifest(flow, token) };
    }

    private async creationAction(flow: OnboardingFlowEntity, origin?: { requestId?: string; grantId?: string }) {
        const create = await this.onboarding.issueTicket(flow.id, "github-create", { flowId: flow.id, action: "github-create" },
            { expiresAt: new Date(Math.min(flow.expiresAt.getTime(), Date.now() + 30 * 60_000)), origin });
        return { ...await this.creationManifest(flow, create.token, origin), state: create.token, expiresAt: create.ticket.expiresAt };
    }

    private async creationManifest(flow: OnboardingFlowEntity, createToken: string, origin?: { requestId?: string; grantId?: string }) {
        // GitHub may install from the app creation page once the Manifest callback returns.
        const setup = await this.onboarding.issueTicket(flow.id, "github-install", { flowId: flow.id, action: "github-install" }, { origin });
        const { publicApiUrl: api, adminOrigin: returnOrigin, webhookUrl } = flow.context!;
        const { organization, name, webhookEnabled } = flow.options;
        const callback = `${api}/system/deploy/repositories/github/callback`;
        const setupUrl = `${api}/system/deploy/repositories/github/setup?state=${encodeURIComponent(setup.token)}`;
        return {
            creationUrl: `https://github.com/organizations/${encodeURIComponent(String(organization))}/settings/apps/new?state=${encodeURIComponent(createToken)}`,
            manifest: { name: `Mosaic ${name}`, url: returnOrigin, description: "Mosaic Base repository integration",
                public: false, redirect_url: callback, setup_url: setupUrl, setup_on_update: true,
                ...(webhookEnabled ? { hook_attributes: { url: webhookUrl, active: true }, default_events: ["push"] } : {}),
                default_permissions: { contents: "read", administration: "write", metadata: "read" } },
        };
    }

    private completeCallbackTicket(flowId: string, ticketId: string, state: string) {
        return databaseTransaction(this.details.manager, async manager => {
            const current = await manager.getRepository(OnboardingFlowEntity).findOneOrFail({ where: { id: flowId }, ...deploymentWriteLock(manager) });
            this.assertLiveBrowserFlow(current);
            await this.onboarding.completeTicket(ticketId, { flowId, state }, manager);
        });
    }

    private async authorizeCallback(flow: OnboardingFlowEntity) {
        if (flow.clientId === `admin:${flow.createdBy}`) return;
        const actor = await this.auth.validateUser({ id: flow.createdBy });
        if (actor?.type !== UserType.SUPER_ADMIN || actor.mustChangePassword
            || !actor.perms?.some((code: string) => matches(code, "platform:deploy:bootstrap")))
            throw new ForbiddenException("SETUP_ACCESS_DENIED");
    }

    async convert(state: string, code: string, request?: CallbackRequest) {
        return request && this.callbacks ? this.callbacks.run(request, "github-create", context => this.convertCallback(state, code, context))
            : this.convertCallback(state, code, unmeteredCallback);
    }

    private async convertCallback(state: string, code: string, context: CallbackWork) {
        if (typeof code !== "string" || !code || code.length > 256 || /[\s\0]/.test(code)) throw new BadRequestException("SETUP_CALLBACK_INVALID");
        let ticket;
        let claimedNew = false;
        try {
            ticket = await this.onboarding.findTicket(state, "github-create");
            const flow = await this.onboarding.requireTicketFlow(ticket);
            await context.observe(ticket, flow);
            await this.authorizeCallback(flow);
            this.assertLiveBrowserFlow(flow);
            if (flow.unconfirmedAction === "credential-stored") {
                const current = await this.onboarding.reconcileFlowClaim(flow);
                if (current.unconfirmedAction === "credential-stored")
                    throw new ConflictException(current.failureCode ? "GITHUB_APP_FLOW_UNCONFIRMED" : "GITHUB_APP_FLOW_IN_PROGRESS");
            }
            const detail = await this.details.findOneOrFail(flow.id);
            if (detail.appId && ticket.state === "active") throw new ConflictException("GITHUB_APP_CALLBACK_REUSED");
            const fingerprint = { flowId: flow.id, action: "github-create" };
            const requestFingerprint = digest(code);
            const claim = await this.onboarding.claimTicket(state, "github-create", fingerprint, { requestFingerprint, admit: context.admit })
                .catch(error => { if (error instanceof OnboardingError && error.code === "SETUP_COMMAND_REUSED") throw new ConflictException("GITHUB_APP_CALLBACK_REUSED"); throw error; });
            claimedNew = !claim.replayed;
            if (claim.replayed) {
                const current = await this.onboarding.reconcileFlowClaim(await this.onboarding.flows.findOneOrFail(flow.id));
                this.assertLiveBrowserFlow(current);
                if (!current.remoteIdentity?.appId && current.unconfirmedAction && current.failureCode)
                    throw new ConflictException("GITHUB_APP_FLOW_UNCONFIRMED");
                if (!current.remoteIdentity?.appId) throw new ConflictException("GITHUB_APP_FLOW_IN_PROGRESS");
                return this.redirect(current, "created");
            }
            const credentials = await this.convertCredentials(flow, detail, code);
            await this.completeCallbackTicket(flow.id, ticket.id, "CREDENTIAL_STORED");
            await this.audit(flow.createdBy, "github-app-credentials-stored", { flowId: flow.id, appId: credentials.appId });
            return this.redirect(await this.onboarding.flows.findOneOrFail(flow.id), "created");
        } catch (error) {
            if (ticket && error instanceof OnboardingError && error.code === "SETUP_OUTCOME_UNCONFIRMED") {
                const current = await this.onboarding.flows.findOneOrFail(ticket.flowId);
                if (current.failureCode === "GITHUB_APP_CREDENTIAL_SAVE_FAILED") throw new ConflictException("GITHUB_APP_CREDENTIAL_SAVE_FAILED");
            }
            if (ticket && claimedNew && error instanceof ConflictException && manifestRejections.has(error.message))
                await this.onboarding.releaseTicket(ticket.id);
            if (error instanceof OnboardingError && ["RATE_LIMITED", "SETUP_RATE_LIMITED"].includes(error.code)) {
                if (ticket && claimedNew) await this.onboarding.releaseTicket(ticket.id);
                throw error;
            }
            this.throwDomain(error);
        }
    }

    async install(state: string, installationId: string, request?: CallbackRequest) {
        return request && this.callbacks ? this.callbacks.run(request, "github-install", context => this.installCallback(state, installationId, context))
            : this.installCallback(state, installationId, unmeteredCallback);
    }

    private async installCallback(state: string, installationId: string, context: CallbackWork) {
        if (typeof installationId !== "string" || !NUMERIC_ID.test(installationId)) throw new BadRequestException("GITHUB_APP_INSTALLATION_INVALID");
        let ticket;
        let claimedNew = false;
        try {
            ticket = await this.onboarding.findTicket(state, "github-install");
            const flow = await this.onboarding.requireTicketFlow(ticket);
            await context.observe(ticket, flow);
            await this.authorizeCallback(flow);
            this.assertLiveBrowserFlow(flow);
            const fingerprint = { flowId: flow.id, action: "github-install" };
            const requestFingerprint = digest(installationId);
            const claim = await this.onboarding.claimTicket(state, "github-install", fingerprint, { requestFingerprint, admit: context.admit })
                .catch(error => { if (error instanceof OnboardingError && error.code === "SETUP_COMMAND_REUSED") throw new ConflictException("GITHUB_APP_INSTALLATION_CHANGED"); throw error; });
            claimedNew = !claim.replayed;
            if (claim.replayed) {
                const current = await this.onboarding.reconcileFlowClaim(await this.onboarding.flows.findOneOrFail(flow.id));
                this.assertLiveBrowserFlow(current);
                if (current.state !== "READY") throw new ConflictException(current.unconfirmedAction && current.failureCode
                    ? "GITHUB_APP_FLOW_UNCONFIRMED" : "GITHUB_APP_FLOW_IN_PROGRESS");
                return this.redirect(current, "installed");
            }
            await this.installConnection(flow, installationId);
            await this.completeCallbackTicket(flow.id, ticket.id, "READY");
            const current = await this.onboarding.flows.findOneOrFail(flow.id);
            await this.audit(flow.createdBy, "github-app-installed", { flowId: flow.id, connectionId: current.connectionId, installationId });
            return this.redirect(current, "installed");
        } catch (error) {
            if (ticket && claimedNew && error instanceof ConflictException && !["GITHUB_APP_FLOW_UNCONFIRMED", "GITHUB_APP_FLOW_IN_PROGRESS",
                "GITHUB_APP_INSTALLATION_CHANGED"].includes(error.message)) await this.onboarding.releaseTicket(ticket.id);
            if (error instanceof OnboardingError && ["RATE_LIMITED", "SETUP_RATE_LIMITED"].includes(error.code)) {
                if (ticket && claimedNew) await this.onboarding.releaseTicket(ticket.id);
                throw error;
            }
            this.throwDomain(error);
        }
    }

    async recover(actor: RepositoryActor, connectionId: string, operators?: string[]): Promise<RepositoryConnectionEntity> {
        this.assertAdmin(actor);
        const detail = await this.details.findOne({ connectionId });
        if (!detail?.appId || !detail.installationId || !detail.privateKeyRef) throw new ConflictException("GITHUB_APP_REVOKED");
        const owner = { id: detail.id, connectionId, resourceType: "repository" as const, providerKind: "github" as const,
            strategy: "github-app-manifest" };
        const flow = await this.onboarding.flows.findOne(owner);
        if (isGitHubAppArchived(flow)) throw new GoneException("GITHUB_APP_ARCHIVED");
        if (!flow || !["READY", "REVOKED", "DISABLED"].includes(flow.state)) throw new ForbiddenException("GITHUB_APP_REVOKED");

        const binding = { id: connectionId, provider: "github" as const, authMode: "github-app" as const,
            instanceId: flow.instanceId, identityId: detail.installationId, credentialRef: detail.privateKeyRef };
        const connection = await this.connections.findOne(binding);
        if (!connection) throw new ConflictException("GITHUB_APP_CONNECTION_CONFLICT");

        const reverify = flow.state !== "READY" || isRepositoryConnectionRevoked(connection.lastCheckCode);
        if (reverify) {
            try {
                const privateKey = await this.resolveSecret(detail.id, "private-key", detail.privateKeyRef);
                const installation = await this.client.inspect(this.githubOptions, { appId: detail.appId, privateKey, installationId: detail.installationId });
                this.assertInstallation(flow, installation, detail.installationId);
                if (installation.appId !== detail.appId) throw new ForbiddenException("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
            } catch (error) {
                if (error instanceof OnboardingError) throw new ConflictException(error.code);
                throw error;
            }
        }
        // Recheck the requester after remote verification, which can outlive the role granted at entry.
        const current = await this.auth.validateUser({ id: actor.id });
        if (!current || current.mustChangePassword) throw new ForbiddenException("REPO_CONNECTION_ADMIN_REQUIRED");
        this.assertAdmin(current);

        return databaseTransaction(this.connections.manager, async manager => {
            const flows = manager.getRepository(OnboardingFlowEntity);
            // Claim the flow before the connection, as revocation does. Only a successful supplier
            // recheck invalidates an in-flight observation. A configuration-only enable keeps its revision.
            const expected = { ...owner, instanceId: flow.instanceId, state: flow.state, revision: flow.revision };
            const currentFlow = await flows.findOne({ where: expected, ...deploymentWriteLock(manager) });
            if (!currentFlow) throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
            if (reverify) await flows.update(flow.id, { revision: flow.revision + 1, state: "READY", failureCode: null,
                retryable: false, resumeState: null, unconfirmedAction: null });

            const installationOwner = { id: detail.id, connectionId, appId: detail.appId, installationId: detail.installationId,
                privateKeyRef: detail.privateKeyRef };
            if (!await manager.getRepository(GitHubAppFlowEntity).findOne(installationOwner))
                throw new ConflictException("GITHUB_APP_CONNECTION_CONFLICT");

            const connections = manager.getRepository(RepositoryConnectionEntity);
            const check = { ...binding, enabled: connection.enabled, lastCheckCode: connection.lastCheckCode ?? IsNull() };
            const observed = await connections.findOne({ where: check, ...deploymentWriteLock(manager) });
            if (!observed || observed.lastCheckedAt?.getTime() !== connection.lastCheckedAt?.getTime())
                throw new ConflictException("GITHUB_APP_CONNECTION_CONFLICT");
            const saved = await connections.update(check,
                { enabled: true, ...(operators === undefined ? {} : { operators }),
                    ...(reverify ? { lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED" } : {}) });
            if (!saved.affected) throw new ConflictException("GITHUB_APP_CONNECTION_CONFLICT");
            return connections.findOneOrFail(connectionId);
        });
    }

    async webhook(flowId: string, body: Buffer, headers: Record<string, unknown>, request?: CallbackRequest) {
        return request && this.callbacks ? this.callbacks.run(request, "github-webhook", context => this.handleWebhook(flowId, body, headers, context))
            : this.handleWebhook(flowId, body, headers, unmeteredCallback);
    }

    private async handleWebhook(flowId: string, body: Buffer, headers: Record<string, unknown>, context: CallbackWork) {
        if (!/^[a-f0-9-]{36}$/.test(flowId) || !Buffer.isBuffer(body)) throw new BadRequestException("GITHUB_WEBHOOK_INVALID");
        const detail = await this.details.findOne(flowId);
        if (!detail?.webhookSecretRef) throw new NotFoundException("GITHUB_APP_FLOW_NOT_FOUND");
        const secret = await this.resolveSecret(detail.id, "webhook-secret", detail.webhookSecretRef);
        const signature = typeof headers["x-hub-signature-256"] === "string" ? headers["x-hub-signature-256"] : undefined;
        if (!verifyGithubSignature(body.toString("utf8"), signature, secret)) throw new UnauthorizedException("GITHUB_WEBHOOK_SIGNATURE_INVALID");
        let payload: any;
        try { payload = JSON.parse(body.toString("utf8")); } catch { throw new BadRequestException("GITHUB_WEBHOOK_INVALID"); }
        const event = typeof headers["x-github-event"] === "string" ? headers["x-github-event"] : "";
        const flowEntity = await this.onboarding.flows.findOneOrFail(flowId);
        await context.observe(undefined, flowEntity);
        if (event === "ping") return { accepted: true, automaticDeployment: false };
        if (String(payload?.installation?.id ?? "") !== detail.installationId) throw new ForbiddenException("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        if (event === "installation" && ["deleted", "suspend"].includes(payload?.action)) {
            await context.admit();
            const flow = await databaseTransaction(this.connections.manager, async manager => {
                const revoked = await this.onboarding.revoke(flowId, manager);
                if (revoked.connectionId) await manager.getRepository(RepositoryConnectionEntity).update(revoked.connectionId, {
                    enabled: false, lastCheckedAt: new Date(), lastCheckCode: "GITHUB_APP_REVOKED",
                });
                return revoked;
            });
            await this.audit(flowEntity.createdBy, "github-app-revoked", { flowId: flow.flowId, action: payload.action });
        } else if (event === "installation" && payload?.action === "unsuspend") {
            await context.admit();
            await this.onboarding.flows.update(flowId, { failureCode: "GITHUB_APP_ENABLE_REQUIRED" });
        }
        return { accepted: true, automaticDeployment: false };
    }

    async requireReady(connectionId: string): Promise<GitHubAppFlowEntity> {
        const detail = await this.details.findOne({ connectionId });
        if (!detail?.appId || !detail.installationId || !detail.privateKeyRef) throw new ForbiddenException("GITHUB_APP_REVOKED");
        const flow = await this.onboarding.flows.findOne(detail.id);
        if (!flow || isGitHubAppArchived(flow) || flow.state !== "READY") throw new ForbiddenException("GITHUB_APP_REVOKED");
        return detail;
    }

    private async convertCredentials(flow: OnboardingFlowEntity, detail: GitHubAppFlowEntity, code: string): Promise<GitHubAppManifestCredentials> {
        const actor = { actorId: flow.createdBy, clientId: flow.clientId };
        let credentials: GitHubAppManifestCredentials;
        let current = await this.onboarding.advance({ ...actor, flowId: flow.id, commandId: randomUUID(), expectedRevision: flow.revision,
            action: "credential-stored" }, {
            supportsSnapshot: value => value.flowVersion === 1,
            execute: async () => {
                try { credentials = await this.client.convert(this.githubOptions, code); }
                catch (error) {
                    if (error instanceof RepositoryProviderError && (error.status === undefined || error.status < 500)
                        && (manifestRejections.has(error.code) || error.code === "RATE_LIMITED"))
                        throw this.adapterError(error, "GITHUB_APP_CONVERSION_FAILED");
                    throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
                }
                const suffix = keySuffix(flow.id);
                const privateKeyRef = `github-apps/PRIVATE_${suffix}`;
                const webhookSecretRef = `github-apps/WEBHOOK_${suffix}`;
                const clientSecretRef = `github-apps/CLIENT_SECRET_${suffix}`;
                return { remoteIdentity: { appId: credentials.appId }, expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
                    persist: async manager => {
                        try {
                            if (flow.options.webhookEnabled && !credentials.webhookSecret) throw new Error("GITHUB_APP_WEBHOOK_SECRET_MISSING");
                            const caller = `github-app:${flow.id}`;
                            await this.secretEnrollment.store({ flowId: flow.id, kind: "private-key", secretRef: privateKeyRef,
                                value: credentials.privateKey, caller, ownerType: "github-app", transaction: manager });
                            if (credentials.webhookSecret)
                                await this.secretEnrollment.store({ flowId: flow.id, kind: "webhook-secret", secretRef: webhookSecretRef,
                                    value: credentials.webhookSecret, caller, ownerType: "github-app", transaction: manager });
                            await this.secretEnrollment.store({ flowId: flow.id, kind: "client-secret", secretRef: clientSecretRef,
                                value: credentials.clientSecret, caller, ownerType: "github-app", transaction: manager });
                            const updated = await manager.getRepository(GitHubAppFlowEntity).update(flow.id, { appId: credentials.appId, appSlug: credentials.slug,
                                clientId: credentials.clientId, privateKeyRef, webhookSecretRef: credentials.webhookSecret ? webhookSecretRef : null,
                                clientSecretRef, convertedAt: new Date() });
                            if (!updated.affected) throw new Error("GITHUB_APP_FLOW_NOT_FOUND");
                            return {};
                        } catch { throw new OnboardingError("GITHUB_APP_CREDENTIAL_SAVE_FAILED", { unconfirmed: true }); }
                    },
                };
            },
        });
        if (current.state === "FAILED") {
            if (current.failureCode === "RATE_LIMITED") throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: current.retryAfter });
            throw new ConflictException(current.failureCode);
        }
        current = await this.onboarding.advance({ ...actor, flowId: flow.id, commandId: randomUUID(), expectedRevision: current.revision,
            action: "begin-installation" }, noopAdapter());
        if (current.state === "FAILED") {
            if (current.failureCode === "RATE_LIMITED") throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: current.retryAfter });
            throw new ConflictException(current.failureCode);
        }
        return credentials!;
    }

    private async installConnection(flow: OnboardingFlowEntity, installationId: string): Promise<void> {
        const detail = await this.details.findOneOrFail(flow.id);
        if (!detail.appId || !detail.privateKeyRef) throw new ConflictException("GITHUB_APP_NOT_CREATED");
        if (flow.state === "READY") {
            if (detail.installationId !== installationId) throw new ConflictException("GITHUB_APP_INSTALLATION_CHANGED");
            return;
        }
        const actor = { actorId: flow.createdBy, clientId: flow.clientId };
        const advance = (revision: number, action: Parameters<OnboardingFlowService["advance"]>[0]["action"], adapter = noopAdapter()) =>
            this.onboarding.advance({ ...actor, flowId: flow.id, commandId: randomUUID(), expectedRevision: revision, action }, adapter);
        const inspect = async () => {
            try {
                const privateKey = await this.resolveSecret(detail.id, "private-key", detail.privateKeyRef!);
                const installation = await this.client.inspect(this.githubOptions, { appId: detail.appId!, privateKey, installationId });
                if (installation.appId !== detail.appId ||
                    flow.remoteIdentity?.namespaceId && installation.account.id !== flow.remoteIdentity.namespaceId)
                    throw new ForbiddenException("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
                this.assertInstallation(flow, installation, installationId);
                return installation;
            } catch (error) {
                if (error instanceof RepositoryProviderError && error.code === "NOT_ACCESSIBLE")
                    throw new OnboardingError("GITHUB_APP_INSTALLATION_INVALID", { retryable: true });
                throw this.adapterError(error, "GITHUB_APP_INSTALLATION_FAILED", true);
            }
        };
        const resumeState = flow.state === "FAILED" && flow.retryable ? flow.resumeState : flow.state;
        if (flow.remoteIdentity?.installationId && flow.remoteIdentity.installationId !== installationId)
            throw new ConflictException("GITHUB_APP_INSTALLATION_CHANGED");
        let current = this.onboarding.view(flow);
        if (resumeState === "CREDENTIAL_STORED") current = await advance(current.revision, "begin-installation");
        if (["CREDENTIAL_STORED", "WAITING_EXTERNAL_AUTHORIZATION"].includes(resumeState)) {
            current = await advance(current.revision, "installation-verified", {
                supportsSnapshot: value => value.flowVersion === 1,
                execute: async () => {
                    const installation = await inspect();
                    return { remoteIdentity: { appId: detail.appId, installationId, namespaceId: installation.account.id, namespacePath: installation.account.path },
                        capabilities: { apiVersion: installation.apiVersion ?? GITHUB_API_VERSION, organization: true,
                            contentsRead: true, administrationWrite: true } };
                },
            });
            this.assertInstallationProgress(current);
        } else if (resumeState === "IDENTITY_VERIFIED" || resumeState === "SCOPE_CONFIGURED") await inspect();
        else throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");

        if (resumeState !== "SCOPE_CONFIGURED") {
            current = await advance(current.revision, "configure");
            this.assertInstallationProgress(current);
        }
        const namespaceId = current.remoteIdentity?.namespaceId;
        const namespacePath = current.remoteIdentity?.namespacePath;
        current = await this.onboarding.advance({ ...actor, flowId: flow.id, commandId: randomUUID(), expectedRevision: current.revision,
            action: "complete" }, {
            supportsSnapshot: value => value.flowVersion === 1,
            execute: async () => ({ persist: async manager => {
                if (typeof namespaceId !== "string" || typeof namespacePath !== "string") throw new OnboardingError("SETUP_SCOPE_INVALID");
                const connectionId = randomUUID();
                const options = flow.options as any;
                const connection = this.connections.create({ id: connectionId, name: options.name, provider: "github", baseUrl: "https://github.com",
                    instanceKey: digest(`github\nhttps://github.com\n${installationId}`), instanceId: flow.instanceId, authMode: "github-app",
                    credentialRef: detail.privateKeyRef, namespaces: [{ id: namespaceId,
                        instanceId: flow.instanceId, path: namespacePath, kind: "organization", parentId: null, depth: 0 }],
                    operators: options.operatorIds, identityId: installationId, identityName: options.organization, enabled: true,
                    lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED", createdBy: flow.createdBy });
                try {
                    await manager.getRepository(RepositoryConnectionEntity).insert(connection);
                    const updated = await manager.getRepository(GitHubAppFlowEntity).update({ id: detail.id, connectionId: IsNull() },
                        { installationId, connectionId, installedAt: new Date() });
                    if (!updated.affected) throw new OnboardingError("GITHUB_APP_CONNECTION_CONFLICT");
                } catch (error) {
                    if (unique(error)) throw new OnboardingError("GITHUB_APP_CONNECTION_CONFLICT");
                    throw error;
                }
                return { connectionId };
            } }),
        });
        this.assertInstallationProgress(current);
    }

    private assertInstallationProgress(current: OnboardingFlowView) {
        if (current.state !== "FAILED") return;
        if (current.failureCode === "RATE_LIMITED") throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: current.retryAfter });
        throw new ConflictException(current.failureCode);
    }

    private assertInstallation(flow: OnboardingFlowEntity, installation: GitHubAppInstallation, expectedInstallationId?: string): void {
        const organization = String((flow.options as any).organization);
        const expectedApp = flow.remoteIdentity?.appId;
        assertSupportedGitHubApiVersion(installation);
        if (installation.id !== String(expectedInstallationId ?? flow.remoteIdentity?.installationId ?? installation.id) || expectedApp && installation.appId !== expectedApp ||
            installation.suspended || installation.account.type !== "Organization" || installation.account.path.toLowerCase() !== organization.toLowerCase())
            throw new ForbiddenException("GITHUB_APP_INSTALLATION_SCOPE_MISMATCH");
        if (installation.permissions.contents !== "read" || installation.permissions.administration !== "write")
            throw new ForbiddenException("GITHUB_APP_PERMISSIONS_INSUFFICIENT");
    }

    private resolveSecret(flowId: string, kind: "private-key" | "webhook-secret", secretRef: string): Promise<string> {
        return this.secretEnrollment.resolve({ flowId, kind, secretRef, caller: `github-app:${flowId}` });
    }

    private async view(flow: OnboardingFlowEntity, existing?: GitHubAppFlowEntity, actor?: RepositoryActor) {
        const detail = existing ?? await this.details.findOneOrFail(flow.id);
        const options = flow.options as any;
        const connection = detail.connectionId ? await this.connections.findOne(detail.connectionId) : undefined;
        const expired = !["READY", "REVOKED", "DISABLED", "EXPIRED"].includes(flow.state) && flow.expiresAt <= new Date();
        const state = flow.failureCode === "GITHUB_APP_FLOW_CANCELLED" ? "cancelled" : expired ? "expired"
            : flow.state === "REVOKED" || connection && isRepositoryConnectionRevoked(connection.lastCheckCode) ? "revoked"
            : flow.state === "DISABLED" || connection?.enabled === false ? "disabled" : flow.state === "READY" ? "installed"
            : flow.state === "EXPIRED" ? "expired" : (flow.state === "FAILED" && !flow.retryable) || flow.unconfirmedAction && flow.failureCode ? "unconfirmed"
            : flow.unconfirmedAction === "credential-stored" ? "converting"
            : flow.unconfirmedAction === "installation-verified" ? "installing" : detail.appId ? "created" : "creating";
        return { id: flow.id, name: options.name, organization: options.organization, state, appId: detail.appId, appSlug: detail.appSlug,
            installationId: detail.installationId, connectionId: detail.connectionId, webhookMode: options.webhookEnabled ? "webhook" : "manual",
            lastError: expired ? "GITHUB_APP_FLOW_EXPIRED" : flow.failureCode,
            expiresAt: flow.expiresAt, createdAt: detail.createdAt,
            checkedAt: connection?.lastCheckedAt ?? null, configuredAt: detail.installedAt,
            managementUrl: detail.installationId && NUMERIC_ID.test(detail.installationId) && ORGANIZATION.test(String(options.organization))
                ? `https://github.com/organizations/${encodeURIComponent(String(options.organization))}/settings/installations/${detail.installationId}` : null,
            canManage: !!actor && flow.createdBy === actor.id && flow.clientId === `admin:${actor.id}`,
            installUrl: state === "created" && detail.appSlug ? `https://github.com/apps/${encodeURIComponent(detail.appSlug)}/installations/new` : null };
    }

    private redirect(flow: OnboardingFlowEntity, state: string) {
        return `${(flow.context as any).adminOrigin}/repositories?githubFlow=${encodeURIComponent(flow.id)}&githubState=${encodeURIComponent(state)}`;
    }
    private adapterError(error: unknown, fallback: string, retryable = false): OnboardingError {
        if (error instanceof OnboardingError) return error;
        if (error instanceof RepositoryProviderError) return new OnboardingError(error.code, { retryable: ["RATE_LIMITED", "REMOTE_UNAVAILABLE"].includes(error.code), retryAfter: error.retryAfter });
        if (error instanceof ForbiddenException || error instanceof ConflictException) return new OnboardingError(error.message, { retryable });
        return new OnboardingError(error instanceof Error && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.message) ? error.message : fallback, { retryable });
    }
    private throwDomain(error: unknown): never {
        if (error instanceof OnboardingError) {
            if (error.code === "SETUP_FLOW_EXPIRED") throw new GoneException("GITHUB_APP_FLOW_EXPIRED");
            if (error.code === "SETUP_CALLBACK_INVALID") throw new BadRequestException("GITHUB_APP_STATE_INVALID");
            if (error.code === "SETUP_OUTCOME_UNCONFIRMED") throw new ConflictException("GITHUB_APP_FLOW_UNCONFIRMED");
            if (error.code === "SETUP_COMMAND_IN_PROGRESS") throw new ConflictException("GITHUB_APP_FLOW_IN_PROGRESS");
            if (error.code === "SETUP_STATE_CONFLICT") throw new ConflictException("GITHUB_APP_FLOW_STATE_INVALID");
            throw new ConflictException(error.code);
        }
        throw error;
    }
    private assertAdmin(actor: RepositoryActor) { if (actor.type !== UserType.SUPER_ADMIN) throw new ForbiddenException("REPO_CONNECTION_ADMIN_REQUIRED"); }
    private audit(actorId: string, action: string, data: Record<string, unknown>) {
        return this.logs.createLog({ module: "managed-repository", action, description: action, userId: actorId, afterData: data })
            .catch(() => console.warn("GitHub App audit unavailable"));
    }
}

function noopAdapter(): OnboardingAdapter {
    return { supportsSnapshot: flow => flow.flowVersion === 1, execute: async () => ({}) };
}
