import { CoolifyApiDriver, normalizeCoolifyStatus } from "../coolify-driver";
import { HttpTransport, SupplierHttpRequest } from "../http-transport";
import { fakeCoolifyApi } from "../testing/fake-coolify-transport";
import { runConsistencySuite } from "../../contract/consistency-suite";
import { DeployInput, SupplierTargetConfig } from "../../contract/supplier-contract";
import { generateKeyPairSync } from "node:crypto";
import { toAuthorizedKeyLine } from "../../codesource/ssh-public-key";

const TARGET: SupplierTargetConfig = {
    baseUrl: "http://coolify.test",
    token: "tok-123",
    config: { projectUuid: "proj-1", serverUuid: "srv-1" },
};
const UNREACHABLE: SupplierTargetConfig = { baseUrl: "http://unreachable.test", token: "tok-123", config: TARGET.config };

function brokenInput(): DeployInput {
    return {
        appName: "member-points-broken", envName: "prod",
        source: { type: "git", url: "https://git.example.com/team/broken.git", branch: "main" },
        build: { pack: "dockerfile" }, port: 3100,
        envs: {}, domains: ["broken.example.com"], volumes: [],
    };
}

describe("CoolifyApiDriver", () => {
    it("一致性套件对内存传输全绿(契约全集)", async () => {
        const driver = new CoolifyApiDriver(fakeCoolifyApi());
        const result = await runConsistencySuite(driver, {
            target: TARGET,
            unreachableTarget: UNREACHABLE,
            failingDeployment: async (d) => {
                const input = brokenInput();
                const handle = await d.ensureApp(TARGET, input);
                const { deploymentRef } = await d.deploy(TARGET, handle, input);
                return { handle, deploymentRef };
            },
        });
        const failed = result.cases.filter((c) => !c.passed);
        expect(failed).toEqual([]);
        expect(result.passed).toBe(true);
    });

    it("握手:token 无效为 AUTH_FAILED,网络错误为 UNREACHABLE", async () => {
        const driver = new CoolifyApiDriver(fakeCoolifyApi());
        const bad = await driver.handshake({ ...TARGET, token: "wrong" });
        expect(bad.ok).toBe(false);
        expect(bad.reason).toBe("AUTH_FAILED");
        const down = await driver.handshake(UNREACHABLE);
        expect(down.ok).toBe(false);
        expect(down.reason).toBe("UNREACHABLE");
    });

    it("git-deploykey:私钥经 security/keys 注入供应商,应用挂 private_key_uuid", async () => {
        const seen: SupplierHttpRequest[] = [];
        const inner = fakeCoolifyApi();
        const spy: HttpTransport = async (baseUrl, req) => { seen.push(req); return inner(baseUrl, req); };
        const driver = new CoolifyApiDriver(spy);
        const input: DeployInput = {
            ...brokenInput(), appName: "deploykey-app",
            source: { type: "git-deploykey", url: "https://git.example.com/team/priv.git", branch: "main", publicKey: "ssh-ed25519 AAAA", privateKey: "PRIVATE-KEY-PEM" },
        };
        await driver.ensureApp(TARGET, input);
        // 注册前先按描述查重(GET 幂等复用),创建体只出现在 POST 上。
        const keyCreate = seen.find((r) => r.path === "/api/v1/security/keys" && r.method === "POST");
        expect(keyCreate?.body).toMatchObject({ private_key: "PRIVATE-KEY-PEM" });
        const appCreate = seen.find((r) => r.path === "/api/v1/applications/private-deploy-key");
        expect(appCreate?.body).toMatchObject({ private_key_uuid: expect.any(String) });
        // 私钥不出现在应用创建体里(只以 uuid 引用)
        expect(JSON.stringify(appCreate?.body)).not.toContain("PRIVATE-KEY-PEM");
    });

    it("verifies the existing Coolify binding before reusing a managed repository key", async () => {
        const driver = new CoolifyApiDriver(fakeCoolifyApi());
        const key = generateKeyPairSync("ed25519", { privateKeyEncoding: { format: "pem", type: "pkcs8" }, publicKeyEncoding: { format: "pem", type: "spki" } });
        const source = { type: "git-deploykey" as const, url: "ssh://git@git.example.com/team/private.git", branch: "main",
            publicKey: toAuthorizedKeyLine(key.publicKey), privateKey: key.privateKey, managedKeyId: "version-a" };
        const input = { ...brokenInput(), appName: "managed-private", source };
        const handle = await driver.ensureApp(TARGET, input);
        expect(await driver.ensureApp(TARGET, input, handle)).toEqual(handle);
        await expect(driver.ensureApp(TARGET, { ...input, source: { ...source, managedKeyId: "version-b" } }, handle))
            .rejects.toThrow("MANAGED_REPO_SUPPLIER_BINDING_MISMATCH");
    });

    it("upserts hidden values and reuses a provider-prefixed persistent volume on redeploy", async () => {
        const wire = fakeCoolifyApi();
        const calls: SupplierHttpRequest[] = [];
        const driver = new CoolifyApiDriver((base, request) => {
            calls.push(request);
            return wire(base, request);
        });
        const input = { ...brokenInput(), envs: { CONFIG_VALUE: "$literal" }, volumes: [{ name: "keep", mount: "/data" }] };
        const handle = await driver.ensureApp(TARGET, input);
        await driver.updateConfig(TARGET, handle, input);
        await driver.updateConfig(TARGET, handle, { ...input, envs: { CONFIG_VALUE: "new" } });
        expect(calls.filter(x => x.path.endsWith("/envs/bulk")).map(x => x.body)).toEqual([
            { data: [{ key: "CONFIG_VALUE", value: "$literal", is_literal: true, is_shown_once: true }] },
            { data: [{ key: "CONFIG_VALUE", value: "new", is_literal: true, is_shown_once: true }] },
        ]);
        expect(calls.filter(x => x.method === "POST" && x.path.endsWith("/storages"))).toHaveLength(1);
    });

    it("uses exact start/stop/restart endpoints without substituting a deployment", async () => {
        const calls: SupplierHttpRequest[] = [];
        const wire = fakeCoolifyApi();
        const driver = new CoolifyApiDriver(async (base, request) => { calls.push(request); return wire(base, request); });
        const handle = await driver.ensureApp(TARGET, brokenInput());
        await driver.deploy(TARGET, handle, brokenInput());
        calls.length = 0;
        await driver.start(TARGET, handle);
        await driver.stop(TARGET, handle);
        await driver.restart(TARGET, handle);
        expect(calls.map(call => [call.method, call.path])).toEqual([
            ["POST", `/api/v1/applications/${handle.supplierAppId}/start`],
            ["POST", `/api/v1/applications/${handle.supplierAppId}/stop`],
            ["POST", `/api/v1/applications/${handle.supplierAppId}/restart`],
        ]);
        expect(calls.some(call => call.path.startsWith("/api/v1/deploy"))).toBe(false);

        const unavailable = new CoolifyApiDriver(async () => ({ status: 503, body: { secret: "not-returned" } }));
        await expect(unavailable.start(TARGET, handle)).rejects.toThrow("START_FAILED");
        await expect(unavailable.stop(TARGET, handle)).rejects.toThrow("STOP_FAILED");
        await expect(unavailable.restart(TARGET, handle)).rejects.toThrow("RESTART_FAILED");
        const lost = new CoolifyApiDriver(async () => { throw new Error("response lost"); });
        await expect(lost.restart(TARGET, handle)).rejects.toThrow("response lost");
    });

    it("供应商原始状态归一化:停止/休眠 ≠ 失败", async () => {
        expect(normalizeCoolifyStatus("running:healthy")).toBe("healthy");
        expect(normalizeCoolifyStatus("running:unhealthy")).toBe("unhealthy");
        expect(normalizeCoolifyStatus("running:starting")).toBe("unknown");
        expect(normalizeCoolifyStatus("exited:stopped")).toBe("stopped");
        expect(normalizeCoolifyStatus("degraded")).toBe("unhealthy");
        expect(normalizeCoolifyStatus("error")).toBe("failed");
        expect(normalizeCoolifyStatus("sleeping")).toBe("sleeping");
        expect(normalizeCoolifyStatus("weird")).toBe("unknown");
    });

    it("reads diagnostics from the matching attempt and strips credentials from its console link and summary", async () => {
        const handle = { supplierAppId: "app-1", url: null };
        const ref = "deployment-1";
        const wire: HttpTransport = async (_, request) => {
            expect(request.path).toBe("/api/v1/deployments/" + ref);
            return { status: 200, body: {
                deployment_uuid: ref, status: "failed", commit: "abc1234",
                deployment_url: "/project/p/environment/e/application/app-1/deployment/deployment-1?token=do-not-return",
                logs: JSON.stringify([{ output: "DATABASE_URL=never-return-this" }, { output: "Build command failed" }]),
            } };
        };
        const driver = new CoolifyApiDriver(wire);
        await expect(driver.readDeployment(TARGET, handle, ref)).resolves.toMatchObject({
            state: "failed", sourceRevision: "abc1234",
            consoleUrl: "http://coolify.test/project/p/environment/e/application/app-1/deployment/deployment-1",
        });
        await expect(driver.readFailureSummary(TARGET, handle, ref)).resolves.toMatchObject({
            tail: ["DATABASE_URL=[redacted]", "Build command failed"],
        });
    });

    it("isolates deployments of the same application in different environments", async () => {
        const driver = new CoolifyApiDriver(fakeCoolifyApi());
        const prod = await driver.ensureApp(TARGET, brokenInput());
        const staging = await driver.ensureApp(TARGET, { ...brokenInput(), envName: "staging" });
        expect(staging.supplierAppId).not.toBe(prod.supplierAppId);
        await expect(driver.ensureApp(TARGET, brokenInput(), prod)).resolves.toEqual(prod);
    });

    it("deploy ref 解析:真实形态 deployments[] 按 resource_uuid 匹配,顶层字段兜底", async () => {
        // 真实形态(Coolify 4.7.3):{ deployments: [{ message, resource_uuid, deployment_uuid }] }
        const realShape: HttpTransport = async (_baseUrl, req) => {
            if (req.method === "PATCH") return { status: 200, body: { uuid: "app-x" } };
            if (req.method === "GET" && req.path.includes("/storages")) return { status: 200, body: [] };
            if (req.method === "POST" && req.path.startsWith("/api/v1/deploy")) {
                return {
                    status: 200,
                    body: {
                        deployments: [
                            { message: "queued", resource_uuid: "other-app", deployment_uuid: "dep-other" },
                            { message: "queued", resource_uuid: "app-x", deployment_uuid: "dep-mine" },
                        ],
                    },
                };
            }
            return { status: 404, body: {} };
        };
        const driver = new CoolifyApiDriver(realShape);
        const input = brokenInput();
        const handle = { supplierAppId: "app-x", url: null };
        const got = await driver.deploy(TARGET, handle, input);
        expect(got.deploymentRef).toBe("dep-mine");

        // 顶层 deployment_uuid 兜底(旧假件/其它网关形态)
        const legacy: HttpTransport = async (_baseUrl, req) => {
            if (req.method === "PATCH") return { status: 200, body: {} };
            if (req.method === "GET" && req.path.includes("/storages")) return { status: 200, body: [] };
            return { status: 200, body: { deployment_uuid: "dep-top" } };
        };
        const got2 = await new CoolifyApiDriver(legacy).deploy(TARGET, handle, input);
        expect(got2.deploymentRef).toBe("dep-top");

        // 完全没有 ref → DEPLOY_REF_MISSING
        const empty: HttpTransport = async (_baseUrl, req) => {
            if (req.method === "PATCH") return { status: 200, body: {} };
            if (req.method === "GET" && req.path.includes("/storages")) return { status: 200, body: [] };
            return { status: 200, body: { deployments: [{ message: "queued", resource_uuid: "app-x" }] } };
        };
        await expect(new CoolifyApiDriver(empty).deploy(TARGET, handle, input)).rejects.toThrow("DEPLOY_REF_MISSING");
    });
});
