import { CoolifyApiDriver, normalizeCoolifyStatus } from "../coolify-driver";
import { HttpTransport, SupplierHttpRequest } from "../http-transport";
import { fakeCoolifyApi } from "../testing/fake-coolify-transport";
import { runConsistencySuite } from "../../contract/consistency-suite";
import { DeployInput, SupplierTargetConfig } from "../../contract/supplier-contract";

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

    it("供应商原始状态归一化:停止/休眠 ≠ 失败", async () => {
        expect(normalizeCoolifyStatus("running:healthy")).toBe("healthy");
        expect(normalizeCoolifyStatus("running:unhealthy")).toBe("unhealthy");
        expect(normalizeCoolifyStatus("exited:stopped")).toBe("stopped");
        expect(normalizeCoolifyStatus("degraded")).toBe("unhealthy");
        expect(normalizeCoolifyStatus("error")).toBe("failed");
        expect(normalizeCoolifyStatus("sleeping")).toBe("sleeping");
        expect(normalizeCoolifyStatus("weird")).toBe("unknown");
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
