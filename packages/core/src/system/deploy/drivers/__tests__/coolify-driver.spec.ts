import { CoolifyApiDriver, normalizeCoolifyStatus } from "../coolify-driver";
import { HttpTransport, SupplierHttpRequest } from "../http-transport";
import { fakeCoolifyApi } from "../testing/fake-coolify-transport";
import { runConsistencySuite } from "../../contract/consistency-suite";
import { DeployInput, SupplierTargetConfig } from "../../contract/supplier-contract";
import { generateKeyPairSync } from "node:crypto";
import { toAuthorizedKeyLine } from "../../codesource/ssh-public-key";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../coolify-descriptor";
import { DeployDriverRegistry } from "../../contract/driver-registry";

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
    it("publishes complete production onboarding metadata only after the consistency registration gate", () => {
        const registry = new DeployDriverRegistry();
        const driver = new CoolifyApiDriver();
        expect(registry.listProductionDescriptors()).toEqual([]);
        expect(() => registry.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: false }, COOLIFY_TARGET_DRIVER_DESCRIPTOR))
            .toThrow("consistency suite not passed");
        expect(registry.listProductionDescriptors()).toEqual([]);
        registry.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
        expect(registry.listProductionDescriptors()).toEqual([COOLIFY_TARGET_DRIVER_DESCRIPTOR]);
        expect(registry.describe("coolify-api")?.optionsSchema).toEqual(COOLIFY_TARGET_DRIVER_DESCRIPTOR.optionsSchema);
        expect(registry.describe("fake")?.exposure).toBe("test-only");
    });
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

    it("leaves an origin-only resource without proxy domains and retains the approved proxy host on an existing resource", async () => {
        const calls: SupplierHttpRequest[] = [];
        const wire = fakeCoolifyApi();
        const driver = new CoolifyApiDriver(async (base, req) => {
            calls.push(req);
            if (req.path === "/api/v1/applications/old" && req.method === "GET")
                return { status: 200, body: { uuid: "old", fqdn: "https://old.example.com:8443,http://unused.example.com" } };
            if (req.path === "/api/v1/applications/old" && req.method === "PATCH") return { status: 200, body: {} };
            return wire(base, req);
        });
        const input = { ...brokenInput(), domains: [] };
        const handle = await driver.ensureApp(TARGET, input);
        const create = calls.find(req => req.method === "POST" && req.path === "/api/v1/applications/public");
        expect(create?.body).toMatchObject({ domains: "", autogenerate_domain: false });
        await driver.updateConfig(TARGET, handle, input);
        expect(calls.at(-1)?.body).toMatchObject({ domains: "" });
        await driver.updateConfig(TARGET, { supplierAppId: "old", url: null }, { ...input, protectedProxyDomain: "old.example.com" });
        expect(calls.at(-1)?.body).toMatchObject({ domains: "https://old.example.com:8443" });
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

    it("binds an attempt's numeric application ID through a read-only application lookup", async () => {
        const sha = "a".repeat(40);
        const response = { deployment_uuid: "ref-1", status: "finished", application_id: 123, commit: sha };
        const wire: HttpTransport = async (_, request) => request.path.includes("/deployments/")
            ? { status: 200, body: response }
            : { status: 200, body: { uuid: "app-1", id: 123 } };
        const driver = new CoolifyApiDriver(wire);
        const handle = { supplierAppId: "app-1", url: null };
        await expect(driver.readDeployment(TARGET, handle, "ref-1")).resolves.toMatchObject({ applicationMatch: "matched", sourceRevision: sha });
        response.application_id = 456;
        await expect(driver.readDeployment(TARGET, handle, "ref-1")).resolves.toMatchObject({ applicationMatch: "mismatched" });
        await expect(driver.readDeployment(TARGET, handle, "ref-2")).rejects.toThrow("DEPLOYMENT_REF_MISMATCH");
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

    it("按名查找应用只读取目标项目与环境的详情，不下载团队级应用列表", async () => {
        const seen: SupplierHttpRequest[] = [];
        const inner = fakeCoolifyApi();
        const driver = new CoolifyApiDriver(async (base, request) => { seen.push(request); return inner(base, request); });
        const first = await driver.ensureApp(TARGET, brokenInput());
        seen.length = 0;
        expect(await driver.ensureApp(TARGET, brokenInput())).toEqual(first);
        // 2026-12-11 实测：团队级列表在慢链路上超过 GET 上限，部署落为 unknown。
        expect(seen.some((r) => r.path === "/api/v1/applications")).toBe(false);
        expect(seen.map((r) => `${r.method} ${r.path}`)).toEqual(["GET /api/v1/projects/proj-1/prod", `GET /api/v1/applications/${first.supplierAppId}`]);
    });

    it("应用查找以环境详情为准：环境不存在则创建，名称不符不复用，读取失败不创建", async () => {
        const calls: SupplierHttpRequest[] = [];
        let environmentStatus = 404;
        let listed: { uuid: string; name: string }[] = [];
        let duplicate = false;
        const wire: HttpTransport = async (_base, req) => {
            calls.push(req);
            if (req.method === "GET" && req.path === "/api/v1/projects/proj-1/prod")
                return environmentStatus === 200 ? { status: 200, body: { name: "prod", applications: listed } }
                    : { status: environmentStatus, body: { message: "Environment not found." } };
            if (req.method === "GET" && req.path === "/api/v1/projects/proj-1/environments") return { status: 200, body: [{ name: "prod" }] };
            if (req.method === "POST" && req.path === "/api/v1/applications/public")
                return duplicate ? { status: 422, body: { message: "Validation failed." } } : { status: 201, body: { uuid: "app-created" } };
            if (req.method === "GET" && req.path.startsWith("/api/v1/applications/"))
                return { status: 200, body: listed.find((row) => req.path.endsWith(`/${row.uuid}`)) ?? {} };
            return { status: 404, body: {} };
        };
        const driver = new CoolifyApiDriver(wire);
        const creates = () => calls.filter((r) => r.method === "POST").length;

        expect(await driver.ensureApp(TARGET, brokenInput())).toEqual({ supplierAppId: "app-created", url: null });
        const createdName = String((calls.find((r) => r.method === "POST")!.body as { name: string }).name);

        environmentStatus = 200;
        listed = [{ uuid: "app-other", name: `${createdName}-elsewhere` }];
        expect(await driver.ensureApp(TARGET, brokenInput())).toEqual({ supplierAppId: "app-created", url: null });
        expect(creates()).toBe(2);

        listed = [{ uuid: "app-existing", name: createdName }];
        expect(await driver.ensureApp(TARGET, brokenInput())).toEqual({ supplierAppId: "app-existing", url: null });
        expect(creates()).toBe(2);

        environmentStatus = 500;
        await expect(driver.ensureApp(TARGET, brokenInput())).rejects.toThrow("LOOKUP_APP_FAILED");
        expect(creates()).toBe(2);

        environmentStatus = 200;
        duplicate = true;
        listed = [];
        const before = creates();
        const adopted = driver.ensureApp(TARGET, brokenInput());
        listed = [{ uuid: "app-winner", name: createdName }];
        expect(await adopted).toEqual({ supplierAppId: "app-winner", url: null });
        expect(creates()).toBe(before + 1);
    });

    it("环境详情形状异常或同名条目无法识别时中止查找，不创建应用", async () => {
        let applications: unknown;
        let status = 404;
        const calls: SupplierHttpRequest[] = [];
        const driver = new CoolifyApiDriver(async (_base, req) => {
            calls.push(req);
            if (req.method === "GET" && req.path === "/api/v1/projects/proj-1/prod")
                return status === 404 ? { status: 404, body: {} } : { status, body: { name: "prod", applications } };
            if (req.method === "GET" && req.path === "/api/v1/projects/proj-1/environments") return { status: 200, body: [{ name: "prod" }] };
            if (req.method === "POST") return { status: 201, body: { uuid: "app-1" } };
            return { status: 404, body: {} };
        });
        await driver.ensureApp(TARGET, brokenInput());
        const name = String((calls.find(r => r.method === "POST")!.body as { name: string }).name);
        status = 200;
        // Only a trusted empty or clearly unmatched list may lead to a create.
        for (const shape of [undefined, { name: "prod" }, [{ name }], [{ name, uuid: 12 }], [{ name, uuid: "" }], [{ name, uuid: "  " }],
            [{ name, uuid: "app-a" }, { name, uuid: "app-b" }]]) {
            applications = shape;
            calls.length = 0;
            await expect(driver.ensureApp(TARGET, brokenInput())).rejects.toThrow("LOOKUP_APP_FAILED");
            expect(calls.some((r) => r.method === "POST")).toBe(false);
        }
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

    it("healthcheck: 声明 healthCheckPath 时在创建与更新中固定 IPv4 回环 host 与端口", async () => {
        const requests: SupplierHttpRequest[] = [];
        const inner = fakeCoolifyApi();
        const driver = new CoolifyApiDriver(async (baseUrl, req) => {
            requests.push(req);
            return inner(baseUrl, req);
        });
        const withHealth: DeployInput = {
            ...brokenInput(),
            appName: "alpine-health-app",
            port: 8186,
            healthCheckPath: "/health",
        };
        const handle = await driver.ensureApp(TARGET, withHealth);
        await driver.updateConfig(TARGET, handle, withHealth);
        const createWithHealth = requests.find((req) => req.method === "POST" && req.path === "/api/v1/applications/public");
        const patchWithHealth = requests.find((req) => req.method === "PATCH" && req.path === `/api/v1/applications/${handle.supplierAppId}`);
        const expected = {
            health_check_enabled: true,
            health_check_path: "/health",
            health_check_host: "127.0.0.1",
            health_check_port: "8186",
        };
        expect(createWithHealth?.body).toMatchObject(expected);
        expect(patchWithHealth?.body).toMatchObject(expected);

        requests.length = 0;
        const withoutHealth = brokenInput();
        const handleWithout = await driver.ensureApp(TARGET, withoutHealth);
        await driver.updateConfig(TARGET, handleWithout, withoutHealth);
        const createWithout = requests.find((req) => req.method === "POST" && req.path === "/api/v1/applications/public");
        const patchWithout = requests.find((req) => req.method === "PATCH" && req.path === `/api/v1/applications/${handleWithout.supplierAppId}`);
        for (const payload of [createWithout?.body as Record<string, unknown>, patchWithout?.body as Record<string, unknown>]) {
            expect(payload).not.toHaveProperty("health_check_enabled");
            expect(payload).not.toHaveProperty("health_check_host");
            expect(payload).not.toHaveProperty("health_check_port");
        }
    });
});
