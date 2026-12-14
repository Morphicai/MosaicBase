import {
    DeployHandle, DeployInput, DeploySupplierDriver, FailureSummary, HandshakeReport,
    StatusRead, SupplierCapabilities, SupplierDeploymentRead, SupplierTargetConfig,
} from "./supplier-contract";

/**
 * 内置 fake driver:契约全集的内存实现。
 *
 * 职责不是模拟任何真实供应商,而是给一致性套件与开发/测试一个
 * 不依赖外部环境的参照实现,并对冲「单一真实实现(Coolify)带来
 * 的抽象层味道泄漏」。真实 Driver 的行为分歧由套件用例暴露。
 */
export class FakeDeployDriver implements DeploySupplierDriver {
    readonly driverKey = "fake";
    readonly capabilities: SupplierCapabilities = {
        envInjection: true, healthCheck: true, rollback: true, failureSummary: true,
        persistentVolumes: true, gitDeployKey: true, prebuiltImage: true, managedCloud: false,
    };

    private apps = new Map<string, { input: DeployInput; stopped: boolean; fail: boolean }>();
    private deployments = new Map<string, { fail: boolean; tail: string[] }>();

    handshake(target: SupplierTargetConfig): Promise<HandshakeReport> {
        // fake://dead 模拟不可达实例,供套件的握手失败用例使用。
        if (target.baseUrl === "fake://dead") {
            return Promise.resolve({ ok: false, reason: "UNREACHABLE", capabilities: this.capabilities });
        }
        if (!target.baseUrl.startsWith("fake://")) {
            return Promise.resolve({ ok: false, reason: "UNREACHABLE", capabilities: this.capabilities });
        }
        if (!target.token) {
            return Promise.resolve({ ok: false, reason: "AUTH_FAILED", capabilities: this.capabilities });
        }
        return Promise.resolve({ ok: true, capabilities: { ...this.capabilities } });
    }

    ensureApp(target: SupplierTargetConfig, input: DeployInput): Promise<DeployHandle> {
        this.assertLive(target);
        const id = `fake-${input.appName}-${input.envName}`;
        if (!this.apps.has(id)) this.apps.set(id, { input, stopped: false, fail: false });
        return Promise.resolve({ supplierAppId: id, url: input.domains[0] ?? null });
    }

    deploy(target: SupplierTargetConfig, handle: DeployHandle, input: DeployInput): Promise<{ deploymentRef: string }> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        if (!app) throw new Error("APP_NOT_FOUND");
        app.input = input;
        app.stopped = false;
        const ref = `fakedep-${handle.supplierAppId}-${this.deployments.size + 1}`;
        const fail = input.envs["FAKE_FAIL_BUILD"] === "1";
        app.fail = fail;
        this.deployments.set(ref, {
            fail,
            tail: fail ? ["npm ERR! code ELIFECYCLE", "npm ERR! Failed at the install stage"] : [],
        });
        return Promise.resolve({ deploymentRef: ref });
    }

    readUrl(target: SupplierTargetConfig, handle: DeployHandle): Promise<string | null> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        return Promise.resolve(app ? app.input.domains[0] ?? null : null);
    }

    readStatus(target: SupplierTargetConfig, handle: DeployHandle): Promise<StatusRead> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        if (!app) throw new Error("APP_NOT_FOUND");
        // S3 语义:停止 ≠ 失败;fake 无 scale-to-zero,永不 sleeping。
        // 构建失败的部署投影为 failed(与真实供应商一致)。
        const state = app.stopped ? "stopped" : (app.fail ? "failed" : "healthy");
        const rawState = app.stopped ? "exited" : (app.fail ? "build-error" : "running");
        return Promise.resolve({ state, rawState, checkedAt: new Date() });
    }

    async readDeployment(target: SupplierTargetConfig, _handle: DeployHandle, deploymentRef: string): Promise<SupplierDeploymentRead> {
        this.assertLive(target);
        const deployment = this.deployments.get(deploymentRef);
        return { state: !deployment ? "unknown" : deployment.fail ? "failed" : "succeeded" };
    }

    readFailureSummary(_target: SupplierTargetConfig, _handle: DeployHandle, deploymentRef: string): Promise<FailureSummary | null> {
        const deployment = this.deployments.get(deploymentRef);
        if (!deployment || !deployment.fail) return Promise.resolve(null);
        return Promise.resolve({ stage: "install", tail: deployment.tail, fetchedAt: new Date() });
    }

    updateConfig(target: SupplierTargetConfig, handle: DeployHandle, input: DeployInput): Promise<void> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        if (!app) throw new Error("APP_NOT_FOUND");
        app.input = input;
        return Promise.resolve();
    }

    start(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        if (!app) throw new Error("APP_NOT_FOUND");
        app.stopped = false;
        return Promise.resolve();
    }

    stop(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        if (app) app.stopped = true;
        return Promise.resolve();
    }

    restart(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        this.assertLive(target);
        const app = this.apps.get(handle.supplierAppId);
        if (!app) throw new Error("APP_NOT_FOUND");
        app.stopped = false;
        return Promise.resolve();
    }

    remove(target: SupplierTargetConfig, handle: DeployHandle): Promise<void> {
        this.assertLive(target);
        this.apps.delete(handle.supplierAppId);
        return Promise.resolve();
    }

    /** 测试辅助:主动制造一次失败部署后的 stopped 态。 */
    forceStopped(handle: DeployHandle) {
        const app = this.apps.get(handle.supplierAppId);
        if (app) app.stopped = true;
    }

    private assertLive(target: SupplierTargetConfig) {
        if (target.baseUrl === "fake://dead") throw new Error("UNREACHABLE");
        if (!target.baseUrl.startsWith("fake://")) throw new Error("UNREACHABLE");
        if (!target.token) throw new Error("AUTH_FAILED");
    }
}
