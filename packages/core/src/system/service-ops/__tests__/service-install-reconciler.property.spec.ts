/**
 * Install_Reconciler 的判断表、失败/成功状态机、HTTP 状态码分类，以及
 * 安装调用的固定路径/method/无凭据头。
 *
 * 解析层（`install` 声明识别、`installFingerprint()` 判等）在
 * `manifest.parser.spec.ts` 里钉住了，这里只测 `reconcileOne()`/
 * `callInstallEndpoint()` 这一层——mock `fetch`，mock repository。
 *
 * mock 形状 = op_sys_service_registry 专表实体行(平铺字段)，与
 * `service-manifest.service.spec.ts` 的 `mkRepo` 同构。
 */
import fc from "fast-check";
import {
    ServiceInstallReconcilerService,
    type InstallStatus,
} from "../service-install-reconciler.service";

/** required:true 恒定指纹（installFingerprint() 的实现细节：只对 {required:true} 算哈希） */
const FIXED_REQUIRED_TRUE_FP = require("crypto")
    .createHash("sha256")
    .update(JSON.stringify({ required: true }))
    .digest("hex");

const mkRow = (over: Record<string, unknown> = {}) =>
    ({
        key: "partner-service",
        name: "合伙人服务",
        baseUrl: "http://svc:8100",
        enabled: true,
        entryType: "embed",
        manifest: null,
        installStatus: "not_declared" as InstallStatus,
        installFingerprint: null,
        installedAt: null,
        installFailedAt: null,
        installError: null,
        ...over,
    }) as any;

const ALL_INSTALL_STATUSES: InstallStatus[] = ["not_declared", "pending", "in_progress", "installed", "failed"];

/** repo.update 把补丁并进内存行，模拟真实 UPDATE 后再查到的效果 */
const mkRepo = (row: any) => ({
    update: jest.fn().mockImplementation(async (_where: any, patch: Record<string, unknown>) => {
        Object.assign(row, patch);
        return { affected: 1 };
    }),
});

const svc = (repo: any) => new ServiceInstallReconcilerService(repo);

/** 把全局 fetch 换成给定的响应 */
function stubFetch(impl: (url: string, init?: any) => any) {
    (global as any).fetch = jest.fn().mockImplementation((url: string, init?: any) => Promise.resolve(impl(url, init)));
}
const httpRes = (status: number) => ({ ok: status >= 200 && status < 300, status });

afterEach(() => {
    delete (global as any).fetch;
    jest.restoreAllMocks();
});

describe("Property 3: Reconciler 触发判断是 (指纹是否相等, installStatus) 的纯函数（Requirements 2.2, 3.2, 3.3）", () => {
    it("触发与否严格符合判断表：desiredFp===null 不触发；in_progress 不触发；指纹相等不触发；否则触发且仅触发一次", async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom(...ALL_INSTALL_STATUSES),
                fc.boolean(), // desired 是否声明 required:true
                fc.option(fc.string(), { nil: null }), // 当前 installFingerprint(任意字符串或 null)
                async (installStatus, desiredRequired, currentFp) => {
                    const row = mkRow({
                        installStatus,
                        installFingerprint: currentFp,
                        manifest: desiredRequired ? { install: { required: true } } : null,
                    });
                    const repo = mkRepo(row);
                    stubFetch(() => httpRes(200));

                    await svc(repo).reconcileOne(row);

                    const desiredFp = desiredRequired ? FIXED_REQUIRED_TRUE_FP : null;
                    const shouldTrigger =
                        desiredFp !== null && installStatus !== "in_progress" && desiredFp !== currentFp;

                    const fetchMock = (global as any).fetch as jest.Mock;
                    expect(fetchMock.mock.calls.length).toBe(shouldTrigger ? 1 : 0);
                },
            ),
            { numRuns: 100 },
        );
    });

    it("desiredFp===null 且当前状态非 not_declared 时状态归位为 not_declared，不产生网络调用", async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.constantFrom("pending", "in_progress", "installed", "failed" as InstallStatus),
                async (installStatus) => {
                    const row = mkRow({ installStatus, manifest: null });
                    const repo = mkRepo(row);
                    stubFetch(() => httpRes(200));

                    const outcome = await svc(repo).reconcileOne(row);

                    expect(outcome).toEqual({ key: row.key, status: "not_declared", triggered: false });
                    expect(row.installStatus).toBe("not_declared");
                    expect((global as any).fetch).not.toHaveBeenCalled();
                },
            ),
            { numRuns: 100 },
        );
    });

    it("desiredFp===null 且已经是 not_declared 时不产生写入", async () => {
        const row = mkRow({ installStatus: "not_declared", manifest: null });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        await svc(repo).reconcileOne(row);

        expect(repo.update).not.toHaveBeenCalled();
    });
});

