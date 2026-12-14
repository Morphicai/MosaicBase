import { onboardingOrigins } from "../deploy/onboarding/onboarding-origins";
import { retryAfterSeconds } from "@mosaic-base/repository-provider";
import { SetupInvocation, setupFlowMetadata } from "../deploy/onboarding/onboarding-audit";
import { OnboardingRateLimitService, setupEndpointKey } from "../deploy/onboarding/onboarding-rate-limit.service";
import { HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { matches } from "@mosaic-base/permission";
import { UserType } from "../../shared/enums/user.enum";
import { OnboardingAction, OnboardingActorClient, OnboardingError, OnboardingFlowService, OnboardingFlowView,
    OnboardingSelection, RepositoryBinder } from "../deploy/onboarding/onboarding-flow.service";
import { OnboardingFlowEntity } from "../deploy/onboarding/onboarding.entity";
import { DeploymentTargetOnboardingAdapter } from "../deploy/onboarding/deployment-target-onboarding.adapter";
import { projectTargetCapabilities } from "../deploy/contract/supplier-contract";
import { SecretEnrollmentService } from "../deploy/onboarding/secret-enrollment.service";
import { RemoteEndpointPolicyError } from "../deploy/onboarding/remote-endpoint-policy";
import { TokenRepositoryOnboardingAdapter } from "../deploy/onboarding/token-repository-onboarding.adapter";
import { GitHubAppsService } from "../deploy/repositories/github-app.service";
import { RepositoryConnectionEntity } from "../deploy/repositories/storage.entity";
import { ManagedRepositoriesService, RepositoryActor, repositoryHandoff } from "../deploy/repositories/managed-repositories.service";
import { catalogRevision, RepositoryOnboardingCatalog } from "../deploy/repositories/repository-onboarding.catalog";
import { BOOTSTRAP_SCOPES, DEPLOY_SCOPES, OAuthService } from "../oauth/oauth.service";
import { PermService } from "../perm/perm.service";
import { setupFailureCode } from "./mcp-errors";
import { RepositoryManagementMcpService } from "./repository-management-mcp.service";

const [bootstrap] = BOOTSTRAP_SCOPES;
const [deployRead, deployWrite] = DEPLOY_SCOPES;
const missing = "SETUP_RESOURCE_NOT_FOUND";

@Injectable()
export class DeploymentOnboardingMcpService {
    constructor(
        private readonly catalog: RepositoryOnboardingCatalog,
        private readonly flows: OnboardingFlowService,
        private readonly repositories: ManagedRepositoriesService,
        private readonly enrollment: SecretEnrollmentService,
        private readonly token: TokenRepositoryOnboardingAdapter,
        private readonly github: GitHubAppsService,
        private readonly permissions: PermService,
        private readonly config: ConfigService,
        private readonly oauth: OAuthService,
        private readonly target: DeploymentTargetOnboardingAdapter,
        private readonly limits: OnboardingRateLimitService,
        private readonly management: RepositoryManagementMcpService,
    ) {}

    async execute(name: string, params: Record<string, unknown>, actor: RepositoryActor, clientId: string, scopes: readonly string[], invocation?: SetupInvocation) {
        const held = await this.permissions.findUserPermissionCodes(actor.id, actor.type ?? UserType.ORDINARY_USER);
        const allows = (permission: string) => scopes.includes(permission) && held.some(code => matches(code, permission));
        const admin = actor.type === UserType.SUPER_ADMIN && allows(bootstrap);
        const write = allows(deployWrite);
        const read = allows(deployRead);
        const identity = { actorId: actor.id, clientId };
        const connectionId = String(params.connectionId);
        const commandId = String(params.commandId);
        const page = Number(params.page ?? 1);
        const discovery = (connection: RepositoryConnectionEntity) => {
            if (invocation) Object.assign(invocation.metadata, { resourceType: "repository", providerKind: connection.provider,
                instanceId: connection.instanceId, connectionId: connection.id, namespaceId: params.namespaceId });
            return this.limits.consume("discovery", { actor: actor.id, client: clientId, instance: connection.instanceKey });
        };
        try {
            switch (name) {
                case "deploy_get_setup_catalog":
                    if (!read && !allows(bootstrap)) denied();
                    return this.catalog.get();
                case "deploy_list_repository_connections":
                    if (!read && !admin) denied();
                    return this.repositories.setupConnections(actor);
                case "deploy_list_repository_namespaces":
                    if (!read && !admin) denied();
                    return await this.repositories.setupNamespaces(actor, connectionId, page, discovery);
                case "deploy_discover_repositories":
                    if (!read && !admin) denied();
                    return await this.repositories.setupDiscover(actor, connectionId, String(params.namespaceId), page, discovery);
                case "deploy_start_setup":
                    if (!admin) denied();
                    return this.flowDto(await this.flows.start({ ...identity, commandId, flowVersion: Number(params.flowVersion),
                        catalogRevision: String(params.catalogRevision), resource: params.resource as OnboardingSelection }, this.catalog.get(), undefined,
                        (manager, flow) => this.limits.consume("setup", this.flowBudget(flow), manager)));
                case "deploy_get_setup": {
                    if (!admin) denied();
                    let handoff: ReturnType<typeof repositoryHandoff> | undefined;
                    const lookup: Parameters<OnboardingFlowService["get"]>[0] = params.flowId
                        ? { ...identity, flowId: String(params.flowId) } : { ...identity, commandId };
                    const result = await this.flows.get(lookup, async context => {
                        if (context.operation !== "bind") return;
                        const { connectionId, remoteId, expectedNamespaceId, repositoryId } = context;
                        const { connection } = await this.repositories.setupScope(actor, connectionId!, expectedNamespaceId!);
                        if (invocation) Object.assign(invocation.metadata, { action: "bind", namespaceId: expectedNamespaceId });
                        if (repositoryId) {
                            await discovery(connection);
                            if (invocation) invocation.metadata.namespaceId = expectedNamespaceId;
                            const verified = await this.repositories.resolveSetupRepository(actor, connectionId!, remoteId!, expectedNamespaceId!, false);
                            if (await this.repositories.verifySetupBinding(verified, repositoryId))
                                handoff = repositoryHandoff(verified.connection, verified.remote);
                        }
                    });
                    if (!result.flowId) return this.bindDto(result, handoff);
                    return await this.setupView(result as OnboardingFlowView, identity, invocation);
                }
                case "deploy_advance_setup": {
                    if (!admin) denied();
                    const action = params.action as OnboardingAction;
                    const input = params.input as Record<string, unknown> | undefined;
                    const result = await this.flows.advance({ ...identity, flowId: String(params.flowId), commandId,
                        expectedRevision: Number(params.expectedRevision), action, input }, {
                        supportsSnapshot: flow => this.supportsSnapshot(flow),
                        execute: (step, flow, options) => this.advance(step, flow, options),
                        onCommitted: (step, view) => this.target.audit(actor.id, step, view),
                    }, async () => {
                        const flow = await this.flows.flows.findOne({ id: String(params.flowId), createdBy: actor.id, clientId });
                        if (!flow) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
                        if (invocation) Object.assign(invocation.metadata, setupFlowMetadata(flow), { action });
                        this.assertAction(flow, action, input);
                    }, (manager, flow) => this.limits.consume("setup", this.flowBudget(flow), manager));
                    if (invocation) Object.assign(invocation.metadata, { toState: result.state, revision: result.revision });
                    const failure = result.failureCode && setupFailureCode(result.failureCode);
                    if (failure === "SETUP_RATE_LIMITED" || failure === "MCP_INTERNAL_ERROR")
                        throw new OnboardingError(failure, { retryable: result.retryable, retryAfter: result.retryAfter,
                            flowId: result.flowId, revision: result.revision, state: result.state });
                    return await this.setupView(result, identity, invocation);
                }
                // Management of ready connections and repositories keeps its own command records and permission split.
                case "deploy_get_repository_connection":
                case "deploy_manage_repository_connection":
                case "deploy_manage_repository":
                    return await this.management.execute(name, params, actor, clientId, scopes, invocation);
                case "deploy_bind_repository":
                    if (!admin && !write) denied();
                    return await this.bind(identity, actor, commandId, connectionId, String(params.remoteId), String(params.expectedNamespaceId), !admin, invocation);
                default: throw new Error("tool_not_found");
            }
        } catch (error) {
            throw this.publicError(error);
        }
    }

    private flowBudget(flow: OnboardingFlowEntity) {
        return { actor: flow.createdBy, client: flow.clientId, flow: flow.id,
            instance: setupEndpointKey(flow.providerKind ?? flow.driverKey!, String(flow.options.baseUrl)) };
    }

    private async advance(action: OnboardingAction, flow: OnboardingFlowEntity, input: Record<string, unknown>) {
        if (flow.providerKind === "github") return this.github.setupAdapter(() => this.origins()).execute(action, flow, input);
        if (action === "external-authorization") {
            this.origins();
            return {};
        }
        if (flow.resourceType === "target") return this.target.execute(action, flow);
        return this.token.execute(action, flow, input);
    }

    private assertAction(flow: OnboardingFlowEntity, action: OnboardingAction, input?: Record<string, unknown>) {
        const allowed = flow.resourceType === "target" ? ["external-authorization", "verify", "configure", "finalize", "probe", "enable"]
            : flow.providerKind === "github" ? ["external-authorization", "begin-installation"]
            : ["external-authorization", "verify", "configure", "complete"];
        if (!allowed.includes(action)) throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
        if (action === "configure" && flow.resourceType === "target" && Object.keys(input ?? {}).length)
            throw new OnboardingError("SETUP_INPUT_INVALID");
        if (action === "configure" && flow.resourceType === "repository") {
            const selected = input?.namespaces as { kind: string }[] | undefined;
            const capabilities = flow.descriptorSnapshot.capabilities as { namespaceKinds?: string[] } | undefined;
            if (!selected?.length) throw new OnboardingError("SETUP_INPUT_INVALID");
            if (capabilities?.namespaceKinds && selected.some(namespace => !capabilities.namespaceKinds!.includes(namespace.kind)))
                throw new OnboardingError("SETUP_SCOPE_INVALID");
        }
    }

    private supportsSnapshot(flow: OnboardingFlowEntity) {
        const catalog = this.catalog.get();
        const descriptor = flow.resourceType === "target" ? catalog.targetDrivers.find(row => row.driverKey === flow.driverKey)
            : catalog.providers.find(row => row.kind === flow.providerKind);
        const snapshot = flow.descriptorSnapshot;
        return Boolean(descriptor && descriptor.strategy === flow.strategy && snapshot.strategy === flow.strategy
            && snapshot.optionsSchema && catalogRevision(snapshot.optionsSchema) === catalogRevision(descriptor.optionsSchema)
            && (flow.resourceType === "target" ? snapshot.driverKey === flow.driverKey : snapshot.kind === flow.providerKind));
    }

    private async setupView(result: OnboardingFlowView, identity: OnboardingActorClient, invocation?: SetupInvocation) {
        const flow = await this.flows.flows.findOne({ id: result.flowId, createdBy: identity.actorId, clientId: identity.clientId });
        if (!flow) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
        if (invocation) {
            const { fromState, ...metadata } = setupFlowMetadata(flow);
            Object.assign(invocation.metadata, metadata, { toState: result.state, revision: result.revision });
        }
        const credentials = await this.enrollment.receipts(flow.id);
        let browserAction;
        if (result.revision === flow.revision && flow.state === "WAITING_EXTERNAL_AUTHORIZATION" && !flow.unconfirmedAction && flow.expiresAt > new Date()) {
            const origin = invocation && { requestId: invocation.requestId, grantId: invocation.grantId };
            if (!flow.remoteIdentity?.appId) await this.limits.consume("ticket", this.flowBudget(flow));
            if (flow.providerKind === "github") {
                const action = await this.github.setupBrowserAction(flow, origin);
                // App creation becomes one openable link: Admin hosts the auto-submitting page for the existing create ticket.
                browserAction = action?.kind === "github-manifest"
                    ? { kind: action.kind, method: "GET", expiresAt: action.expiresAt, manifest: action.manifest,
                        url: `${this.origins().returnOrigin}/api/deploy/onboarding/github-manifest/${encodeURIComponent(action.state)}` }
                    : action;
            }
            else {
                const { returnOrigin } = this.origins();
                const { enrollmentUrl, expiresAt } = await this.enrollment.issue(identity.actorId, flow.id,
                    { coreOrigin: returnOrigin, returnUrl: returnOrigin + "/repositories", throughAdmin: true, origin });
                browserAction = { kind: "credential-enrollment", method: "GET", url: enrollmentUrl, expiresAt };
            }
        }
        return { ...this.flowDto(result), credentials: credentials.map(({ kind, secretRef, state, storedAt }) => ({ kind, secretRef, state, storedAt })),
            ...(browserAction ? { browserAction } : {}) };
    }

    private flowDto(flow: OnboardingFlowView) {
        const { flowId, resourceType, providerKind, driverKey, strategy, instanceId, flowVersion, catalogRevision,
            revision, state, retryable, connectionId, targetId, nextActions, expiresAt } = flow;
        const failureCode = flow.failureCode && (setupFailureCode(flow.failureCode) ?? "MCP_INTERNAL_ERROR");
        const publicActions = nextActions.map(action => action === "credential-stored" ? "browser:enroll-credential"
            : action === "installation-verified" ? "browser:install-github-app" : action);
        return { flowId, resourceType, providerKind, driverKey, strategy, instanceId, flowVersion, catalogRevision,
            revision, state, retryable, connectionId, targetId, nextActions: publicActions, expiresAt, failureCode,
            ...(flow.retryAfter !== undefined ? { retryAfter: retryAfterSeconds(flow.retryAfter) } : {}),
            ...(resourceType === "target" ? { capabilities: flow.capabilities ? projectTargetCapabilities(flow.capabilities) : null,
                targetProbedAt: flow.targetProbedAt } : {}) };
    }

    private async bind(identity: OnboardingActorClient, actor: RepositoryActor, commandId: string, connectionId: string,
        remoteId: string, expectedNamespaceId: string, operatorOnly: boolean, invocation?: SetupInvocation) {
        const { connection } = await this.repositories.setupScope(actor, connectionId, expectedNamespaceId, operatorOnly);
        if (invocation) Object.assign(invocation.metadata, { resourceType: "repository", action: "bind", providerKind: connection.provider,
            instanceId: connection.instanceId, connectionId, namespaceId: expectedNamespaceId });
        const budget = { actor: identity.actorId, client: identity.clientId, instance: connection.instanceKey };
        let verified: Awaited<ReturnType<ManagedRepositoriesService["resolveSetupRepository"]>> | undefined;
        const prepare = async () => {
            try {
                verified = await this.repositories.resolveSetupRepository(actor, connectionId, remoteId, expectedNamespaceId, operatorOnly);
                if (verified.connection.instanceKey !== connection.instanceKey) throw new OnboardingError(missing);
                return verified;
            } catch (error) {
                throw this.publicError(error, true);
            }
        };
        let bound = false;
        const binder: RepositoryBinder = {
            atomicLocal: true,
            admit: manager => this.limits.consume("bind", budget, manager),
            prepare: async () => { if (!verified) await prepare(); },
            verify: async (id, newCommand) => {
                await this.limits.consume(newCommand ? "bind" : "discovery", budget);
                bound = await this.repositories.verifySetupBinding(await prepare(), id);
            },
            // Same identity / live-permission check as verify, but never charges: used when this bind() call has
            // already committed its single "bind" charge and a contested retry only needs to re-confirm the binding.
            verifyExisting: async id => { bound = await this.repositories.verifySetupBinding(await prepare(), id); },
            lockExisting: async (manager, id) => {
                if (!verified) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
                try { return bound = await this.repositories.lockSetupBinding(manager, actor, verified, id, operatorOnly); }
                catch (error) { throw this.publicError(error, true); }
            },
            bind: async (_input, manager) => {
                try {
                    if (!verified) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
                    const row = await this.repositories.bindSetupRepository(manager, actor, verified, operatorOnly);
                    bound = true;
                    return { repositoryId: row.id, instanceKey: row.instanceKey, remoteId: row.remoteId, connectionId: row.connectionId,
                        expectedNamespaceId: row.namespaceId };
                } catch (error) {
                    throw this.publicError(error, true);
                }
            },
        };
        const result = await this.flows.bind({ ...identity, commandId, connectionId, remoteId, expectedNamespaceId, instanceKey: connection.instanceKey }, binder);
        return this.bindDto(result, bound && verified && result.state === "created" ? repositoryHandoff(verified.connection, verified.remote) : undefined);
    }

    private bindDto(row: Record<string, unknown>, handoff?: ReturnType<typeof repositoryHandoff>) {
        const { state, receiptId, connectionId, remoteId, expectedNamespaceId, repositoryId } = row;
        const failureCode = typeof row.failureCode === "string" ? setupFailureCode(row.failureCode) ?? "MCP_INTERNAL_ERROR" : null;
        const retryAfter = retryAfterSeconds(row.retryAfter);
        return { state, receiptId, connectionId, remoteId, expectedNamespaceId, repositoryId, failureCode,
            ...(retryAfter !== undefined ? { retryAfter, retryable: true } : {}), ...handoff };
    }

    private publicError(error: unknown, bind = false): unknown {
        if (error instanceof OnboardingError) return error;
        if (error instanceof RemoteEndpointPolicyError) return new OnboardingError("SETUP_ENDPOINT_BLOCKED");
        if (error instanceof NotFoundException || error instanceof HttpException && ["NOT_ACCESSIBLE", "FORBIDDEN", "REPO_NAMESPACE_NOT_ALLOWED",
            "REPO_BOUND_BY_OTHER_CONNECTION"].includes(error.message)) return new OnboardingError(missing);
        if (error instanceof HttpException) {
            const code = setupFailureCode(error.message);
            if (code) {
                const response = error.getResponse();
                const retryAfter = code === "SETUP_RATE_LIMITED" && typeof response === "object"
                    ? retryAfterSeconds((response as Record<string, unknown>).retryAfter) : undefined;
                return new OnboardingError(code, { retryable: code === "SETUP_REMOTE_UNAVAILABLE" || code === "SETUP_RATE_LIMITED", retryAfter });
            }
            if (bind && error.getStatus() < 500) return new OnboardingError(missing);
        }
        return error;
    }

    private origins() {
        return onboardingOrigins(this.config, this.oauth.issuer);
    }
}

function denied(): never { throw new OnboardingError("SETUP_ACCESS_DENIED"); }
