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

const defaultInput: DeployInput = {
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

async function requireEventually(check: () => Promise<boolean>, timeoutMs: number, message: string): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        if (await check()) return;
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error(message);
        await new Promise(resolve => setTimeout(resolve, Math.min(1_000, remaining)));
    }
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
        input?: DeployInput;
        /** A real provider can accept deployment, stop and removal asynchronously. */
        settleTimeoutMs?: number;
        /** 在被测 Driver 上部署必败应用,返回 { handle, deploymentRef }。 */
        failingDeployment: (driver: DeploySupplierDriver) => Promise<{ handle: DeployHandle; deploymentRef: string }>;
    },
): Promise<ConsistencyResult> {
    const target = opts.target ?? defaultTarget;
    const unreachable = opts.unreachableTarget ?? defaultUnreachable;
    const suiteInput = opts.input ?? defaultInput;
    const settleTimeoutMs = opts.settleTimeoutMs ?? 0;
    const result: ConsistencyResult = { driverKey: driver.driverKey, cases: [], passed: false };
    let handle: DeployHandle | null = null;
    let deployRef: string | undefined;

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
        deployRef = ref;
    });

    await runCase(result, "S5:部署后 URL 可查", async () => {
        assert(handle, "previous case failed");
        const url = await driver.readUrl(target, handle!);
        assert(typeof url === "string" && url.length > 0, "url missing");
        const parsed = new URL(/^https?:\/\//i.test(url!) ? url! : `http://${url}`);
        assert(parsed.hostname === suiteInput.domains[0], `url mismatch: ${url}`);
    });

    await runCase(result, "S3:状态可读且归一化", async () => {
        assert(handle, "previous case failed");
        await requireEventually(async () => {
            if (settleTimeoutMs && deployRef) {
                const attempt = await driver.readDeployment(target, handle!, deployRef);
                if (attempt.state === "failed" || attempt.state === "cancelled") throw new Error(`Deploy ended in ${attempt.state}`);
                if (attempt.state !== "succeeded") return false;
            }
            const status = await driver.readStatus(target, handle!);
            return ["healthy", "unhealthy", "stopped", "sleeping", "failed"].includes(status.state) && status.checkedAt instanceof Date;
        }, settleTimeoutMs, "No normalized status was observed");
    });

    await runCase(result, "S3:停止 ≠ 失败", async () => {
        assert(handle, "previous case failed");
        await driver.stop(target, handle!);
        await requireEventually(async () => {
            const status = await driver.readStatus(target, handle!);
            return status.state === "stopped" || status.state === "sleeping";
        }, settleTimeoutMs, "Provider did not report stopped or sleeping");
    });

    await runCase(result, "S6:start/restart 操作既有实例", async () => {
        assert(handle, "previous case failed");
        await driver.start(target, handle!);
        await requireEventually(async () => {
            const status = await driver.readStatus(target, handle!);
            return status.state !== "stopped" && status.state !== "sleeping" && status.state !== "unknown";
        }, settleTimeoutMs, "Provider did not report a started runtime");
        await driver.restart(target, handle!);
        await requireEventually(async () => {
            const status = await driver.readStatus(target, handle!);
            return status.state !== "stopped" && status.state !== "sleeping" && status.state !== "unknown";
        }, settleTimeoutMs, "Provider did not report a restarted runtime");
    });

    await runCase(result, "S18:失败摘要拉取(MUST)", async () => {
        const { handle: failHandle, deploymentRef } = await opts.failingDeployment(driver);
        const attempt = await driver.readDeployment(target, failHandle, deploymentRef);
        if (attempt.state !== "failed") throw new Error("Attempt result is not failed");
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
        await requireEventually(async () => {
            try { await driver.readStatus(target, handle!); return false; }
            catch (error) {
                if (error instanceof Error && error.message === "APP_NOT_FOUND") return true;
                throw error;
            }
        }, settleTimeoutMs, "removed app still readable");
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
