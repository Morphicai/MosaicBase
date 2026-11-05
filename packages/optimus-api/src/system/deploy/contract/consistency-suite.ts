import { DeployHandle, DeployInput, DeploySupplierDriver, SupplierCapabilities, SupplierTargetConfig } from "./supplier-contract";

/**
 * 一致性测试套件:与供应商无关的契约用例集(方案 D2)。
 *
 * 对 fake driver 与每个真实 Driver 跑同一组用例;「实现先过套件再注册」
 * 由 DeployDriverRegistry 强制。任何真实 Driver 接入时新增的分歧应先
 * 变成套件用例,再决定是契约演进(只加不减)还是 Driver 适配。
 */
export interface ConsistencyResult {
    driverKey: string;
    cases: { name: string; passed: boolean; error?: string }[];
    passed: boolean;
}

const suiteInput: DeployInput = {
    appName: "member-points", envName: "prod",
    source: { type: "git", url: "https://git.example.com/team/member-points.git", branch: "main" },
    build: { pack: "dockerfile" },
    port: 3100, healthCheckPath: "/healthz",
    envs: { INTERNAL_TOKEN: "tok", DATABASE_URL: "sqlite:////app/data/app.db" },
    domains: ["points.example.com"],
    volumes: [{ name: "data", mount: "/app/data" }],
};

async function runCase(result: ConsistencyResult, name: string, body: () => Promise<void>) {
    try {
        await body();
        result.cases.push({ name, passed: true });
    } catch (error) {
        result.cases.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    }
}

function assert(condition: unknown, message: string): void {
    if (!condition) throw new Error(message);
}

/**
 * 契约全集用例。`failingDeployment` 由 Driver 作者提供:部署一个真实会失败
 * 的应用并返回其部署引用——S18 是 MUST,必须用真失败证明,不能用约定 env。
 */
export async function runConsistencySuite(
    driver: DeploySupplierDriver,
    opts: {
        target?: SupplierTargetConfig;
        unreachableTarget?: SupplierTargetConfig;
        /** 在被测 Driver 上部署必败应用,返回 { handle, deploymentRef }。 */
        failingDeployment: (driver: DeploySupplierDriver) => Promise<{ handle: DeployHandle; deploymentRef: string }>;
    },
): Promise<ConsistencyResult> {
    const target = opts.target ?? defaultTarget;
    const unreachable = opts.unreachableTarget ?? defaultUnreachable;
    const result: ConsistencyResult = { driverKey: driver.driverKey, cases: [], passed: false };
    let handle: DeployHandle | null = null;

    await runCase(result, "S4:握手成功并产出能力快照", async () => {
        const report = await driver.handshake(target);
        assert(report.ok, "handshake failed: " + (report.reason ?? "unknown"));
        assertCapabilities(report.capabilities);
    });

    await runCase(result, "S4:不可达目标握手失败且原因可见", async () => {
        const report = await driver.handshake(unreachable);
        assert(!report.ok, "unreachable target must not handshake ok");
        assert(typeof report.reason === "string" && report.reason.length > 0, "failure reason missing");
    });

    await runCase(result, "S1+S6:ensureApp 幂等创建", async () => {
        const first = await driver.ensureApp(target, suiteInput);
        const second = await driver.ensureApp(target, suiteInput);
        assert(first.supplierAppId === second.supplierAppId, "ensureApp not idempotent");
        handle = first;
    });

    await runCase(result, "S1:deploy 返回部署引用", async () => {
        assert(handle, "previous case failed");
        const { deploymentRef: ref } = await driver.deploy(target, handle!, suiteInput);
        assert(typeof ref === "string" && ref.length > 0, "deploymentRef missing");
    });

    await runCase(result, "S5:部署后 URL 可查", async () => {
        assert(handle, "previous case failed");
        const url = await driver.readUrl(target, handle!);
        assert(url === suiteInput.domains[0], `url mismatch: ${url}`);
    });

    await runCase(result, "S3:状态可读且归一化", async () => {
        assert(handle, "previous case failed");
        const status = await driver.readStatus(target, handle!);
        assert(["healthy", "unhealthy", "stopped", "sleeping", "failed"].includes(status.state), `unmapped state: ${status.state}`);
        assert(status.checkedAt instanceof Date, "checkedAt missing");
    });

    await runCase(result, "S3:停止 ≠ 失败", async () => {
        assert(handle, "previous case failed");
        await driver.stop(target, handle!);
        const status = await driver.readStatus(target, handle!);
        assert(status.state === "stopped" || status.state === "sleeping", `stopped app must not read failed/unhealthy: ${status.state}`);
    });

    await runCase(result, "S18:失败摘要拉取(MUST)", async () => {
        const { handle: failHandle, deploymentRef } = await opts.failingDeployment(driver);
        const summary = await driver.readFailureSummary(target, failHandle, deploymentRef);
        assert(summary !== null, "failure summary must be readable for failed deployment");
        assert(Array.isArray(summary!.tail) && summary!.tail.length > 0, "tail summary empty");
    });

    await runCase(result, "S7/S19:updateConfig 后状态仍可读", async () => {
        assert(handle, "previous case failed");
        const updated = { ...suiteInput, envs: { ...suiteInput.envs, PAGE_SIZE: "20" } };
        await driver.updateConfig(target, handle!, updated);
        const status = await driver.readStatus(target, handle!);
        assert(status.checkedAt instanceof Date, "status unreadable after update");
    });

    await runCase(result, "S6:remove 后资源收尾", async () => {
        assert(handle, "previous case failed");
        await driver.remove(target, handle!);
        try {
            await driver.readStatus(target, handle!);
            throw new Error("removed app still readable");
        } catch (expected) {
            assert(expected instanceof Error && expected.message !== "removed app still readable", "removed app still readable");
        }
    });

    result.passed = result.cases.every((c) => c.passed);
    return result;
}

function assertCapabilities(capabilities: SupplierCapabilities) {
    // S18 是 MUST:声明为 false 的 Driver 不配当供应商。
    if (capabilities.failureSummary !== true) throw new Error("S18 failureSummary is MUST");
    // S2:git-deploykey 与 image 至少一种。
    if (!capabilities.gitDeployKey && !capabilities.prebuiltImage) throw new Error("S2 requires git-deploykey or image");
}

const defaultTarget: SupplierTargetConfig = { baseUrl: "fake://local", token: "test-token" };
const defaultUnreachable: SupplierTargetConfig = { baseUrl: "fake://dead", token: "test-token" };
