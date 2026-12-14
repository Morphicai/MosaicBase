import { DeploySupplierDriver } from "./supplier-contract";
import { ConsistencyResult, runConsistencySuite } from "./consistency-suite";
import { FakeDeployDriver } from "./fake-driver";
import type { TargetDriverDescriptor } from "./target-driver-descriptor";

const FAKE_DESCRIPTOR: TargetDriverDescriptor = {
    driverKey: "fake", displayName: "Fake deployment driver", exposure: "test-only", strategy: "access-token",
    capabilities: {
        envInjection: true, healthCheck: true, rollback: true, failureSummary: true,
        persistentVolumes: true, gitDeployKey: true, prebuiltImage: true, managedCloud: false,
    },
    optionsSchema: {
        type: "object", additionalProperties: false,
        properties: {
            driverKey: { const: "fake" }, strategy: { const: "access-token" },
            options: {
                type: "object", additionalProperties: false,
                properties: { name: { type: "string" }, baseUrl: { const: "fake://local" } },
                required: ["name", "baseUrl"],
            },
        },
        required: ["driverKey", "strategy", "options"],
    },
    instanceConstraints: { requiresHttps: false, allowsSelfHosted: false, allowsPrivateNetwork: true, externalCallbackAvailable: false },
};

/** Only implementations passing the consistency gate can publish a driver descriptor. */
export class DeployDriverRegistry {
    private drivers = new Map<string, DeploySupplierDriver>();
    private descriptors = new Map<string, TargetDriverDescriptor>();

    constructor(fake: DeploySupplierDriver = new FakeDeployDriver()) {
        this.drivers.set(fake.driverKey, fake);
        this.descriptors.set(fake.driverKey, FAKE_DESCRIPTOR);
    }

    async register(
        driver: DeploySupplierDriver,
        suite: Parameters<typeof runConsistencySuite>[1],
        descriptor: TargetDriverDescriptor,
    ): Promise<{ registered: boolean; result: ReturnType<typeof runConsistencySuite> extends Promise<infer R> ? R : never }> {
        const report = await runConsistencySuite(driver, suite);
        if (!report.passed) return { registered: false, result: report };
        this.assertDescriptor(driver, descriptor);
        this.assertAbsent(driver.driverKey);
        this.drivers.set(driver.driverKey, driver);
        this.descriptors.set(driver.driverKey, clone(descriptor));
        return { registered: true, result: report };
    }

    registerVerified(driver: DeploySupplierDriver, report: ConsistencyResult, descriptor: TargetDriverDescriptor): void {
        if (!report.passed) throw new Error(`consistency suite not passed for ${driver.driverKey}`);
        this.assertDescriptor(driver, descriptor);
        this.assertAbsent(driver.driverKey);
        this.drivers.set(driver.driverKey, driver);
        this.descriptors.set(driver.driverKey, clone(descriptor));
    }

    get(driverKey: string): DeploySupplierDriver | undefined {
        return this.drivers.get(driverKey);
    }

    describe(driverKey: string): TargetDriverDescriptor | undefined {
        const descriptor = this.descriptors.get(driverKey);
        return descriptor ? clone(descriptor) : undefined;
    }

    list(): string[] {
        return [...this.drivers.keys()];
    }

    listProductionDescriptors(): TargetDriverDescriptor[] {
        return [...this.descriptors.values()]
            .filter(descriptor => descriptor.exposure === "production")
            .map(clone);
    }

    private assertDescriptor(driver: DeploySupplierDriver, descriptor: TargetDriverDescriptor): void {
        if (descriptor.driverKey !== driver.driverKey || JSON.stringify(descriptor.capabilities) !== JSON.stringify(driver.capabilities))
            throw new Error(`driver descriptor mismatch: ${driver.driverKey}`);
        if (descriptor.exposure === "production" && !driver.onboardingConfig)
            throw new Error(`production driver does not support onboarding: ${driver.driverKey}`);
        if (descriptor.optionsSchema?.additionalProperties !== false) throw new Error(`driver options schema must be closed: ${driver.driverKey}`);
    }

    private assertAbsent(driverKey: string): void {
        if (this.drivers.has(driverKey)) throw new Error(`driver already registered: ${driverKey}`);
    }
}

function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
