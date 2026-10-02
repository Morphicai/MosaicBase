import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes, randomUUID } from "crypto";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { UserEntity, UserDeleted } from "../../user/user.entity";
import { UserStatus, UserType } from "../../../shared/enums/user.enum";
import { AuthStateStoreService } from "../auth-state-store.service";
import { AuthManagedDiscoveryService } from "./auth-managed-discovery.service";
import { SupabaseManagementAdapter } from "./supabase-management.adapter";
import { ProviderManagementError } from "@optimus/auth-provider-contract";
import { AuthProviderIntegrationEntity } from "./auth-provider-integration.entity";

const FLOW_TTL_SECONDS = 10 * 60;

interface SupabaseReconnectTarget {
    integrationId: string;
    integrationKey: string;
    projectRef: string;
    displayName: string;
}

interface SupabaseManagementFlow {
    [key: string]: unknown;
    actorId: string;
    providerKind: "supabase";
    redirectUri: string;
    codeVerifier: string;
    createdAt: string;
    stage: "authorize";
    browserBinding: string;
    expiresAt: string;
    reconnectTarget?: SupabaseReconnectTarget;
}

interface SupabaseProjectSelectionFlow {
    [key: string]: unknown;
    actorId: string;
    providerKind: "supabase";
    credential: { accessToken: string; refreshToken?: string; expiresAt?: string; scopes?: string[] };
    projects: SupabaseProjectSummary[];
    createdAt: string;
    stage: "select-project";
    expiresAt: string;
    reconnectTarget?: SupabaseReconnectTarget;
}

export interface SupabaseProjectSummary {
    ref: string;
    name: string;
    organizationId?: string;
    organizationSlug?: string;
    region?: string;
    status?: string;
}

@Injectable()
export class SupabaseManagementOAuthService {
    constructor(
        private readonly config: ConfigService,
        private readonly state: AuthStateStoreService,
        private readonly managed: AuthManagedDiscoveryService,
        private readonly adapter: SupabaseManagementAdapter,
        @InjectRepository(UserEntity) private readonly admins: Repository<UserEntity>,
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
    ) {}

    async begin(actorId: string, browserNonce: string, integrationKey?: string): Promise<{ flowId: string; authorizationUrl: string; expiresAt: string }> {
        await this.requireActor(actorId);
        const reconnectTarget = integrationKey === undefined ? undefined : await this.reconnectTarget(integrationKey);
        const redirectUri = this.redirectUri();
        const flowId = randomUUID();
        const codeVerifier = randomBytes(32).toString("base64url");
        const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
        const expiresAt = new Date(Date.now() + FLOW_TTL_SECONDS * 1000).toISOString();
        const payload: SupabaseManagementFlow = { actorId, providerKind: "supabase", redirectUri, codeVerifier,
            createdAt: new Date().toISOString(), stage: "authorize", browserBinding: browserBinding(browserNonce), expiresAt, reconnectTarget };
        const authorized = this.adapter.authorize({ redirectUri, state: flowId, codeChallenge, codeChallengeMethod: "S256" });
        if (!await this.state.putManagementFlow(flowId, payload, FLOW_TTL_SECONDS)) throw new BadRequestException("Unable to store Supabase OAuth state");
        return { flowId, authorizationUrl: authorized.authorizationUrl, expiresAt };
    }

