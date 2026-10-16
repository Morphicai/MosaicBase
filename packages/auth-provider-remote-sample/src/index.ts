import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { KeyObject, randomUUID } from "node:crypto";
import {
    AUTH_PROVIDER_PROTOCOL, ProviderCredentialRequest, ProviderFlowContext, VerifiedExternalIdentity,
    parseProviderContext, serializeProviderIdentity,
} from "@mosaic-base/auth-provider-contract";
import { IntrospectResult } from "@mosaic-base/server-sdk";

const nativeRequire = createRequire(__filename);
export const CREDENTIAL_PROOF_TYPE = "optimus-credential+jwt";

export interface RemotePlatformClient {
    verifyServiceToken(token: string, audience?: string): Promise<IntrospectResult>;
}

export interface RemoteProviderOptions {
    serviceKey: string;
    authServiceKey?: string;
    /** Independently owned supplier signing key, never derived from a platform key. */
    signingKey: KeyObject;
    issuer: string;
    keyId: string;
    assertIdentity(request: ProviderCredentialRequest): Promise<VerifiedExternalIdentity>;
    /** Mandatory atomic one-time reservation; use shared storage in multi-process deployments. */
    consumeTransaction(context: ProviderFlowContext): Promise<boolean>;
}

export function createRemoteCredentialHandler(options: RemoteProviderOptions, client: RemotePlatformClient) {
    const authServiceKey = options.authServiceKey || "optimus-api";
    if (options.signingKey.type !== "private" || options.signingKey.asymmetricKeyType !== "rsa" || !options.keyId) {
        throw new Error("supplier requires its own RSA signing key and kid");
    }
    return async (authorization: string | undefined, body: ProviderCredentialRequest): Promise<{ proof: string }> => {
        if (!authorization?.startsWith("Bearer ")) throw new Error("missing platform service identity");
        const caller = await client.verifyServiceToken(authorization.slice(7), options.serviceKey);
        if (!caller.active || caller.type !== "service" || caller.service?.key !== authServiceKey) throw new Error("untrusted platform caller");
        const context = parseProviderContext(body?.context);
        if (!body.input || typeof body.input !== "object" || Array.isArray(body.input)) throw new Error("invalid credential input");
        if (!await options.consumeTransaction(context)) throw new Error("credential transaction already consumed");
        const identity = await options.assertIdentity({ context, input: body.input });
        if (identity.connectionId !== context.connectionId || identity.issuer !== options.issuer) throw new Error("invalid identity source");
        const safe = serializeProviderIdentity(identity);
        const jose = nativeRequire("jose");
        const now = Math.floor(Date.now() / 1000);
        const proof = await new jose.SignJWT({ protocol: AUTH_PROVIDER_PROTOCOL, context, identity: safe })
            .setProtectedHeader({ alg: "RS256", typ: CREDENTIAL_PROOF_TYPE, kid: options.keyId })
            .setIssuer(options.issuer).setSubject(options.serviceKey).setAudience(authServiceKey)
            .setIssuedAt(now).setExpirationTime(Math.min(now + 60, Math.floor(Date.parse(context.expiresAt) / 1000)))
            .setJti(randomUUID()).sign(options.signingKey);
        return { proof };
    };
}

/** Credential-only example; interactive federation should expose standard OIDC instead. */
export function createRemoteProviderHttpServer(options: RemoteProviderOptions, sdk: RemotePlatformClient) {
    const handle = createRemoteCredentialHandler(options, sdk);
    return createServer(async (request: IncomingMessage, response: ServerResponse) => {
        if (request.method !== "POST" || request.url !== "/credentials/complete") { response.writeHead(404).end(); return; }
        try {
            const result = await handle(request.headers.authorization, await readJson(request) as ProviderCredentialRequest);
            response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
            response.end(JSON.stringify(result));
        } catch {
            response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store" });
            response.end(JSON.stringify({ error: "remote_identity_rejected" }));
        }
    });
}

async function readJson(request: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of request) {
        const value = Buffer.from(chunk); bytes += value.length;
        if (bytes > 64 * 1024) throw new Error("request too large");
        chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
