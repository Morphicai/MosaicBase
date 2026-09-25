import { BadRequestException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "crypto";
import { Repository } from "typeorm";
import { AuthCredentialService } from "../auth-credential.service";
import { AuthOnboardingPlanEntity } from "./auth-onboarding-plan.entity";
import { AuthOnboardingRunEntity, AuthOnboardingRunStatus } from "./auth-onboarding-run.entity";
import { AuthProviderIntegrationEntity, AuthIntegrationMode, AuthIntegrationStatus } from "./auth-provider-integration.entity";
import { ProviderOnboardingRegistry } from "./provider-onboarding.registry";
import { AuthControlPlaneService } from "../auth-control-plane.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { canonicalClientRealmKey, DEFAULT_CLIENT_AUTH_REALM_KEY } from "../../../shared/database/auth-bootstrap-definition";

@Injectable()
export class AuthManagedDiscoveryService {
    constructor(
        @InjectRepository(AuthProviderIntegrationEntity) private readonly integrations: Repository<AuthProviderIntegrationEntity>,
        @InjectRepository(AuthOnboardingRunEntity) private readonly runs: Repository<AuthOnboardingRunEntity>,
        @InjectRepository(AuthOnboardingPlanEntity) private readonly plans: Repository<AuthOnboardingPlanEntity>,
        private readonly credentials: AuthCredentialService,
        private readonly catalog: ProviderOnboardingRegistry,
        private readonly control: AuthControlPlaneService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async listIntegrations() {
        const rows = await this.integrations.find({ order: { updatedAt: "DESC" } as any });
        return rows.map(safeIntegration);
    }

    async rediscover(integrationKey: string, actorId?: string) {
        const integration = await this.integrations.findOne({ where: { integrationKey } });
        if (!integration?.provisioningCredentialRef) throw new BadRequestException("Integration has no provisioning credential");
        const provisioningPayload = await this.credentials.resolve(integration.provisioningCredentialRef);
        return this.discover({ providerKind: integration.providerKind, integrationKey, provisioningPayload, actorId });
    }

    async discover(input: { providerKind: string; integrationKey: string; provisioningPayload: Record<string, unknown>; realmKey?: string; isDefault?: boolean; actorId?: string }) {
        const adapter = this.catalog.get(input.providerKind);
        if (!adapter.manifest.capabilities.includes("managed") || !adapter.manifest.capabilities.includes("discover")) {
            throw new BadRequestException("Provider does not support managed discovery");
        }
        const provisioning = assertStringMap(input.provisioningPayload);
        const provisioningRef = (await this.credentials.create(provisioning, input.actorId)).credentialRef;
        const snapshot = input.providerKind === "auth0"
            ? await discoverAuth0(provisioning)
            : await discoverSupabase(provisioning);
        const realmKey = canonicalClientRealmKey(input.realmKey || DEFAULT_CLIENT_AUTH_REALM_KEY);
        const isDefault = input.isDefault === true;
        const configFingerprint = hash(snapshot);
        const planFingerprint = hash({ snapshot, realmKey, isDefault });
        const existing = await this.integrations.findOne({ where: { integrationKey: input.integrationKey } });
        const integration = await this.integrations.save(this.integrations.create({
            integrationId: existing?.integrationId,
            integrationKey: input.integrationKey,
            providerKind: input.providerKind,
            mode: AuthIntegrationMode.MANAGED,
            ownerScope: existing?.ownerScope || "system",
            provisioningCredentialRef: provisioningRef,
            status: AuthIntegrationStatus.ACTIVE,
            lastDiscoveredAt: new Date(),
            lastVerifiedAt: existing?.lastVerifiedAt || null,
            syncStatus: "discovered",
            configFingerprint,
            discoverySnapshot: snapshot,
            failureSummary: null,
        }));
        await this.operationLogs.createLog({ module: "auth-onboarding", action: "discover", description: `Provider discovery ${input.integrationKey}`, userId: input.actorId, afterData: { integrationKey: input.integrationKey, providerKind: input.providerKind, configFingerprint } });
        const run = await this.runs.save(this.runs.create({
            runId: randomUUID(), providerKind: input.providerKind, mode: "managed", integrationKey: input.integrationKey,
            actorId: input.actorId || null, status: AuthOnboardingRunStatus.AWAITING_CONFIRMATION,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000), planVersion: 1, idempotencyKey: planFingerprint, failureSummary: null,
        }));
        const resources = Array.isArray(snapshot.resources) ? snapshot.resources : [];
        const plan = await this.plans.save(this.plans.create({
            runId: run.runId, version: 1, configFingerprint: planFingerprint, expiresAt: run.expiresAt,
            actions: [
                ...resources.map((resource: any) => ({ action: "create", resource: "auth-connection", key: resource.connectionKey, summary: `Create ${input.providerKind} Connection`, highImpact: false })),
                { action: "bind", resource: "auth-realm", key: realmKey, summary: realmBindingSummary(realmKey), highImpact: false, isDefault },
            ],
            publicPreview: { providerKind: input.providerKind, resources }, permissionSummary: adapter.manifest.minimumProvisioningScopes || [], confirmedAt: null, confirmedBy: null, appliedAt: null,
        }));
        return { integration: safeIntegration(integration), runId: run.runId, status: run.status, plan: { runId: plan.runId, version: plan.version, actions: plan.actions, publicPreview: plan.publicPreview, permissionSummary: plan.permissionSummary, configFingerprint: plan.configFingerprint, expiresAt: plan.expiresAt } };
    }

    async apply(input: { runId: string; planVersion: number; providerKind: string; connectionKey: string; realmKey?: string; isDefault?: boolean; actorId?: string }) {
        const run = await this.runs.findOne({ where: { runId: input.runId } });
        if (!run || run.status !== AuthOnboardingRunStatus.AWAITING_CONFIRMATION) throw new BadRequestException("Onboarding run is not awaiting confirmation");
        if (run.expiresAt.getTime() <= Date.now() || run.planVersion !== input.planVersion) throw new BadRequestException("Onboarding plan is expired or stale");
        if (run.providerKind !== input.providerKind) throw new BadRequestException("Provider kind does not match onboarding run");
        const plan = await this.plans.findOne({ where: { runId: input.runId, version: input.planVersion } });
        if (!plan) throw new BadRequestException("Onboarding plan not found");
        if (input.providerKind !== "supabase") throw new BadRequestException("Managed apply currently requires a manual runtime credential for this Provider");
        const resources = (plan.publicPreview.resources || []) as Array<Record<string, unknown>>;
        const resource = resources[0];
        if (!resource) throw new BadRequestException("Managed discovery returned no usable resource");
        const realmKey = canonicalClientRealmKey(input.realmKey || DEFAULT_CLIENT_AUTH_REALM_KEY);
        const isDefault = input.isDefault === true;
        const binding = (plan.actions || []).find((action: any) => action?.action === "bind" && action?.resource === "auth-realm");
        if (!binding || binding.key !== realmKey || Boolean(binding.isDefault) !== isDefault) throw new BadRequestException("Submitted Realm target does not match the preview plan");
        const connection = await this.control.createConnection({ connectionKey: input.connectionKey, driverKey: "supabase-jwks", publicConfig: { issuer: resource.issuer, jwksUrl: resource.jwksUrl, audience: resource.audience } } as any, input.actorId);
        await this.control.bindConnection(realmKey, { connectionId: String(connection.connectionId), isDefault } as any, input.actorId);
        run.status = AuthOnboardingRunStatus.COMPLETED;
        await this.runs.save(run);
        await this.operationLogs.createLog({ module: "auth-onboarding", action: "apply_managed", description: `应用托管 Provider onboarding plan ${run.runId}`, userId: input.actorId, afterData: { runId: run.runId, providerKind: input.providerKind, connectionKey: input.connectionKey } });
        plan.confirmedAt = new Date(); plan.confirmedBy = input.actorId || null; plan.appliedAt = new Date(); await this.plans.save(plan);
        return { runId: run.runId, status: run.status, connection };
    }
}

async function discoverAuth0(payload: Record<string, string>) {
    const domain = payload.domain;
    const clientId = payload.clientId;
    const clientSecret = payload.clientSecret;
    if (!domain || !clientId || !clientSecret) throw new BadRequestException("Auth0 managed discovery requires domain, clientId and clientSecret");
    const tokenResponse = await fetch(`https://${domain}/oauth/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, audience: `https://${domain}/api/v2/`, grant_type: "client_credentials" }) });
    const tokenBody = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || !tokenBody.access_token) throw new BadRequestException("Auth0 management credential was rejected");
    const headers = { Authorization: `Bearer ${tokenBody.access_token}` };
    const [clients, connections] = await Promise.all([
        fetch(`https://${domain}/api/v2/clients?per_page=100`, { headers }).then(readJson),
        fetch(`https://${domain}/api/v2/connections?per_page=100`, { headers }).then(readJson),
    ]);
    return {
        providerKind: "auth0", redacted: true, discoveredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        resources: (connections as any[]).filter((row) => row.strategy).map((row) => ({ connectionKey: `auth0-${row.name}`, upstreamConnection: row.name, strategy: row.strategy, enabledClients: Array.isArray(row.enabled_clients) ? row.enabled_clients.length : 0 })),
        applications: (clients as any[]).map((row) => ({ clientId: row.client_id, name: row.name, appType: row.app_type })),
    };
}

async function discoverSupabase(payload: Record<string, string>) {
    const projectRef = payload.projectRef;
    const accessToken = payload.accessToken || payload.managementToken;
    if (!projectRef || !accessToken) throw new BadRequestException("Supabase managed discovery requires projectRef and accessToken");
    const response = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(projectRef)}`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const project = await response.json().catch(() => ({}));
    if (!response.ok || !project.ref) throw new BadRequestException("Supabase management credential was rejected");
    const url = `https://${project.ref}.supabase.co`;
    return {
        providerKind: "supabase", redacted: true, discoveredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        resources: [{ connectionKey: `supabase-${project.ref}`, projectRef: project.ref, projectUrl: url, issuer: `${url}/auth/v1`, jwksUrl: `${url}/auth/v1/.well-known/jwks.json`, audience: "authenticated" }],
    };
}

async function readJson(response: Response): Promise<any> {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new BadRequestException("Provider discovery request failed");
    return body;
}

function assertStringMap(value: Record<string, unknown>): Record<string, string> {
    const output: Record<string, string> = {};
    for (const [key, item] of Object.entries(value)) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) || typeof item !== "string" || !item) throw new BadRequestException("Provisioning payload must be a non-empty string map");
        output[key] = item;
    }
    return output;
}

function hash(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function safeIntegration(row: AuthProviderIntegrationEntity) {
    return { integrationId: row.integrationId, integrationKey: row.integrationKey, providerKind: row.providerKind, mode: row.mode, status: row.status, provisioningCredentialRef: row.provisioningCredentialRef, lastDiscoveredAt: row.lastDiscoveredAt, syncStatus: row.syncStatus, configFingerprint: row.configFingerprint };
}

function realmBindingSummary(realmKey: string): string {
    return realmKey === DEFAULT_CLIENT_AUTH_REALM_KEY ? "绑定默认 C端认证入口" : `绑定 Realm ${realmKey}`;
}
