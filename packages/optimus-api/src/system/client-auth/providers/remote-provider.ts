import { BadRequestException, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import axios from "axios";
import {
    AuthProviderBeginResult,
    AuthProviderConnection,
    AuthProviderDriver,
    AuthProviderInput,
    AuthProviderTransaction,
    VerifiedExternalIdentity,
} from "@optimus/auth-provider-contract";
import { Repository } from "typeorm";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { ServiceTokenService } from "../../auth/service-token.service";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";

interface RemoteProviderConfig {
    remoteService: string;
    endpoint: string;
    timeoutMs?: number;
}

interface RemoteProviderResponse {
    identity?: Partial<VerifiedExternalIdentity>;
}

/**
 * Private-protocol extension boundary. The remote service proves its own service identity
 * in a response header; merely pointing a Connection at an arbitrary URL is not sufficient.
 */
@Injectable()
export class RemoteProviderDriver implements AuthProviderDriver {
    readonly driverKey = "remote-provider";

    constructor(
        @InjectRepository(ServiceRegistryEntity) private readonly services: Repository<ServiceRegistryEntity>,
        private readonly serviceTokens: ServiceTokenService,
        private readonly config: ConfigService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async begin(connection: AuthProviderConnection, _transaction: AuthProviderTransaction): Promise<AuthProviderBeginResult> {
        const remote = await this.assertTrustedRemote(connection);
        return { kind: "credential-request", challenge: { provider: "remote", service: remote.remoteService } };
    }

    async complete(connection: AuthProviderConnection, transaction: AuthProviderTransaction, input: AuthProviderInput): Promise<VerifiedExternalIdentity> {
        if (transaction.expiresAt.getTime() <= Date.now()) throw new BadRequestException("Auth transaction is expired");
        const remote = await this.assertTrustedRemote(connection);
        const callerService = this.config.get<string>("AUTH_SERVICE_KEY", "optimus-api");
        let response: { data: RemoteProviderResponse; headers: Record<string, unknown> };
        try {
            response = await axios.post<RemoteProviderResponse>(remote.endpoint, {
                transactionId: transaction.transactionId,
                // Intentionally omit secrets and platform session data.
                connection: { connectionId: connection.connectionId, connectionKey: connection.connectionKey, publicConfig: connection.publicConfig },
                input,
            }, {
                timeout: remote.timeoutMs,
                headers: {
                    Authorization: `Bearer ${this.serviceTokens.issue(callerService, remote.remoteService)}`,
                    "X-Optimus-Transaction-Id": transaction.transactionId,
                },
                validateStatus: (status) => status >= 200 && status < 300,
            });
        } catch {
            await this.audit("remote_failure", remote.remoteService, transaction.transactionId);
            throw new BadRequestException("Remote Provider is unavailable or rejected the authentication transaction");
        }

        const assertion = header(response.headers, "x-optimus-service-assertion");
        const payload = assertion ? this.serviceTokens.verify(assertion, callerService) : null;
        if (!payload || payload.sub !== remote.remoteService) {
            await this.audit("remote_rejected", remote.remoteService, transaction.transactionId);
            throw new BadRequestException("Remote Provider service assertion is invalid");
        }
        // Recheck after the request so a grant removed mid-flight takes effect before identity issuance.
        await this.assertTrustedRemote(connection);
        const identity = normalizeIdentity(response.data?.identity, connection.connectionId);
        await this.audit("remote_assertion", remote.remoteService, transaction.transactionId);
        return identity;
    }

    private async assertTrustedRemote(connection: AuthProviderConnection): Promise<Required<RemoteProviderConfig>> {
        const remote = readRemoteConfig(connection.publicConfig);
        const service = await this.services.findOne({ where: { key: remote.remoteService, enabled: true } });
        if (!service || !Array.isArray(service.grants) || !service.grants.includes("identity:assert")) {
            throw new BadRequestException("Remote Provider service is not registered with identity:assert");
        }
        return remote;
    }

    private async audit(action: string, remoteService: string, transactionId: string): Promise<void> {
        try {
            await this.operationLogs.createLog({
                module: "auth-provider",
                action,
                description: `Remote Provider ${action}: ${remoteService}`,
                afterData: { remoteService, transactionId },
            });
        } catch {
            // Authentication must not become success-on-audit-failure, but neither may this
            // best-effort event overwrite the original security decision.
        }
    }
}

export function readRemoteConfig(value: Record<string, unknown>): Required<RemoteProviderConfig> {
    const remoteService = typeof value.remoteService === "string" ? value.remoteService : "";
    const endpoint = typeof value.endpoint === "string" ? value.endpoint : "";
    if (!/^[a-z][a-z0-9-]{0,49}$/.test(remoteService)) throw new BadRequestException("Remote Provider remoteService is invalid");
    let url: URL;
    try { url = new URL(endpoint); } catch { throw new BadRequestException("Remote Provider endpoint is invalid"); }
    const localDev = process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (url.protocol !== "https:" && !localDev) throw new BadRequestException("Remote Provider endpoint must use HTTPS");
    const suppliedTimeout = typeof value.timeoutMs === "number" ? value.timeoutMs : 5000;
    if (!Number.isInteger(suppliedTimeout) || suppliedTimeout < 100 || suppliedTimeout > 10_000) throw new BadRequestException("Remote Provider timeoutMs is invalid");
    return { remoteService, endpoint: url.toString(), timeoutMs: suppliedTimeout };
}

function normalizeIdentity(value: Partial<VerifiedExternalIdentity> | undefined, connectionId: string): VerifiedExternalIdentity {
    if (!value || value.connectionId !== connectionId || typeof value.issuer !== "string" || !value.issuer || typeof value.subject !== "string" || !value.subject) {
        throw new BadRequestException("Remote Provider assertion has an invalid identity");
    }
    const authenticatedAt = value.authenticatedAt instanceof Date ? value.authenticatedAt : new Date(String(value.authenticatedAt));
    if (Number.isNaN(authenticatedAt.getTime()) || authenticatedAt.getTime() > Date.now() + 60_000) throw new BadRequestException("Remote Provider assertion time is invalid");
    return {
        connectionId,
        issuer: value.issuer,
        subject: value.subject,
        authenticatedAt,
        ...(value.expiresAt ? { expiresAt: value.expiresAt instanceof Date ? value.expiresAt : new Date(String(value.expiresAt)) } : {}),
        evidence: { protocol: "remote-provider", ...(typeof value.evidence?.algorithm === "string" ? { algorithm: value.evidence.algorithm } : {}) },
        profile: value.profile && typeof value.profile === "object" && !Array.isArray(value.profile) ? value.profile : undefined,
    };
}

function header(headers: Record<string, unknown>, name: string): string | null {
    const value = headers[name] ?? headers[name.toLowerCase()];
    if (Array.isArray(value)) return typeof value[0] === "string" ? value[0].replace(/^Bearer\s+/i, "") : null;
    return typeof value === "string" ? value.replace(/^Bearer\s+/i, "") : null;
}