    async complete(browserNonce: string, stateId: string, code: string): Promise<{ flowId: string; projects: SupabaseProjectSummary[]; expiresAt: string }> {
        if (!stateId || !code) throw new BadRequestException("Supabase OAuth callback is incomplete");
        const pending = await this.state.getManagementFlow<SupabaseManagementFlow>(stateId);
        if (!pending || pending.stage !== "authorize" || pending.providerKind !== "supabase" || pending.browserBinding !== browserBinding(browserNonce)) {
            throw new BadRequestException("Supabase OAuth browser state is missing or expired");
        }
        await this.requireActor(pending.actorId);
        if (pending.reconnectTarget) await this.assertReconnectTarget(pending.reconnectTarget);
        const flow = await this.state.consumeManagementFlow<SupabaseManagementFlow>(stateId);
        if (!flow || flow.stage !== "authorize" || flow.browserBinding !== pending.browserBinding) throw new BadRequestException("Supabase OAuth state is missing or expired");
        const token = await this.adapter.exchangeCallback({ code, state: stateId, redirectUri: flow.redirectUri, codeVerifier: flow.codeVerifier });
        const resources = await this.adapter.listResources!(token);
        const available = flow.reconnectTarget ? resources.filter(resource => resource.key === flow.reconnectTarget.projectRef) : resources;
        if (flow.reconnectTarget && !available.length) throw new ConflictException("Supabase source project is not authorized by the new grant");
        const projects = available.map(resource => ({ ref: resource.key, name: resource.displayName,
            ...(resource.scope.organizationId ? { organizationId: resource.scope.organizationId } : {}), ...resource.metadata }));
        const flowId = randomUUID();
        const expiresAt = new Date(Date.now() + FLOW_TTL_SECONDS * 1000).toISOString();
        const selection: SupabaseProjectSelectionFlow = { actorId: flow.actorId, providerKind: "supabase", credential: token, projects,
            createdAt: new Date().toISOString(), stage: "select-project", expiresAt, reconnectTarget: flow.reconnectTarget };
        if (!await this.state.putManagementFlow(flowId, selection, FLOW_TTL_SECONDS)) throw new BadRequestException("Unable to store Supabase OAuth result");
        return { flowId, projects, expiresAt };
    }

    async selectProject(input: { actorId: string; flowId: string; projectRef: string; displayName: string; realmKey?: string; isDefault?: boolean }): Promise<Record<string, unknown>> {
        await this.requireActor(input.actorId);
        const pending = await this.state.getManagementFlow<SupabaseProjectSelectionFlow>(input.flowId);
        if (!pending || pending.stage !== "select-project") throw new BadRequestException("Supabase project selection is missing or expired");
        if (pending.actorId !== input.actorId) throw new ConflictException("Supabase OAuth actor does not match");
        if (!pending.projects.some(item => item.ref === input.projectRef)) throw new NotFoundException("Supabase project is not included in the authorized project list");
        if (!input.displayName?.trim()) throw new BadRequestException("Supabase integration display name is required");
        if (pending.reconnectTarget) await this.assertReconnectTarget(pending.reconnectTarget);
        const flow = await this.state.consumeManagementFlow<SupabaseProjectSelectionFlow>(input.flowId);
        if (!flow || flow.stage !== "select-project" || flow.providerKind !== "supabase") throw new BadRequestException("Supabase project selection is missing or expired");
        if (flow.actorId !== input.actorId) throw new ConflictException("Supabase OAuth actor does not match");
        const project = flow.projects.find(item => item.ref === input.projectRef);
        if (!project) throw new NotFoundException("Supabase project is not included in the authorized project list");
        const integrationKey = flow.reconnectTarget?.integrationKey || `supabase-${project.ref}-${randomUUID().slice(0, 8)}`;
        const result = await this.managed.discover({
            providerKind: "supabase",
            integrationKey,
            displayName: input.displayName.trim(),
            ...(flow.reconnectTarget ? { requireExistingIntegrationId: flow.reconnectTarget.integrationId } : { publicConfig: this.projectConfig(project.ref) }),
            provisioningPayload: {
                projectRef: project.ref,
                accessToken: flow.credential.accessToken,
                ...(flow.credential.refreshToken ? { refreshToken: flow.credential.refreshToken } : {}),
                ...(flow.credential.expiresAt ? { expiresAt: flow.credential.expiresAt } : {}),
                ...(flow.credential.scopes?.length ? { scopes: flow.credential.scopes.join(" ") } : {}),
            },
            realmKey: input.realmKey,
            isDefault: input.isDefault,
            actorId: input.actorId,
        });
        if (result.integration?.credentialRef) return { ...result, runtimeCredential: "configured" };
        let runtimeSecret: Record<string, string> | null = null;
        let runtimeCredentialReason = "provider_management_unavailable";
        let runtimeCredentialRequiredScope: string | undefined;
        try {
            runtimeSecret = await this.adapter.prepareRuntimeCredential(flow.credential, { providerKind: "supabase", integrationKey,
                publicConfig: { projectRef: project.ref }, providerScope: { projectRef: project.ref } });
        } catch (error) { runtimeCredentialReason = error instanceof ProviderManagementError ? error.reasonCode : "provider_management_unavailable";
            runtimeCredentialRequiredScope = error instanceof ProviderManagementError ? error.requiredScope : undefined; }
        if (runtimeSecret && result.integration?.integrationKey) {
            await this.managed.configureIntegration(result.integration.integrationKey, { runtimeSecret }, input.actorId);
            return { ...result, runtimeCredential: "publishable-key-imported" };
        }
        return { ...result, runtimeCredential: "publishable-key-required", runtimeCredentialReason, runtimeCredentialRequiredScope };
    }

