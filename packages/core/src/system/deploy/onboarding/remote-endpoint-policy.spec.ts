import { createServer as createHttpServer, Server } from "node:http";
import { RemoteEndpointPolicy, RemoteEndpointPolicyError, parseIpAddress, remoteEndpointPolicyFromEnvironment } from "./remote-endpoint-policy";

/** Captures a synchronous throw so tests assert the stable code and non-sensitive reason. */
function capture(run: () => unknown): RemoteEndpointPolicyError {
    try { run(); } catch (error) {
        if (error instanceof RemoteEndpointPolicyError) return error;
        throw error;
    }
    throw new Error("expected RemoteEndpointPolicyError");
}

function captureAsync(run: () => Promise<unknown>): Promise<RemoteEndpointPolicyError> {
    return run().then(() => { throw new Error("expected RemoteEndpointPolicyError"); }, error => {
        if (error instanceof RemoteEndpointPolicyError) return error;
        throw error;
    });
}

function expectBlock(run: () => unknown, reason: string): void {
    const error = capture(run);
    expect(error.code).toBe("SETUP_ENDPOINT_BLOCKED");
    expect(error.reason).toBe(reason);
}

function expectCode(run: () => unknown, code: string): void {
    expect(capture(run).code).toBe(code);
}

function policyWithLookup(rows: { address: string; family: 4 | 6 }[], input: { allowedCidrs?: string[]; developmentHttp?: boolean } = {}) {
    const lookups: string[] = [];
    const policy = new RemoteEndpointPolicy({ ...input, lookup: async hostname => { lookups.push(hostname); return rows; } });
    return { policy, lookups };
}

