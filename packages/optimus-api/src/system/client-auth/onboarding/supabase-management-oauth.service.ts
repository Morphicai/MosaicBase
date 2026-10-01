import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createHash, randomBytes, randomUUID } from "crypto";
import { AuthStateStoreService } from "../auth-state-store.service";
import { AuthManagedDiscoveryService } from "./auth-managed-discovery.service";
import { SupabaseManagementAdapter } from "./supabase-management.adapter";

const FLOW_TTL_SECONDS = 10 * 60;

interface SupabaseManagementFlow {
    [key: string]: unknown;
    actorId: string;
    providerKind: "supabase";
    redirectUri: string;
    codeVerifier: string;
    createdAt: string;
}

interface SupabaseProjectSelectionFlow {
    [key: string]: unknown;
    actorId: string;
    providerKind: "supabase";
    credential: { accessToken: string; refreshToken?: string; expiresAt?: string; scopes?: string[] };
    projects: SupabaseProjectSummary[];
    createdAt: string;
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
    ) {}

    begin(actorId: string): { flowId: string; authorizationUrl: string; expiresAt: string } {
        const redirectUri = this.redirectUri();
        const flowId = randomUUID();
        const codeVerifier = randomBytes(32).toString("base64url");
        const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
        const expiresAt = new Date(Date.now() + FLOW_TTL_SECONDS * 1000).toISOString();
        const payload: SupabaseManagementFlow = { actorId, providerKind: "supabase", redirectUri, codeVerifier, createdAt: new Date().toISOString() };
        void this.state.putManagementFlow(flowId, payload, FLOW_TTL_SECONDS);
        const authorized = this.adapter.authorize({ redirectUri, state: flowId, codeChallenge, codeChallengeMethod: "S256" });
        return { flowId, authorizationUrl: authorized.authorizationUrl, expiresAt };
    }

    async complete(actorId: string, stateId: string, code: string): Promise<{ flowId: string; projects: SupabaseProjectSummary[]; expiresAt: string }> {
        if (!stateId || !code) throw new BadRequestException("Supabase OAuth callback is incomplete");
        const flow = await this.state.consumeManagementFlow<SupabaseManagementFlow>(stateId);
        if (!flow || flow.providerKind !== "supabase") throw new BadRequestException("Supabase OAuth state is missing or expired");
        if (flow.actorId !== actorId) throw new ConflictException("Supabase OAuth actor does not match");
        const token = await this.adapter.exchangeCallback({ code, state: stateId, redirectUri: flow.redirectUri, codeVerifier: flow.codeVerifier });
        const resources = await this.adapter.listResources!(token);
        const projects = resources.map(resource => ({ ref: resource.key, name: resource.displayName, ...resource.metadata }));
        const flowId = randomUUID();
        const expiresAt = new Date(Date.now() + FLOW_TTL_SECONDS * 1000).toISOString();
        const selection: SupabaseProjectSelectionFlow = { actorId, providerKind: "supabase", credential: token, projects, createdAt: new Date().toISOString() };
        if (!await this.state.putManagementFlow(flowId, selection, FLOW_TTL_SECONDS)) throw new BadRequestException("Unable to store Supabase OAuth result");
        return { flowId, projects, expiresAt };
    }

    async selectProject(input: { actorId: string; flowId: string; projectRef: string; displayName: string; realmKey?: string; isDefault?: boolean }): Promise<Record<string, unknown>> {
        const flow = await this.state.consumeManagementFlow<SupabaseProjectSelectionFlow>(input.flowId);
        if (!flow || flow.providerKind !== "supabase") throw new BadRequestException("Supabase project selection is missing or expired");
        if (flow.actorId !== input.actorId) throw new ConflictException("Supabase OAuth actor does not match");
        const project = flow.projects.find(item => item.ref === input.projectRef);
        if (!project) throw new NotFoundException("Supabase project is not included in the authorized project list");
        if (!input.displayName?.trim()) throw new BadRequestException("Supabase integration display name is required");
        const integrationKey = `supabase-${project.ref}-${randomUUID().slice(0, 8)}`;
        const result = await this.managed.discover({
            providerKind: "supabase",
            integrationKey,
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
        if (typeof (this.adapter as any).getPublishableKey === "function") {
            let publishableKey: string | null = null;
            try {
                publishableKey = await (this.adapter as any).getPublishableKey(
                    { accessToken: flow.credential.accessToken, refreshToken: flow.credential.refreshToken, expiresAt: flow.credential.expiresAt, scopes: flow.credential.scopes },
                    project.ref,
                );
            } catch { /* Auth Config/Discovery remains valid; runtime key can be supplied later. */ }
            if (publishableKey && result.integration?.integrationKey) {
                await this.managed.configureIntegration(result.integration.integrationKey, { runtimeSecret: { publishableKey } }, input.actorId);
                return { ...result, runtimeCredential: "publishable-key-imported" };
            } else {
                return { ...result, runtimeCredential: "publishable-key-required" };
            }
        }
        return result;
    }

    async listProjects(actorId: string, flowId: string): Promise<{ flowId: string; projects: SupabaseProjectSummary[]; expiresAt: string }> {
        const flow = await this.state.getManagementFlow<SupabaseProjectSelectionFlow>(flowId);
        if (!flow || flow.providerKind !== "supabase") throw new BadRequestException("Supabase project selection is missing or expired");
        if (flow.actorId !== actorId) throw new ConflictException("Supabase OAuth actor does not match");
        return { flowId, projects: flow.projects, expiresAt: new Date(Date.now() + FLOW_TTL_SECONDS * 1000).toISOString() };
    }

    private redirectUri(): string {
        const configured = this.config.get<string>("SUPABASE_OAUTH_REDIRECT_URI");
        if (configured) return configured;
        const origin = this.config.get<string>("AUTH_PUBLIC_ORIGIN") || `http://localhost:${this.config.get<string>("APP_PORT") || "8084"}`;
        return new URL("/api/auth/onboarding/oauth/supabase/callback", origin).toString();
    }

}