describe("Property 4: 安装失败保留上一次成功状态，只更新失败相关字段（Requirement 2.3）", () => {
    it("触发前已成功安装过，本次调用失败 → installFingerprint/installedAt 保留旧值，installStatus=failed", async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.string({ minLength: 1 }),
                fc.date(),
                fc.string({ minLength: 1 }),
                async (oldFp, installedAt, errorReason) => {
                    // 指纹变化触发但不影响判等——用一个与 oldFp 不同的新指纹场景，
                    // 实现细节里 desiredFp 恒定为 FIXED_REQUIRED_TRUE_FP，只要
                    // oldFp !== FIXED_REQUIRED_TRUE_FP 即可保证进入"指纹不等"分支
                    const row = mkRow({
                        installStatus: "installed",
                        installFingerprint: oldFp === FIXED_REQUIRED_TRUE_FP ? `${oldFp}-x` : oldFp,
                        installedAt,
                        manifest: { install: { required: true, version: 2 } },
                    });
                    const keptFp = row.installFingerprint;
                    const repo = mkRepo(row);
                    stubFetch(() => Promise.reject(new Error(errorReason)));

                    const outcome = await svc(repo).reconcileOne(row);

                    expect(row.installFingerprint).toBe(keptFp);
                    expect(row.installedAt).toEqual(installedAt);
                    expect(row.installStatus).toBe("failed");
                    expect(row.installFailedAt).toBeInstanceOf(Date);
                    expect(row.installError).toBeTruthy();
                    expect(outcome).toEqual({ key: row.key, status: "failed", triggered: true });
                },
            ),
            { numRuns: 100 },
        );
    });

    it("HTTP 非 2xx 失败同样保留旧 installFingerprint/installedAt，installError 记录状态码", async () => {
        const row = mkRow({
            installStatus: "installed",
            installFingerprint: "old-fp",
            installedAt: new Date("2024-01-01T00:00:00Z"),
            manifest: { install: { required: true } },
        });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(500));

        await svc(repo).reconcileOne(row);

        expect(row.installFingerprint).toBe("old-fp");
        expect(row.installedAt).toEqual(new Date("2024-01-01T00:00:00Z"));
        expect(row.installStatus).toBe("failed");
        expect(row.installError).toBe("HTTP 500");
    });
});

describe("Property 5: 安装成功后状态机正确置位（Requirement 2.4）", () => {
    it("触发前的 installFingerprint/installedAt/installFailedAt/installError 任意取值，成功后全部按状态机置位", async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.option(fc.string(), { nil: null }),
                fc.option(fc.date(), { nil: null }),
                fc.option(fc.date(), { nil: null }),
                fc.option(fc.string(), { nil: null }),
                async (priorFp, priorInstalledAt, priorFailedAt, priorError) => {
                    const row = mkRow({
                        installStatus: "failed",
                        installFingerprint: priorFp === FIXED_REQUIRED_TRUE_FP ? null : priorFp,
                        installedAt: priorInstalledAt,
                        installFailedAt: priorFailedAt,
                        installError: priorError,
                        manifest: { install: { required: true } },
                    });
                    const repo = mkRepo(row);
                    stubFetch(() => httpRes(204));

                    const outcome = await svc(repo).reconcileOne(row);

                    expect(row.installStatus).toBe("installed");
                    expect(row.installFingerprint).toBe(FIXED_REQUIRED_TRUE_FP);
                    expect(row.installedAt).toBeInstanceOf(Date);
                    expect(row.installFailedAt).toBeNull();
                    expect(row.installError).toBeNull();
                    expect(outcome).toEqual({ key: row.key, status: "installed", triggered: true });
                },
            ),
            { numRuns: 100 },
        );
    });

    it("首次接入(installFingerprint 为 null 全初始值) → 成功后正确置位", async () => {
        const row = mkRow({
            installStatus: "not_declared",
            installFingerprint: null,
            installedAt: null,
            installFailedAt: null,
            installError: null,
            manifest: { install: { required: true } },
        });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        await svc(repo).reconcileOne(row);

        expect(row.installStatus).toBe("installed");
        expect(row.installFingerprint).toBe(FIXED_REQUIRED_TRUE_FP);
        expect(row.installedAt).toBeInstanceOf(Date);
        expect(row.installFailedAt).toBeNull();
        expect(row.installError).toBeNull();
    });
});

