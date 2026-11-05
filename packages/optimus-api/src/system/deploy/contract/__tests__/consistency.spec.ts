import { FakeDeployDriver } from "../fake-driver";
import { runConsistencySuite } from "../consistency-suite";
import { DeployDriverRegistry } from "../driver-registry";
import { DeployInput, DeploySupplierDriver, SupplierTargetConfig } from "../supplier-contract";

const target: SupplierTargetConfig = { baseUrl: "fake://local", token: "test-token" };

/** fake driver 的必败部署:FAKE_FAIL_BUILD=1 触发 install 阶段失败。 */
async function failingDeployment(driver: DeploySupplierDriver) {
    const failingInput: DeployInput = {
        appName: "doomed", envName: "prod",
        source: { type: "git", url: "https://git.example.com/team/doomed.git" },
        build: { pack: "dockerfile" },
        envs: { FAKE_FAIL_BUILD: "1" }, domains: [], volumes: [],
    };
    const handle = await driver.ensureApp(target, failingInput);
    const { deploymentRef } = await driver.deploy(target, handle, failingInput);
    return { handle, deploymentRef };
}

describe("deploy supplier contract consistency suite", () => {
    it("fake driver 通过一致性套件全用例", async () => {
        const result = await runConsistencySuite(new FakeDeployDriver(), { target, failingDeployment });
        const failed = result.cases.filter((c) => !c.passed);
        expect(failed).toEqual([]);
        expect(result.passed).toBe(true);
    });

    it("S18 缺失的 Driver 套件不通过且注册被拒", async () => {
        const broken = new FakeDeployDriver();
        (broken as unknown as { capabilities: object }).capabilities = {
            ...broken.capabilities, failureSummary: false,
        };
        const registry = new DeployDriverRegistry();
        const { registered, result } = await registry.register(broken, { target, failingDeployment });
        expect(registered).toBe(false);
        expect(result.passed).toBe(false);
    });

    it("注册表:未过套件的 Driver 不可注册;fake 默认可用", async () => {
        const registry = new DeployDriverRegistry();
        expect(registry.list()).toContain("fake");
        expect(registry.get("fake")?.driverKey).toBe("fake");
        // 直接注册不经套件的路径不存在——register 是唯一入口且强制跑套件。
    });

    it("S3 语义:停止不等于失败;fake 无 scale-to-zero 永不 sleeping", async () => {
        const driver = new FakeDeployDriver();
        const input: DeployInput = {
            appName: "app", envName: "prod",
            source: { type: "image", image: "nginx:alpine" },
            build: { pack: "dockerfile" }, envs: {}, domains: [], volumes: [],
        };
        const handle = await driver.ensureApp(target, input);
        await driver.deploy(target, handle, input);
        expect((await driver.readStatus(target, handle)).state).toBe("healthy");
        await driver.stop(target, handle);
        const stopped = await driver.readStatus(target, handle);
        expect(stopped.state).toBe("stopped");
        expect(stopped.state).not.toBe("failed");
        expect(stopped.state).not.toBe("sleeping");
    });
});
