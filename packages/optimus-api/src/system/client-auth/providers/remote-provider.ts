import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "crypto";
import axios from "axios";
import {
    AUTH_PROVIDER_PROTOCOL, AuthProviderBeginResult, AuthProviderConnection, AuthProviderDriver,
    AuthProviderInput, AuthProviderTransaction, ProviderFlowContext, VerifiedExternalIdentity,
    parseProviderContext, parseProviderIdentity, providerContextsMatch,
} from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { ServiceTokenService } from "../../auth/service-token.service";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { AuthStateStoreService } from "../auth-state-store.service";
import { JwksResolver, verifyJwtWithJwks } from "./jwt-verifier";

interface RemoteProviderConfig { remoteService: string; endpoint: string; issuer: string; jwksUrl: string; timeoutMs: number; }

/** Non-federated credentials only. Interactive identity providers use standard OIDC. */
@Injectable()
export class RemoteProviderDriver implements AuthProviderDriver {
    readonly driverKey = "remote-provider";
    constructor(
        @InjectRepository(ServiceRegistryEntity) private readonly services: Repository<ServiceRegistryEntity>,
        private readonly serviceTokens: ServiceTokenService,
        private readonly config: ConfigService,
        private readonly operationLogs: OperationLogService,
        private readonly state: AuthStateStoreService,
        private readonly jwks: JwksResolver = new JwksResolver(),
    ) {}

    async begin(connection: AuthProviderConnection, transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const remote = await this.assertTrustedRemote(connection);
        const context: ProviderFlowContext = parseProviderContext({
            protocol: AUTH_PROVIDER_PROTOCOL, transactionId: transaction.transactionId, realmKey: transaction.realmKey,
            identityDomainId: transaction.context.identityDomainId, integrationId: connection.integrationId || null,
            connectionId: connection.connectionId, methodKey: connection.connectionKey,
            configFingerprint: fingerprint(connection), nonce: randomUUID(), expiresAt: transaction.expiresAt.toISOString(),
        });
        return { kind: "credential-request", challenge: { provider: "remote", service: remote.remoteService },
            transactionContext: { providerCredentialContext: context } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth transaction is expired");
        const context = parseProviderContext(transaction.context.providerCredentialContext);
        if (context.transactionId !== transaction.transactionId || context.realmKey !== transaction.realmKey ||
            context.identityDomainId !== transaction.context.identityDomainId || context.connectionId !== connection.connectionId ||
            context.integrationId !== (connection.integrationId || null) || context.configFingerprint !== fingerprint(connection)) {
            throw new BadRequestException("Remote Provider transaction configuration changed");
        }
        const remote = await this.assertTrustedRemote(connection);
        const callerService = this.config.get<string>("AUTH_SERVICE_KEY", "optimus-api");
        let proof: string;
        try {
            const response = await axios.post<{ proof: string }>(remote.endpoint, { context, input }, {
                timeout: remote.timeoutMs, maxRedirects: 0,
                headers: { Authorization: `Bearer ${this.serviceTokens.issue(callerService, remote.remoteService)}` },
                validateStatus: status => status >= 200 && status < 300,
            });
            proof = response.data?.proof;
            if (typeof proof !== "string" || proof.length > 32768) throw new Error("invalid proof");
        } catch {
            await this.audit("remote_failure", remote.remoteService, transaction.transactionId);
            throw new BadRequestException("Remote Provider is unavailable or rejected the authentication transaction");
        }
        try {
            const verified = await verifyJwtWithJwks(proof, { issuer: remote.issuer, audience: callerService,
                jwksUrl: remote.jwksUrl, algorithms: ["RS256"] }, this.jwks);
            const payload = verified.claims;
            const now = Math.floor(Date.now() / 1000);
            if (verified.header.typ !== "optimus-credential+jwt" || payload.protocol !== AUTH_PROVIDER_PROTOCOL ||
                payload.sub !== remote.remoteService || typeof payload.jti !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(payload.jti) ||
                typeof payload.iat !== "number" || payload.iat < now - 60 || payload.iat > now + 5 ||
                Number(payload.exp) > Math.min(payload.iat + 60, Math.floor(Date.parse(context.expiresAt) / 1000)) ||
                !providerContextsMatch(context, parseProviderContext(payload.context))) throw new Error("invalid proof context");
            const identity = parseProviderIdentity(payload.identity, connection.connectionId);
            if (identity.issuer !== remote.issuer) throw new Error("invalid identity issuer");
            await this.assertTrustedRemote(connection); // A mid-flight grant removal must take effect.
            if (!await this.state.reserveProviderProof(remote.remoteService, payload.jti, Number(payload.exp) - now)) {
                throw new Error("proof already consumed");
            }
            await this.audit("remote_assertion", remote.remoteService, transaction.transactionId);
            return { ...identity, evidence: { protocol: "remote-credential-jws", algorithm: "RS256" } };
        } catch {
            await this.audit("remote_rejected", remote.remoteService, transaction.transactionId);
            throw new BadRequestException("Remote Provider user assertion is invalid, expired or already consumed");
        }
    }

    private async assertTrustedRemote(connection: AuthProviderConnection): Promise<RemoteProviderConfig> {
        const remote = readRemoteConfig(connection.publicConfig);
        const service = await this.services.findOne({ where: { key: remote.remoteService, enabled: true } });
        if (!service || !Array.isArray(service.grants) || !service.grants.includes("identity:assert")) {
            throw new BadRequestException("Remote Provider service is not registered with identity:assert");
        }
        if (!service.baseUrl || [remote.endpoint, remote.jwksUrl].some(url => new URL(url).origin !== new URL(service.baseUrl).origin)) {
            throw new BadRequestException("Remote Provider endpoints must belong to the registered service");
        }
        return remote;
    }

    private async audit(action: string, remoteService: string, transactionId: string): Promise<void> {
        try { await this.operationLogs.createLog({ module: "auth-provider", action,
            description: `Remote Provider ${action}: ${remoteService}`, afterData: { remoteService, transactionId } }); }
        catch { /* Best-effort audit never changes the authentication decision. */ }
    }
}

export function readRemoteConfig(value: Record<string, unknown>): RemoteProviderConfig {
    if (typeof value.remoteService !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(value.remoteService)) throw new BadRequestException("Remote Provider remoteService is invalid");
    const result = { remoteService: value.remoteService, endpoint: readUrl(value.endpoint), issuer: readUrl(value.issuer),
        jwksUrl: readUrl(value.jwksUrl), timeoutMs: value.timeoutMs === undefined ? 5000 : Number(value.timeoutMs) };
    if (!Number.isInteger(result.timeoutMs) || result.timeoutMs < 100 || result.timeoutMs > 10000) throw new BadRequestException("Remote Provider timeoutMs is invalid");
    if (new URL(result.endpoint).pathname !== "/credentials/complete") throw new BadRequestException("Remote Provider requires /credentials/complete");
    return result;
}
function readUrl(value: unknown): string {
    let url: URL;
    try { url = new URL(String(value)); } catch { throw new BadRequestException("Remote Provider URL is invalid"); }
    const local = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.search || url.hash) throw new BadRequestException("Remote Provider URL must use a fixed HTTPS endpoint");
    return url.toString();
}
function fingerprint(connection: AuthProviderConnection): string {
    return connection.configFingerprint || createHash("sha256").update(JSON.stringify(connection.publicConfig)).digest("hex");
}