describe("Property 6: HTTP 状态码分类只看 2xx 范围（Requirement 4.3）", () => {
    it("任意 100-599 状态码，成功当且仅当落在 [200,300) 区间", async () => {
        await fc.assert(
            fc.asyncProperty(fc.integer({ min: 100, max: 599 }), async (status) => {
                const row = mkRow({
                    installStatus: "not_declared",
                    installFingerprint: null,
                    manifest: { install: { required: true } },
                });
                const repo = mkRepo(row);
                stubFetch(() => httpRes(status));

                await svc(repo).reconcileOne(row);

                const expectSuccess = status >= 200 && status < 300;
                expect(row.installStatus).toBe(expectSuccess ? "installed" : "failed");
                if (!expectSuccess) expect(row.installError).toBe(`HTTP ${status}`);
            }),
            { numRuns: 100 },
        );
    });
});

describe("安装调用的固定路径/method/无凭据头（Requirements 3.4, 3.5, 4.1）", () => {
    const triggerRow = () =>
        mkRow({
            installStatus: "not_declared",
            installFingerprint: null,
            manifest: { install: { required: true } },
        });

    it.each([
        ["无尾部斜杠", "http://svc:8100"],
        ["有尾部斜杠", "http://svc:8100/"],
    ])("baseUrl %s → 调用 URL 恒为 ${baseUrl}/.well-known/mosaic-install", async (_label, baseUrl) => {
        const row = triggerRow();
        row.baseUrl = baseUrl;
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        await svc(repo).reconcileOne(row);

        expect((global as any).fetch).toHaveBeenCalledWith(
            "http://svc:8100/.well-known/mosaic-install",
            expect.objectContaining({ method: "POST" }),
        );
    });

    it("method 为 POST，且不携带 Authorization/签名相关头", async () => {
        const row = triggerRow();
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        await svc(repo).reconcileOne(row);

        const fetchMock = (global as any).fetch as jest.Mock;
        const [, init] = fetchMock.mock.calls[0];
        expect(init.method).toBe("POST");
        const headerKeys = init.headers ? Object.keys(init.headers).map((k) => k.toLowerCase()) : [];
        expect(headerKeys).not.toContain("authorization");
        expect(headerKeys.some((k) => k.includes("signature"))).toBe(false);
    });

    it("一次失败调用后不产生第二次调用、不产生延时重试", async () => {
        const row = triggerRow();
        const repo = mkRepo(row);
        stubFetch(() => httpRes(500));

        await svc(repo).reconcileOne(row);

        expect((global as any).fetch).toHaveBeenCalledTimes(1);
        expect(row.installStatus).toBe("failed");

        // 再等一小段时间，确认没有隐藏的定时重试逻辑异步触发第二次调用
        await new Promise((r) => setTimeout(r, 50));
        expect((global as any).fetch).toHaveBeenCalledTimes(1);
    });

    it("超时场景(fetch 长时间不 resolve)判定为失败，错误信息含超时描述", async () => {
        jest.useFakeTimers();
        const row = triggerRow();
        const repo = mkRepo(row);
        (global as any).fetch = jest.fn().mockImplementation(
            (_url: string, init: any) =>
                new Promise((_resolve, reject) => {
                    init.signal.addEventListener("abort", () => {
                        const err: any = new Error("aborted");
                        err.name = "AbortError";
                        reject(err);
                    });
                }),
        );

        const promise = svc(repo).reconcileOne(row);
        // 让 callInstallEndpoint() 内部先注册好 setTimeout(用于 AbortController)
        await Promise.resolve();
        jest.advanceTimersByTime(3_000);
        await promise;

        expect(row.installStatus).toBe("failed");
        expect(row.installError).toContain("超时");
        jest.useRealTimers();
    });
});