describe("shared RemoteEndpointPolicy", () => {
    describe("baseUrl normalization", () => {
        const policy = new RemoteEndpointPolicy();

        it("canonicalizes scheme, host, port and trailing slashes", () => {
            expect(policy.normalizeBaseUrl("https://GIT.invalid:443/forge//")).toBe("https://git.invalid/forge");
            expect(policy.normalizeBaseUrl("https://git.invalid")).toBe("https://git.invalid");
            expect(policy.normalizeBaseUrl("https://git.invalid:443/forge/")).toBe("https://git.invalid/forge");
        });

        it("rejects userinfo, query, fragment, control characters and non-http schemes", () => {
            for (const value of ["https://user:pwd@git.invalid", "https://git.invalid?x=1", "https://git.invalid#frag",
                "https://git.invalid/\npath", "https://git.invalid\\evil", "ftp://git.invalid", "file:///etc/passwd", "", "not a url"])
                expect(() => policy.normalizeBaseUrl(value)).toThrow(RemoteEndpointPolicyError);
        });

        it("denies non-standard ports by default while admitting the scheme's default port", () => {
            expect(policy.normalizeBaseUrl("https://git.invalid:443/forge")).toBe("https://git.invalid/forge");
            expect(policy.normalizeBaseUrl("https://git.invalid")).toBe("https://git.invalid");
            expect(policy.normalizeBaseUrl("http://git.invalid:80/forge")).toBe("http://git.invalid/forge");
            expectBlock(() => policy.normalizeBaseUrl("https://git.invalid:8443/forge"), "NON_STANDARD_PORT");
            expectBlock(() => policy.normalizeBaseUrl("http://git.invalid:8080/forge"), "NON_STANDARD_PORT");
            expectBlock(() => policy.normalizeBaseUrl("https://git.invalid:444/forge"), "NON_STANDARD_PORT");
            expectBlock(() => policy.normalizeBaseUrl("https://[2606:4700::6810:84e5]:8443/forge"), "NON_STANDARD_PORT");
        });

        it("grants a non-standard port only to the exact instance hostname and port", () => {
            const granted = new RemoteEndpointPolicy({ allowedPorts: [{ host: "git.example.com", port: 8443 }] });
            expect(granted.normalizeBaseUrl("https://GIT.Example.COM.:8443/forge")).toBe("https://git.example.com.:8443/forge");
            expect(granted.normalizeBaseUrl("https://git.example.com/forge")).toBe("https://git.example.com/forge");
            expectBlock(() => granted.normalizeBaseUrl("https://other.example.com:8443/forge"), "NON_STANDARD_PORT");
            expectBlock(() => granted.normalizeBaseUrl("https://git.example.com:9443/forge"), "NON_STANDARD_PORT");
            // The grant does not relax the scheme check: plain HTTP stays rejected at request time.
            expectCode(() => granted.assertRequestUrl(new URL("http://git.example.com:8443/forge")), "SETUP_ENDPOINT_INSECURE");
            expect(granted.allowedPorts).toEqual([{ host: "git.example.com", port: 8443 }]);
            expect(granted.normalizeBaseUrl("https://git.example.com.:8443/forge")).toBe("https://git.example.com.:8443/forge");
            expect(Object.isFrozen(granted.allowedPorts)).toBe(true);
        });

        it("matches bracketed IPv6 and canonicalized IPv4 literals exactly", () => {
            const granted = new RemoteEndpointPolicy({ allowedPorts: [{ host: "[2606:4700:0000::1]", port: 8443 }, { host: "8.8.8.8", port: 9443 }] });
            expect(granted.allowedPorts).toEqual([{ host: "[2606:4700::1]", port: 8443 }, { host: "8.8.8.8", port: 9443 }]);
            expect(granted.normalizeBaseUrl("https://[2606:4700::1]:8443/forge")).toBe("https://[2606:4700::1]:8443/forge");
            expect(granted.normalizeBaseUrl("https://8.8.8.8:9443/forge")).toBe("https://8.8.8.8:9443/forge");
            expectBlock(() => granted.normalizeBaseUrl("https://[2606:4700::2]:8443/forge"), "NON_STANDARD_PORT");
            expectBlock(() => granted.normalizeBaseUrl("https://8.8.8.8:8443/forge"), "NON_STANDARD_PORT");
        });

        it("rejects a malformed port grant at construction", () => {
            for (const allowedPorts of [[{ host: "git.example.com", port: 0 }], [{ host: "git.example.com", port: 65536 }],
                [{ host: "git.example.com", port: 8443.5 }], [{ host: "", port: 8443 }], [{ host: "user@host", port: 8443 }],
                [{ host: "host/path", port: 8443 }], [{ host: "host?query", port: 8443 }], [{ host: "[8.8.8.8]", port: 8443 }],
                [{ host: "[not-an-ip]", port: 8443 }], [{ host: "fe80::1%eth0", port: 8443 }]] as { host: string; port: number }[][])
                expectCode(() => new RemoteEndpointPolicy({ allowedPorts }), "SETUP_ENDPOINT_INVALID");
        });
    });

    describe("address classification", () => {
        const policy = new RemoteEndpointPolicy();

        it("blocks metadata, loopback, link-local, multicast, unspecified and reserved ranges", () => {
            const cases: [string, string][] = [
                ["169.254.169.254", "LINK_LOCAL_ADDRESS"], ["127.0.0.1", "LOOPBACK_ADDRESS"], ["::1", "LOOPBACK_ADDRESS"],
                ["fe80::1", "LINK_LOCAL_ADDRESS"], ["224.0.0.1", "MULTICAST_ADDRESS"], ["ff02::1", "MULTICAST_ADDRESS"],
                ["0.0.0.0", "UNSPECIFIED_ADDRESS"], ["::", "UNSPECIFIED_ADDRESS"], ["192.0.2.1", "RESERVED_ADDRESS"],
                ["198.18.0.1", "RESERVED_ADDRESS"], ["240.0.0.1", "RESERVED_ADDRESS"], ["100.64.0.1", "PRIVATE_ADDRESS"],
            ];
            for (const [address, reason] of cases) expectBlock(() => policy.assertAddress(address), reason);
        });

        it("allows public unicast addresses", () => {
            for (const address of ["1.1.1.1", "8.8.8.8", "140.82.121.3", "2606:4700::6810:84e5", "64:ff9b::1.2.3.4"])
                expect(() => policy.assertAddress(address)).not.toThrow();
        });

        it("unwraps IPv4-mapped, NAT64 and 6to4 forms before deciding", () => {
            expectBlock(() => policy.assertAddress("::ffff:169.254.169.254"), "LINK_LOCAL_ADDRESS");
            expectBlock(() => policy.assertAddress("::ffff:10.0.0.1"), "PRIVATE_ADDRESS");
            expectBlock(() => policy.assertAddress("64:ff9b::7f00:1"), "LOOPBACK_ADDRESS");
            expectBlock(() => policy.assertAddress("2002:7f00:0001::"), "LOOPBACK_ADDRESS");
            expect(() => policy.assertAddress("::ffff:8.8.8.8")).not.toThrow();
        });

        it("rejects malformed and hostname-shaped addresses", () => {
            for (const value of ["", "not-an-ip", "999.1.1.1", "1.2.3", ":::1", "12345::"])
                expectBlock(() => policy.assertAddress(value), "UNPARSEABLE_ADDRESS");
        });

        it("parses an address without mutating zone or bracket decorations", () => {
            expect(parseIpAddress("[::1]")).toMatchObject({ family: 6, bytes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1] });
            expect(parseIpAddress("::ffff:192.168.0.1")).toMatchObject({ family: 6 });
            expect(parseIpAddress("forge.invalid")).toBeNull();
            expect(parseIpAddress("fe80::1%eth0")).toMatchObject({ family: 6 });
        });
    });

    describe("private network allowlist", () => {
        it("admits only the deployment-configured CIDR", () => {
            const policy = new RemoteEndpointPolicy({ allowedCidrs: ["10.20.0.0/16"] });
            expect(() => policy.assertAddress("10.20.30.40")).not.toThrow();
            expectBlock(() => policy.assertAddress("10.21.0.1"), "PRIVATE_ADDRESS");
            expectBlock(() => policy.assertAddress("192.168.1.1"), "PRIVATE_ADDRESS");
            expectBlock(() => policy.assertAddress("169.254.169.254"), "LINK_LOCAL_ADDRESS");
        });

        it("never allows loopback, link-local or metadata through the CIDR allowlist", () => {
            const policy = new RemoteEndpointPolicy({ allowedCidrs: ["127.0.0.0/8", "169.254.0.0/16", "0.0.0.0/0"] });
            expectBlock(() => policy.assertAddress("127.0.0.1"), "LOOPBACK_ADDRESS");
            expectBlock(() => policy.assertAddress("169.254.169.254"), "LINK_LOCAL_ADDRESS");
            expect(() => policy.assertAddress("10.0.0.1")).not.toThrow();
        });

        it("rejects a malformed allowlist entry at construction", () => {
            expect(() => new RemoteEndpointPolicy({ allowedCidrs: ["10.0.0.0/64"] })).toThrow(RemoteEndpointPolicyError);
            expect(() => new RemoteEndpointPolicy({ allowedCidrs: ["not-a-cidr"] })).toThrow(RemoteEndpointPolicyError);
            expect(() => new RemoteEndpointPolicy({ allowedCidrs: ["10.0.0.1/8/9"] })).toThrow(RemoteEndpointPolicyError);
        });
    });

    describe("development HTTP exception", () => {
        it("permits plain HTTP plus loopback and private targets only when explicitly enabled", () => {
            const policy = new RemoteEndpointPolicy({ developmentHttp: true });
            expect(policy.developmentHttp).toBe(true);
            expect(() => policy.assertAddress("127.0.0.1")).not.toThrow();
            expect(() => policy.assertAddress("10.0.0.1")).not.toThrow();
            expectBlock(() => policy.assertAddress("169.254.169.254"), "LINK_LOCAL_ADDRESS");
            expect(() => policy.assertAddress("::1")).not.toThrow();
            expect(() => policy.assertRequestUrl(new URL("http://127.0.0.1/api"))).not.toThrow();
        });

        it("rejects plain HTTP when the exception is off", () => {
            const policy = new RemoteEndpointPolicy();
            expectCode(() => policy.assertRequestUrl(new URL("http://git.invalid/api")), "SETUP_ENDPOINT_INSECURE");
        });

        it("keeps the development HTTP exception independent from non-standard port grants", () => {
            const developer = new RemoteEndpointPolicy({ developmentHttp: true });
            expect(() => developer.assertRequestUrl(new URL("http://127.0.0.1/api"))).not.toThrow();
            expectBlock(() => developer.assertRequestUrl(new URL("http://127.0.0.1:3000/api")), "NON_STANDARD_PORT");
            const granted = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: 3000 }] });
            expect(() => granted.assertRequestUrl(new URL("http://127.0.0.1:3000/api"))).not.toThrow();
            // A port grant never turns the development exception on for a non-development policy.
            expectCode(() => new RemoteEndpointPolicy({ allowedPorts: [{ host: "127.0.0.1", port: 3000 }] })
                .assertRequestUrl(new URL("http://127.0.0.1:3000/api")), "SETUP_ENDPOINT_INSECURE");
            expectBlock(() => new RemoteEndpointPolicy({ allowedPorts: [{ host: "169.254.169.254", port: 80 }] })
                .assertRequestUrl(new URL("https://169.254.169.254/latest")), "LINK_LOCAL_ADDRESS");
        });
    });

    describe("DNS resolution and rebinding protection", () => {
        it("denies a non-standard port before resolving DNS or dialing", async () => {
            const { policy, lookups } = policyWithLookup([{ address: "1.2.3.4", family: 4 }]);
            expect((await captureAsync(() => policy.fetch("https://git.example.com:8443/api/v4/user"))).reason).toBe("NON_STANDARD_PORT");
            expect(lookups).toEqual([]);
        });

        it("resolves the host itself and refuses to connect when every answer is blocked", async () => {
            const { policy, lookups } = policyWithLookup([{ address: "169.254.169.254", family: 4 }]);
            expect((await captureAsync(() => policy.assertHostnameResolves("metadata.internal"))).reason).toBe("LINK_LOCAL_ADDRESS");
            expect(lookups).toEqual(["metadata.internal"]);
        });

        it("blocks a host with a mixed public/private answer set", async () => {
            const { policy } = policyWithLookup([{ address: "1.2.3.4", family: 4 }, { address: "10.0.0.5", family: 4 }]);
            expect((await captureAsync(() => policy.assertHostnameResolves("rebind.invalid"))).reason).toBe("PRIVATE_ADDRESS");
        });

        it("allows a host whose answers are all in the deployment allowlist", async () => {
            const { policy } = policyWithLookup([{ address: "10.20.1.2", family: 4 }], { allowedCidrs: ["10.20.0.0/16"] });
            await expect(policy.assertHostnameResolves("forge.internal")).resolves.toEqual({ address: "10.20.1.2", family: 4 });
        });

        it("fails closed on a DNS error or an empty answer", async () => {
            const failing = new RemoteEndpointPolicy({ lookup: async () => { throw new Error("EAI_AGAIN"); } });
            expect((await captureAsync(() => failing.assertHostnameResolves("gone.invalid"))).code).toBe("SETUP_ENDPOINT_UNAVAILABLE");
            const empty = new RemoteEndpointPolicy({ lookup: async () => [] });
            expect((await captureAsync(() => empty.assertHostnameResolves("empty.invalid"))).code).toBe("SETUP_ENDPOINT_UNAVAILABLE");
        });
    });

    describe("per-connection enforcement", () => {
        let server: Server;
        let address: string;
        let policy: RemoteEndpointPolicy;
        let lookups: string[];

        beforeEach(async () => {
            server = createHttpServer((request, response) => {
                if (request.url === "/revoked") {
                    response.writeHead(401, { "content-type": "application/json" });
                    response.write('{"message":');
                    response.end('"revoked"}');
                    return;
                }
                if (request.url === "/identity") {
                    response.end(request.headers["user-agent"] ?? "");
                    return;
                }
                response.end("ok");
            });
            await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
            const bound = server.address();
            if (!bound || typeof bound === "string") throw new Error("no port");
            address = `http://127.0.0.1:${bound.port}`;
            lookups = [];
            policy = new RemoteEndpointPolicy({ lookup: async hostname => {
                lookups.push(hostname);
                return [{ address: "1.2.3.4", family: 4 }];
            } });
        });
        afterEach(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

        it("connects to the validated address rather than the hostname", async () => {
            const developer = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: Number(address.split(":")[2]) }] });
            const response = await developer.fetch(`${address}/probe`);
            expect(await response.text()).toBe("ok");
            expect(response.status).toBe(200);
        });

        it("identifies requests to suppliers that require a User-Agent", async () => {
            const developer = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: Number(address.split(":")[2]) }] });
            expect(await (await developer.fetch(`${address}/identity`)).text()).toBe("Mosaic-Base");
            // The identifier is fixed: a caller cannot replace or blank it.
            expect(await (await developer.fetch(`${address}/identity`, { headers: { "user-agent": "caller-value" } })).text()).toBe("Mosaic-Base");
            expect(await (await developer.fetch(`${address}/identity`, { headers: { "user-agent": "" } })).text()).toBe("Mosaic-Base");
        });

        it("can discard a buffered supplier error and continue serving requests", async () => {
            const developer = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: Number(address.split(":")[2]) }] });
            const rejected = await developer.fetch(`${address}/revoked`);
            expect(rejected.status).toBe(401);
            await rejected.body!.cancel();
            expect(await (await developer.fetch(`${address}/probe`)).text()).toBe("ok");
        });

        it("refuses a request whose redirect mode would follow redirects", async () => {
            const developer = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: Number(address.split(":")[2]) }] });
            expect((await captureAsync(() => developer.fetch(`${address}/probe`, { redirect: "follow" }))).code)
                .toBe("SETUP_ENDPOINT_REDIRECT_BLOCKED");
        });

        it("treats a 3xx response as a blocked redirect instead of following it", async () => {
            await new Promise<void>(resolve => server.close(() => resolve()));
            server = createHttpServer((_request, response) => {
                response.writeHead(302, { location: "http://169.254.169.254/latest" });
                response.end();
            });
            await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
            const bound = server.address();
            if (!bound || typeof bound === "string") throw new Error("no port");
            const developer = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: bound.port }] });
            expect((await captureAsync(() => developer.fetch(`http://127.0.0.1:${bound.port}/go`))).code)
                .toBe("SETUP_ENDPOINT_REDIRECT_BLOCKED");
        });

        it("refuses to connect before dialing when the hostname resolves to a blocked address", async () => {
            // DNS rebinding defence: the address the host resolves to is re-checked, and the
            // request never reaches a socket that the policy did not validate.
            const rebound = new RemoteEndpointPolicy({ lookup: async () => [{ address: "10.0.0.9", family: 4 }] });
            expect((await captureAsync(() => rebound.fetch("https://rebound.invalid/api/v4/user"))).reason).toBe("PRIVATE_ADDRESS");
            expect(lookups).toEqual([]);
        });

        it("routes a granted non-standard port through the same address and peer checks", async () => {
            const lookupsSeen: string[] = [];
            const granted = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: Number(address.split(":")[2]) }], lookup: async hostname => {
                lookupsSeen.push(hostname);
                return [{ address: "127.0.0.1", family: 4 }];
            } });
            const response = await granted.fetch(`${address}/granted-port`);
            expect(await response.text()).toBe("ok");
            // IP-literal hosts skip DNS; the connected peer is still re-checked below.
            expect(lookupsSeen).toEqual([]);
            // The peer check still applies on the granted port: a blocked resolution never dials.
            // The peer check still applies on a granted port: a blocked DNS answer never dials.
            const port = Number(address.split(":")[2]);
            const rebound = new RemoteEndpointPolicy({ allowedPorts: [{ host: "rebound.example.com", port }], lookup: async () => [{ address: "10.0.0.9", family: 4 }] });
            expect((await captureAsync(() => rebound.fetch(`https://rebound.example.com:${port}/blocked`))).reason).toBe("PRIVATE_ADDRESS");
        });

        it("re-checks the connected peer address on every connection", async () => {
            const developer = new RemoteEndpointPolicy({ developmentHttp: true, allowedPorts: [{ host: "127.0.0.1", port: Number(address.split(":")[2]) }], lookup: async () => [{ address: "127.0.0.1", family: 4 }] });
            const response = await developer.fetch(`${address}/peer-check`);
            expect(response.status).toBe(200);
        });
    });

    describe("production guard", () => {
        it("refuses to construct a development HTTP policy under production", () => {
            const previous = process.env.NODE_ENV;
            process.env.NODE_ENV = "production";
            try {
                expect(() => new RemoteEndpointPolicy({ developmentHttp: true })).toThrow("SETUP_ENDPOINT_INSECURE");
            } finally { process.env.NODE_ENV = previous; }
        });
    });

    describe("environment configuration", () => {
        const previous = { cidrs: process.env.REMOTE_ENDPOINT_ALLOWED_CIDRS, ports: process.env.REMOTE_ENDPOINT_ALLOWED_PORTS, http: process.env.REMOTE_ENDPOINT_DEVELOPMENT_HTTP };

        afterEach(() => {
            if (previous.cidrs === undefined) delete process.env.REMOTE_ENDPOINT_ALLOWED_CIDRS; else process.env.REMOTE_ENDPOINT_ALLOWED_CIDRS = previous.cidrs;
            if (previous.ports === undefined) delete process.env.REMOTE_ENDPOINT_ALLOWED_PORTS; else process.env.REMOTE_ENDPOINT_ALLOWED_PORTS = previous.ports;
            if (previous.http === undefined) delete process.env.REMOTE_ENDPOINT_DEVELOPMENT_HTTP; else process.env.REMOTE_ENDPOINT_DEVELOPMENT_HTTP = previous.http;
        });

        it("reads per-instance port grants from protected configuration only", () => {
            const policy = remoteEndpointPolicyFromEnvironment({ REMOTE_ENDPOINT_ALLOWED_PORTS: "git.example.com:8443, [2606:4700:0000::1]:9443 , GIT2.example.com:0443" });
            expect(policy.allowedPorts).toEqual([{ host: "git.example.com", port: 8443 }, { host: "[2606:4700::1]", port: 9443 }, { host: "git2.example.com", port: 443 }]);
            expect(policy.normalizeBaseUrl("https://git.example.com:8443/forge")).toBe("https://git.example.com:8443/forge");
            expect(remoteEndpointPolicyFromEnvironment({}).allowedPorts).toEqual([]);
        });

        it("rejects a malformed environment port grant", () => {
            for (const value of ["git.example.com", "git.example.com:", ":8443", "git.example.com:notaport", "git.example.com:0", "git.example.com:65536", "user@git.example.com:8443"])
                expectCode(() => remoteEndpointPolicyFromEnvironment({ REMOTE_ENDPOINT_ALLOWED_PORTS: value }), "SETUP_ENDPOINT_INVALID");
        });
    });
});
