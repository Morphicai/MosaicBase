import { createServer, Server } from "http";
import { AuthProviderConnection, AuthProviderTransaction } from "@optimus/auth-provider-contract";
import { RemoteProviderDriver } from "../remote-provider";

function transaction(): AuthProviderTransaction {
    return { transactionId: "remote-tx", realmKey: "shop", connectionId: "remote-1", driverKey: "remote-provider", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context: {} };
}

describe("RemoteProviderDriver", () => {
    let server: Server;
    let endpoint: string;
    let received: { authorization?: string; transactionId?: string; body?: any } = {};

    beforeAll(async () => {
        server = createServer(async (request, response) => {
            received.authorization = request.headers.authorization;
            received.transactionId = request.headers["x-optimus-transaction-id"] as string | undefined;
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(Buffer.from(chunk));
            received.body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            response.setHeader("content-type", "application/json");
            response.setHeader("x-optimus-service-assertion", "Bearer remote-assertion");
            response.end(JSON.stringify({ identity: { connectionId: "remote-1", issuer: "https://idp.example", subject: "remote-user", authenticatedAt: new Date().toISOString(), evidence: { protocol: "private-sso", algorithm: "none" }, profile: { nickname: "Remote User" } } }));
        });
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
        endpoint = `http://127.0.0.1:${(server.address() as any).port}/assert`;
    });

    afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

    function driver(grants = ["identity:assert"]) {
        const services = { findOne: jest.fn(async () => ({ key: "private-sso", enabled: true, grants })) } as any;
        const tokens = { issue: jest.fn(() => "caller-token"), verify: jest.fn(() => ({ sub: "private-sso" })) } as any;
        const audit = { createLog: jest.fn(async () => undefined) } as any;
        return { driver: new RemoteProviderDriver(services, tokens, { get: (_key: string, fallback: string) => fallback } as any, audit), services, tokens, audit };
    }

    const connection = (): AuthProviderConnection => ({
        connectionId: "remote-1",
        connectionKey: "private-sso-main",
        driverKey: "remote-provider",
        publicConfig: { remoteService: "private-sso", endpoint, timeoutMs: 1000 },
        secrets: { shouldNotLeaveAuthService: "never" },
    });

    it("requires identity:assert, sends an idempotent transaction and accepts only a signed remote assertion", async () => {
        const { driver: subject, tokens } = driver();
        const identity = await subject.complete(connection(), transaction(), { opaqueCredential: "external-credential" });
        expect(identity).toMatchObject({ connectionId: "remote-1", issuer: "https://idp.example", subject: "remote-user", evidence: { protocol: "remote-provider" } });
        expect(tokens.issue).toHaveBeenCalledWith("optimus-api", "private-sso");
        expect(received.authorization).toBe("Bearer caller-token");
        expect(received.transactionId).toBe("remote-tx");
        expect(received.body.transactionId).toBe("remote-tx");
        expect(JSON.stringify(received.body)).not.toContain("shouldNotLeaveAuthService");
    });

    it("fails closed when the remote service lacks the grant or its response has no valid assertion", async () => {
        await expect(driver([]).driver.begin(connection(), transaction())).rejects.toThrow("identity:assert");
        const { driver: subject, tokens } = driver();
        tokens.verify.mockReturnValue(null);
        await expect(subject.complete(connection(), transaction(), {})).rejects.toThrow("assertion");
    });
});