describe("手动重装(force):仅在 installStatus=failed 且指纹相等时才绕开短路（缺口2 修复）", () => {
    it("failed + 指纹相等 + force=true → 绕开短路,真的发起一次网络调用", async () => {
        const row = mkRow({
            installStatus: "failed",
            installFingerprint: FIXED_REQUIRED_TRUE_FP,
            manifest: { install: { required: true } },
        });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        const outcome = await svc(repo).reconcileOne(row, { force: true });

        expect((global as any).fetch).toHaveBeenCalledTimes(1);
        expect(outcome).toEqual({ key: row.key, status: "installed", triggered: true });
        expect(row.installStatus).toBe("installed");
    });

    it("failed + 指纹相等 + force=false(默认) → 仍维持零成本短路,不发起调用", async () => {
        const row = mkRow({
            installStatus: "failed",
            installFingerprint: FIXED_REQUIRED_TRUE_FP,
            manifest: { install: { required: true } },
        });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        const outcome = await svc(repo).reconcileOne(row);

        expect((global as any).fetch).not.toHaveBeenCalled();
        expect(outcome).toEqual({ key: row.key, status: "failed", triggered: false });
    });

    it.each(["not_declared", "pending", "installed"] as InstallStatus[])(
        "installStatus=%s 时即使 force=true 也不改变短路结果(force 只对 failed 生效)",
        async (installStatus) => {
            const row = mkRow({
                installStatus,
                installFingerprint: FIXED_REQUIRED_TRUE_FP,
                manifest: { install: { required: true } },
            });
            const repo = mkRepo(row);
            stubFetch(() => httpRes(200));

            await svc(repo).reconcileOne(row, { force: true });

            expect((global as any).fetch).not.toHaveBeenCalled();
        },
    );

    it("in_progress 时即使 force=true 也不触发第二次调用(不打断已在飞的调用)", async () => {
        const row = mkRow({
            installStatus: "in_progress",
            installFingerprint: null,
            manifest: { install: { required: true } },
        });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        const outcome = await svc(repo).reconcileOne(row, { force: true });

        expect((global as any).fetch).not.toHaveBeenCalled();
        expect(outcome).toEqual({ key: row.key, status: "in_progress", triggered: false });
    });

    it("desiredFp===null(未声明/撤回声明) 时即使 force=true 也不触发,只做状态归位", async () => {
        const row = mkRow({ installStatus: "failed", manifest: null, installError: "HTTP 404", installFailedAt: new Date() });
        const repo = mkRepo(row);
        stubFetch(() => httpRes(200));

        const outcome = await svc(repo).reconcileOne(row, { force: true });

        expect((global as any).fetch).not.toHaveBeenCalled();
        expect(outcome).toEqual({ key: row.key, status: "not_declared", triggered: false });
        expect(row.installError).toBeNull();
        expect(row.installFailedAt).toBeNull();
    });

    it("force 强制重装若再次失败,行为与自动重试一致:保留上次成功值,只更新失败字段", async () => {
        const row = mkRow({
            installStatus: "failed",
            installFingerprint: FIXED_REQUIRED_TRUE_FP,
            installedAt: new Date("2024-06-01T00:00:00Z"),
            installError: "上一次失败原因",
            manifest: { install: { required: true } },
        });
        const repo = mkRepo(row);
        stubFetch(() => Promise.reject(new Error("重装还是炸了")));

        const outcome = await svc(repo).reconcileOne(row, { force: true });

        expect(row.installStatus).toBe("failed");
        expect(row.installFingerprint).toBe(FIXED_REQUIRED_TRUE_FP); // 指纹本来就没变,保留
        expect(row.installedAt).toEqual(new Date("2024-06-01T00:00:00Z")); // 上次成功时间保留
        expect(row.installError).toBe("重装还是炸了"); // 失败原因刷新为本次的
        expect(outcome).toEqual({ key: row.key, status: "failed", triggered: true });
    });
});
