import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { AUTH_PROVIDER_PROTOCOL, ProviderCredentialRequest } from "@mosaic-base/auth-provider-contract";
import { createRemoteCredentialHandler, createRemoteProviderHttpServer } from "../index";
const jose = createRequire(__filename)("jose");
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const request = (): ProviderCredentialRequest => ({ context: { protocol: AUTH_PROVIDER_PROTOCOL,
    transactionId: "tx-1", realmKey: "shop", identityDomainId: "d1", integrationId: "i1", connectionId: "c1",
    methodKey: "password", configFingerprint: "version-1", nonce: "server-nonce", expiresAt: new Date(Date.now()+60000).toISOString() },
    input: { password: "fixture-password" } });
const client = { verifyServiceToken: async () => ({ active: true, type: "service" as const, service: { key: "optimus-api", name: "Auth" } }) };
const options = (overrides = {}) => {
    const consumed = new Set<string>();
    return { serviceKey: "private-sso", issuer: "https://private-sso.example/", keyId: "sample-key", signingKey: privateKey,
        consumeTransaction: async (context: any) => { if(consumed.has(context.transactionId))return false;consumed.add(context.transactionId);return true; },
        assertIdentity: async () => ({ connectionId: "c1", issuer: "https://private-sso.example/", subject: "u1", authenticatedAt: new Date(), evidence: { protocol: "private-credential" } }), ...overrides };
};

test("supplier owns the private key and signs identity together with the exact context", async () => {
    const handle=createRemoteCredentialHandler(options(),client), body=request();
    const result=await handle("Bearer platform-service-token",body);
    const verified=await jose.jwtVerify(result.proof,createPublicKey(privateKey),{issuer:"https://private-sso.example/",audience:"optimus-api",algorithms:["RS256"]});
    assert.equal(verified.protectedHeader.typ,"optimus-credential+jwt");
    assert.equal(verified.payload.sub,"private-sso");assert.deepEqual(verified.payload.context,body.context);
    assert.equal(verified.payload.identity.subject,"u1");assert.deepEqual(Object.keys(result),["proof"]);
    assert.equal(result.proof.includes("fixture-password"),false);
    await assert.rejects(()=>handle("Bearer platform-service-token",body),/already consumed/);
});

test("rejects other callers, expired context and wrong identity before signing", async () => {
    const other={verifyServiceToken:async()=>({active:true,type:"service" as const,service:{key:"other",name:"Other"}})};
    await assert.rejects(()=>createRemoteCredentialHandler(options(),other)("Bearer token",request()),/untrusted/);
    const expired=request();expired.context.expiresAt=new Date(0).toISOString();
    await assert.rejects(()=>createRemoteCredentialHandler(options(),client)("Bearer token",expired),/expired/);
    const wrong=createRemoteCredentialHandler(options({assertIdentity:async()=>({connectionId:"other",issuer:"https://private-sso.example/",subject:"u1",authenticatedAt:new Date(),evidence:{protocol:"private"}})}),client);
    await assert.rejects(()=>wrong("Bearer token",request()),/identity source/);
});

test("never signs credential-bearing identity output", async () => {
    const unsafe=createRemoteCredentialHandler(options({assertIdentity:async()=>({connectionId:"c1",issuer:"https://private-sso.example/",subject:"u1",authenticatedAt:new Date(),evidence:{protocol:"private",accessToken:"secret"}})}),client);
    await assert.rejects(()=>unsafe("Bearer token",request()),/credential/);
});

test("HTTP exposes the new credential endpoint and rejects the removed endpoint and repeated completion", async () => {
    const server = createRemoteProviderHttpServer(options(), client);
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(server.address() as any).port}`;
    try {
        assert.equal((await fetch(url+"/assert", { method:"POST" })).status,404);
        const send = () => fetch(url+"/credentials/complete", {method:"POST",headers:{authorization:"Bearer platform-token","content-type":"application/json"},body:JSON.stringify(request())});
        const first=await send();assert.equal(first.status,200);assert.equal(typeof (await first.json() as any).proof,"string");
        assert.equal((await send()).status,401);
    } finally { await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())); }
});
