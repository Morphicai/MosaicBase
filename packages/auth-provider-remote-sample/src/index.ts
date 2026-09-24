import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { AuthProviderConnection, AuthProviderInput, AuthProviderTransaction, VerifiedExternalIdentity } from "@optimus/auth-provider-contract";
import { IntrospectResult, OptimusServerSdk } from "@optimus/server-sdk";

export interface RemoteAssertionRequest {
    transactionId: string;
    connection: Pick<AuthProviderConnection, "connectionId" | "connectionKey" | "publicConfig">;
    input: AuthProviderInput;
}

export interface RemotePlatformClient {
    verifyServiceToken(token: string, audience?: string): Promise<IntrospectResult>;
    getServiceToken(audience?: string): string;
}

export interface RemoteProviderOptions {
    /** This Remote Provider's registered service key. */
    serviceKey: string;
    /** The platform Auth service expected to call this endpoint. */
    authServiceKey?: string;
    assertIdentity(request: RemoteAssertionRequest): Promise<VerifiedExternalIdentity>;
}

/**
 * Framework-neutral protocol handler. A real remote service plugs in only `assertIdentity`;
 * it never sees platform credentialRef secrets and cannot create platform sessions.
 */
export function createRemoteAssertionHandler(options: RemoteProviderOptions, client: RemotePlatformClient) {
    const authServiceKey = options.authServiceKey || "optimus-api";
    return async (authorization: string | undefined, body: RemoteAssertionRequest): Promise<{ assertion: string; identity: VerifiedExternalIdentity }> => {
        if (!authorization?.startsWith("Bearer ")) throw new Error("missing platform service identity");
        const caller = await client.verifyServiceToken(authorization.slice(7), options.serviceKey);
        if (!caller.active || caller.type !== "service" || caller.service?.key !== authServiceKey) {
            throw new Error("untrusted platform caller");
        }
        if (!isRequest(body)) throw new Error("invalid Remote Provider request");
        const identity = await options.assertIdentity(body);
        if (!isIdentityForConnection(identity, body.connection.connectionId)) throw new Error("invalid verified identity assertion");
        return { assertion: client.getServiceToken(authServiceKey), identity };
    };
}

/** Minimal Node HTTP adapter. In production put it behind TLS and your normal health/metrics setup. */
export function createRemoteProviderHttpServer(options: RemoteProviderOptions, sdk: OptimusServerSdk) {
    const handle = createRemoteAssertionHandler(options, sdk);
    return createServer(async (request: IncomingMessage, response: ServerResponse) => {
        if (request.method !== "POST" || request.url !== "/assert") {
            response.writeHead(404).end();
            return;
        }
        try {
            const body = await readJson(request);
            const result = await handle(request.headers.authorization, body as RemoteAssertionRequest);
            response.writeHead(200, { "content-type": "application/json", "x-optimus-service-assertion": `Bearer ${result.assertion}` });
            response.end(JSON.stringify({ identity: result.identity }));
        } catch {
            // Do not echo private protocol errors, upstream credentials, or input back to callers.
            response.writeHead(401, { "content-type": "application/json" });
            response.end(JSON.stringify({ error: "remote_identity_rejected" }));
        }
    });
}

function isRequest(value: unknown): value is RemoteAssertionRequest {
    const request = value as Partial<RemoteAssertionRequest>;
    return !!request && typeof request.transactionId === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(request.transactionId)
        && !!request.connection && typeof request.connection.connectionId === "string" && typeof request.connection.connectionKey === "string"
        && !!request.input && typeof request.input === "object";
}

function isIdentityForConnection(value: VerifiedExternalIdentity, connectionId: string): boolean {
    return value.connectionId === connectionId && typeof value.issuer === "string" && value.issuer.length > 0
        && typeof value.subject === "string" && value.subject.length > 0 && value.authenticatedAt instanceof Date
        && !Number.isNaN(value.authenticatedAt.getTime());
}

async function readJson(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
        const value = Buffer.from(chunk);
        bytes += value.length;
        if (bytes > 64 * 1024) throw new Error("request too large");
        chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
