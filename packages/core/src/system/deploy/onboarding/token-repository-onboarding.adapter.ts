import { Inject, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "node:crypto";
import { Repository } from "typeorm";
import { canonicalRepositoryBaseUrl, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { ProviderNamespace, RepositoryProvider, RepositoryProviderKind } from "@mosaic-base/repository-provider";
import { RepositoryConnectionEntity } from "../repositories/storage.entity";
import { sameRepositoryNamespace } from "../repositories/namespace-identity";
import { RepositoryOnboardingRegistry } from "../repositories/repository-onboarding.registry";
import { RemoteEndpointPolicyError } from "./remote-endpoint-policy";
import { OnboardingAdapter, OnboardingAdapterResult, OnboardingError } from "./onboarding-flow.service";
import { OnboardingFlowEntity } from "./onboarding.entity";
import { SecretEnrollmentService } from "./secret-enrollment.service";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const unique = (error: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(error?.driverError?.code ?? error?.code);

export type TokenProviderKinds = Extract<RepositoryProviderKind, "gitea" | "gitlab">;

/**
 * Shared access-token onboarding adapter for Gitea and GitLab (design D5/D6/D7).
 *
 * verify resolves the token identity and negotiates the provider version and permissions,
 * configure records the explicit namespace scope, and complete persists the READY connection.
 * The stored token is only ever resolved inside Core through the enrollment receipt.
 */
@Injectable()
export class TokenRepositoryOnboardingAdapter implements OnboardingAdapter {
    constructor(
        @InjectRepository(RepositoryConnectionEntity) private readonly connections: Repository<RepositoryConnectionEntity>,
        private readonly registry: RepositoryOnboardingRegistry,
        private readonly secretEnrollment: SecretEnrollmentService,
    ) {}

    supportsSnapshot(flow: OnboardingFlowEntity): boolean {
        return flow.flowVersion === 1 && flow.resourceType === "repository" && flow.strategy === "access-token";
    }

    async execute(action: string, flow: OnboardingFlowEntity, input: Record<string, unknown>): Promise<OnboardingAdapterResult | void> {
        if (action === "verify") return this.verify(flow);
        if (action === "configure") return this.configure(flow, input);
        if (action === "complete") return this.complete(flow);
        return {};
    }

    private async verify(flow: OnboardingFlowEntity): Promise<OnboardingAdapterResult> {
        const options = flow.options as { baseUrl: string };
        const provider = this.provider(flow, options.baseUrl);
        try {
            const identity = await provider.inspectConnection();
            const negotiated = await provider.negotiateVersion();
            return { remoteIdentity: { kind: flow.providerKind, ...identity }, capabilities: { ...negotiated, tokenVerified: true } };
        } catch (error) { throw mapProviderError(error); }
    }

    private async configure(flow: OnboardingFlowEntity, input: Record<string, unknown>): Promise<OnboardingAdapterResult> {
        const requested = input.namespaces;
        if (!Array.isArray(requested) || !requested.length || requested.length > 32
            || requested.some(ref => !ref || typeof ref !== "object" || !("id" in ref && typeof ref.id === "string" || "path" in ref && typeof ref.path === "string")))
            throw new OnboardingError("SETUP_SCOPE_INVALID");
        const options = flow.options as { baseUrl: string };
        const provider = this.provider(flow, options.baseUrl);
        const namespaces: ProviderNamespace[] = [];
        for (const ref of requested as ({ path: string; kind?: string } | { id: string; kind?: string })[]) {
            try {
                const namespace = await provider.getNamespace(ref);
                if (namespace.kind && ref.kind && namespace.kind !== ref.kind) throw new OnboardingError("SETUP_SCOPE_INVALID");
                if (!namespaces.some(existing => existing.id === namespace.id)) namespaces.push(namespace);
            } catch (error) { throw mapProviderError(error); }
        }
        const identity = flow.remoteIdentity as { id?: string } | null;
        if (!identity?.id) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
        return { remoteIdentity: { ...identity, namespaces }, capabilities: { ...(flow.capabilities ?? {}), namespacesConfigured: true } };
    }

    private async complete(flow: OnboardingFlowEntity): Promise<OnboardingAdapterResult> {
        const options = flow.options as { name: string; baseUrl: string; operatorIds: string[] };
        const identity = flow.remoteIdentity as { id?: string; username?: string; namespaces?: ProviderNamespace[] } | null;
        if (!identity?.id) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
        const namespaces = identity.namespaces;
        if (!Array.isArray(namespaces) || !namespaces.length) throw new OnboardingError("SETUP_SCOPE_INVALID");
        const provider = this.provider(flow, options.baseUrl);
        const confirmed: ProviderNamespace[] = [];
        let version: { version: string; apiVersion: string };
        try {
            const observed = await provider.inspectConnection();
            if (observed.id !== identity.id) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
            for (const selected of namespaces) {
                const current = await provider.getNamespace({ id: selected.id, kind: selected.kind });
                if (!sameRepositoryNamespace(selected, current))
                    throw new OnboardingError("SETUP_SCOPE_INVALID");
                confirmed.push(current);
            }
            version = await verifyTokenRepositoryDiscovery(provider, confirmed, flow.capabilities);
        } catch (error) {
            throw mapProviderError(error);
        }
        const enrollment = await this.secretEnrollment.receipts(flow.id);
        const stored = enrollment.find(row => row.kind === "access-token" && row.state === "stored");
        if (!stored) throw new OnboardingError("SETUP_STATE_CONFLICT");
        const baseUrl = canonicalRepositoryBaseUrl(options.baseUrl);
        const connectionId = randomUUID();
        const connection = this.connections.create({
            id: connectionId, name: options.name, provider: flow.providerKind as TokenProviderKinds, baseUrl,
            instanceKey: digest(`${flow.providerKind}\n${baseUrl}\n${identity.id}`), instanceId: flow.instanceId,
            authMode: "access-token", credentialRef: stored.secretRef, operators: options.operatorIds,
            namespaces: confirmed.map(namespace => ({ id: namespace.id, instanceId: flow.instanceId, kind: namespace.kind!,
                path: namespace.path, parentId: namespace.parentId ?? null, depth: namespace.depth ?? 0 })),
            identityId: identity.id, identityName: identity.username ?? identity.id, enabled: true,
            lastCheckedAt: new Date(), lastCheckCode: "IDENTITY_VERIFIED", createdBy: flow.createdBy,
        });
        return { persist: async manager => {
            try { await manager.getRepository(RepositoryConnectionEntity).insert(connection); }
            catch (error) {
                if (unique(error)) throw new OnboardingError("REPO_CONNECTION_NAME_TAKEN");
                throw error;
            }
            return { connectionId, capabilities: { ...version, tokenVerified: true, namespacesConfigured: true, namespacesReadVerified: true } };
        } };
    }

    private provider(flow: OnboardingFlowEntity, baseUrl: string) {
        return this.registry.provider(flow.providerKind as TokenProviderKinds, {
            baseUrl: canonicalRepositoryBaseUrl(baseUrl),
            credential: async () => {
                const enrollment = await this.secretEnrollment.receipts(flow.id);
                const stored = enrollment.find(row => row.kind === "access-token" && row.state === "stored");
                if (!stored) throw new RepositoryProviderError("AUTHENTICATION_FAILED");
                return { kind: "access-token", token: await this.secretEnrollment.resolve({
                    flowId: flow.id, kind: "access-token", secretRef: stored.secretRef, caller: `onboarding-flow:${flow.id}` }) };
            },
        });
    }
}

export async function verifyTokenRepositoryDiscovery(provider: RepositoryProvider, namespaces: ProviderNamespace[], pinned: Record<string, unknown> | null) {
    const version = await provider.negotiateVersion();
    if (version.version !== pinned?.version || version.apiVersion !== pinned?.apiVersion)
        throw new OnboardingError("SETUP_ADAPTER_INCOMPATIBLE");
    // An empty, readable repository page is valid. This check establishes no supplier write rights.
    for (const namespace of namespaces)
        await provider.listRepositories(namespace.id, 1, { id: namespace.id, kind: namespace.kind });
    return version;
}

function mapProviderError(error: unknown): OnboardingError {
    if (error instanceof OnboardingError) return error;
    if (error instanceof RemoteEndpointPolicyError)
        return new OnboardingError("SETUP_ENDPOINT_BLOCKED", { retryable: false });
    if (error instanceof RepositoryProviderError)
        return new OnboardingError(error.code, { retryable: ["RATE_LIMITED", "REMOTE_UNAVAILABLE"].includes(error.code), retryAfter: error.retryAfter });
    return new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
}
