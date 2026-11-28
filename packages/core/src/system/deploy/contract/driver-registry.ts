import { DeploySupplierDriver } from "./supplier-contract";
import { ConsistencyResult, runConsistencySuite } from "./consistency-suite";
import { FakeDeployDriver } from "./fake-driver";

/**
 * Driver 注册表:实现先过一致性套件再注册(openspec deploy-supplier-contract)。
 * L2 控制面只认这里的 driverKey,不 import 任何具体 Driver 的类型细节。
 */
export class DeployDriverRegistry {
    private drivers = new Map<string, DeploySupplierDriver>();

    constructor(fake: DeploySupplierDriver = new FakeDeployDriver()) {
        // fake driver 是默认实现,天然合规,直接进表。
        this.drivers.set(fake.driverKey, fake);
    }

    /**
     * 注册新 Driver:先跑一致性套件(套件所需的 target 与必败部署由
     * Driver 作者提供),不过套件的实现拒绝注册。
     */
    async register(
        driver: DeploySupplierDriver,
        suite: Parameters<typeof runConsistencySuite>[1],
    ): Promise<{ registered: boolean; result: ReturnType<typeof runConsistencySuite> extends Promise<infer R> ? R : never }> {
        const report = await runConsistencySuite(driver, suite);
        if (!report.passed) return { registered: false, result: report };
        if (this.drivers.has(driver.driverKey)) throw new Error(`driver already registered: ${driver.driverKey}`);
        this.drivers.set(driver.driverKey, driver);
        return { registered: true, result: report };
    }

    /**
     * 用通过的套件报告注册真实实现(启动自检/CI 报告)。
     * 与 register() 同一门禁:报告不过的实现拒绝进表。
     */
    registerVerified(driver: DeploySupplierDriver, report: ConsistencyResult): void {
        if (!report.passed) throw new Error(`consistency suite not passed for ${driver.driverKey}`);
        if (this.drivers.has(driver.driverKey)) throw new Error(`driver already registered: ${driver.driverKey}`);
        this.drivers.set(driver.driverKey, driver);
    }

    get(driverKey: string): DeploySupplierDriver | undefined {
        return this.drivers.get(driverKey);
    }

    list(): string[] {
        return [...this.drivers.keys()];
    }
}