    async listProjects(actorId: string, flowId: string): Promise<{ flowId: string; projects: SupabaseProjectSummary[]; expiresAt: string; reconnectTarget?: SupabaseReconnectTarget }> {
        await this.requireActor(actorId);
        const flow = await this.state.getManagementFlow<SupabaseProjectSelectionFlow>(flowId);
        if (!flow || flow.stage !== "select-project" || flow.providerKind !== "supabase") throw new BadRequestException("Supabase project selection is missing or expired");
        if (flow.actorId !== actorId) throw new ConflictException("Supabase OAuth actor does not match");
        if (flow.reconnectTarget) await this.assertReconnectTarget(flow.reconnectTarget);
        return { flowId, projects: flow.projects, expiresAt: flow.expiresAt, reconnectTarget: flow.reconnectTarget };
    }

    private async reconnectTarget(integrationKey: string): Promise<SupabaseReconnectTarget> {
        if (typeof integrationKey !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(integrationKey)) throw new BadRequestException("Supabase source key is invalid");
        const row = await this.integrations.findOne({ where: { integrationKey } });
        if (!row) throw new NotFoundException("Supabase source no longer exists");
        if (row.providerKind !== "supabase") throw new ConflictException("OAuth reconnect requires a Supabase source");
        const projectRef = row.publicConfig?.projectRef;
        if (typeof projectRef !== "string" || !/^[a-z0-9]{20}$/.test(projectRef)) throw new ConflictException("Supabase source has no fixed project identity");
        return { integrationId: String(row.integrationId), integrationKey, projectRef, displayName: row.displayName };
    }

    private async assertReconnectTarget(target: SupabaseReconnectTarget): Promise<void> {
        const current = await this.reconnectTarget(target.integrationKey);
        if (current.integrationId !== target.integrationId || current.projectRef !== target.projectRef) {
            throw new ConflictException("Supabase source changed during authorization");
        }
    }

    private redirectUri(): string {
        const configured = this.config.get<string>("SUPABASE_OAUTH_REDIRECT_URI");
        const origin = this.config.get<string>("AUTH_PUBLIC_ORIGIN") ||
            (this.config.get("NODE_ENV") !== "production" ? `http://localhost:${this.config.get<string>("APP_PORT") || "8084"}` : null);
        if (!configured && !origin) throw new BadRequestException("Supabase OAuth public callback origin is not configured");
        const url = new URL(configured || new URL("/api/auth/onboarding/oauth/supabase/callback", origin).toString());
        const local = this.config.get("NODE_ENV") !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
        if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash || url.pathname !== "/api/auth/onboarding/oauth/supabase/callback") {
            throw new BadRequestException("Supabase OAuth callback must be a fixed secure URL");
        }
        return url.toString();
    }

    private projectConfig(projectRef: string): Record<string, string> {
        if (!/^[a-z0-9]{20}$/.test(projectRef)) throw new BadRequestException("Supabase Project Ref is invalid");
        const projectUrl = `https://${projectRef}.supabase.co`;
        const callback = this.redirectUri();
        return { projectRef, projectUrl, issuer: projectUrl + "/auth/v1", jwksUrl: projectUrl + "/auth/v1/.well-known/jwks.json",
            audience: "authenticated", redirectUri: new URL("/api/auth/callback", callback).toString() };
    }

    private async requireActor(actorId: string): Promise<void> {
        if (!actorId || !await this.admins.findOne({ where: { id: actorId, status: UserStatus.NORMAL, isDeleted: UserDeleted.NO, type: UserType.SUPER_ADMIN }, select: ["id"] })) {
            throw new ConflictException("Supabase OAuth requires an active super administrator");
        }
    }
}

function browserBinding(nonce: string): string {
    if (typeof nonce !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) throw new BadRequestException("Supabase OAuth browser binding is missing");
    return createHash("sha256").update(nonce).digest("hex");
}
