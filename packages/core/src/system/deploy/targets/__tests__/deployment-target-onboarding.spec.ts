import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../../drivers/coolify-descriptor";
import { CoolifyApiDriver } from "../../drivers/coolify-driver";
import { fakeCoolifyApi } from "../../drivers/testing/fake-coolify-transport";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeploymentTargetOnboardingAdapter } from "../../onboarding/deployment-target-onboarding.adapter";
import { OnboardingAction, OnboardingFlowService } from "../../onboarding/onboarding-flow.service";
import { ONBOARDING_ENTITIES, OnboardingBindReceiptEntity, OnboardingCallbackTicketEntity, OnboardingCommandEntity,
    OnboardingFlowEntity, OnboardingSecretEnrollmentEntity } from "../../onboarding/onboarding.entity";
import { SecretEnrollmentService } from "../../onboarding/secret-enrollment.service";
import { DeployTargetService } from "../deploy-target.service";
import { UserType } from "../../../../shared/enums/user.enum";

const identity = { actorId: "1", clientId: "client-1" };
const support = { flowVersion: 1, catalogRevision: "b".repeat(64), providers: [], targetDrivers: [COOLIFY_TARGET_DRIVER_DESCRIPTOR] } as any;
const secret = "tok-123";

describe("Deployment Target onboarding", () => {
    let db: Connection;
    let targets: DeployTargetService;
    let flows: OnboardingFlowService;
    let enrollment: SecretEnrollmentService;
    let adapter: DeploymentTargetOnboardingAdapter;
    let driver: CoolifyApiDriver;
    let resolve: jest.Mock;
    let permissions: string[];

    beforeEach(async () => {
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: true,
            entities: [...ONBOARDING_ENTITIES, DeployTargetEntity, DeploymentEntity] });
        const registry = new DeployDriverRegistry();
        driver = new CoolifyApiDriver(fakeCoolifyApi());
        registry.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
        flows = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository(OnboardingCommandEntity),
            db.getRepository(OnboardingCallbackTicketEntity), db.getRepository(OnboardingBindReceiptEntity));
        const logs = { createLog: jest.fn(async () => undefined) } as any;
        permissions = ["platform:deploy:*"];
        resolve = jest.fn(async input => {
            expect(input.secretRef).toMatch(/^onboarding\/CREDENTIAL_[A-F0-9]{32}$/);
            return secret;
        });
        enrollment = new SecretEnrollmentService(db.getRepository(OnboardingFlowEntity), db.getRepository(OnboardingSecretEnrollmentEntity),
            { store: async ({ secretRef }) => ({ secretRef }), resolve }, flows, logs);
        targets = new DeployTargetService(db.getRepository(DeployTargetEntity), db.getRepository(DeploymentEntity), registry,
            { writeInternal: async () => ({ version: 1 }) } as any, logs, enrollment, undefined,
            { validateUser: async () => ({ type: UserType.SUPER_ADMIN, perms: permissions }) } as any);
        adapter = new DeploymentTargetOnboardingAdapter(targets);
    });

    afterEach(() => db?.close());

    async function start(cloudConfirmed = false, baseUrl = "https://coolify.example.test") {
        const initial = await flows.start({ ...identity, commandId: randomUUID(), flowVersion: 1, catalogRevision: support.catalogRevision,
            resource: { driverKey: "coolify-api", strategy: "access-token",
                options: { name: "fixture", baseUrl, projectUuid: "project-1", serverUuid: "server-1", cloudConfirmed } } }, support);
        const waiting = await flows.advance({ ...identity, flowId: initial.flowId, expectedRevision: 0, commandId: randomUUID(),
            action: "external-authorization" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        const { enrollmentUrl } = await enrollment.issue(identity.actorId, waiting.flowId,
            { coreOrigin: "https://admin.example.test", returnUrl: "https://admin.example.test/repositories" });
        const ticket = new URL(enrollmentUrl).pathname.split("/").pop()!;
        await enrollment.submit(identity.actorId, ticket, { csrfToken: ticket, origin: "https://admin.example.test", credential: secret });
        return flows.get({ ...identity, flowId: initial.flowId });
    }

    function advance(view: Record<string, unknown>, action: OnboardingAction, commandId = randomUUID()) {
        return flows.advance({ ...identity, flowId: String(view.flowId), expectedRevision: Number(view.revision), commandId, action }, {
            supportsSnapshot: () => true, execute: (step, flow) => adapter.execute(step, flow),
        });
    }

    async function configured() { return advance(await advance(await start(), "verify"), "configure"); }

    it("rejects blocked endpoints before resolving the credential and writes no Target on handshake failure", async () => {
        const unsafe = await start(false, "https://169.254.169.254");
        const verdict = await advance(unsafe, "verify");
        expect(verdict).toMatchObject({ state: "FAILED", failureCode: "SETUP_ENDPOINT_BLOCKED" });
        expect(resolve).not.toHaveBeenCalled();
        const stored = await start();
        const handshake = jest.spyOn(driver, "handshake").mockResolvedValue({ ok: false, reason: "AUTH_FAILED", capabilities: driver.capabilities });
        expect(await advance(stored, "verify")).toMatchObject({ state: "FAILED", failureCode: "AUTHENTICATION_FAILED" });
        expect(handshake).toHaveBeenCalledWith(expect.objectContaining({ token: secret, fetch: expect.any(Function) }));
        expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ caller: "onboarding-flow:" + stored.flowId }));
        expect(await db.getRepository(DeployTargetEntity).count()).toBe(0);
    });

    it.each([false, true])("requires explicit confirmation when the handshake discovers a managed cloud: %s", async confirmed => {
        const stored = await start(confirmed);
        jest.spyOn(driver, "handshake").mockResolvedValue({ ok: true, capabilities: { ...driver.capabilities, managedCloud: true } });
        const verified = await advance(stored, "verify");
        const scoped = await advance(verified, "configure");
        if (!confirmed) {
            expect(scoped).toMatchObject({ state: "FAILED", failureCode: "CLOUD_TARGET_CONFIRMATION_REQUIRED" });
            expect(await db.getRepository(DeployTargetEntity).count()).toBe(0);
            return;
        }
        const finalized = await advance(scoped, "finalize");
        expect(await targets.get(finalized.targetId!)).toMatchObject({ state: "disabled", cloudLabeled: true, lastProbeOk: false });
    });

    it("rolls back an uncertain enable with its receipt and never replays the write", async () => {
        const scoped = await configured();
        const finalized = await advance(scoped, "finalize");
        const probed = await advance(finalized, "probe");
        const original = targets.enableOnboarding.bind(targets);
        const interrupted = jest.spyOn(targets, "enableOnboarding").mockImplementation(async (...args) => {
            await original(...args);
            throw new Error("fixture lost the transaction result");
        });
        const commandId = randomUUID();
        await expect(advance(probed, "enable", commandId)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect(await targets.get(finalized.targetId!)).toMatchObject({ state: "disabled" });
        expect(await flows.get({ ...identity, commandId })).toMatchObject({ state: "SCOPE_CONFIGURED", unconfirmedAction: "enable" });
        expect(await advance(probed, "enable", commandId)).toMatchObject({ state: "SCOPE_CONFIGURED", unconfirmedAction: "enable" });
        await expect(advance(probed, "enable")).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect(interrupted).toHaveBeenCalledTimes(1);
    });

    it("synchronizes Admin disable with the flow and requires an authorized new probe to re-enable", async () => {
        const finalized = await advance(await configured(), "finalize");
        const ready = await advance(await advance(finalized, "probe"), "enable");
        const actor = { id: "1" };
        const targetId = ready.targetId!;
        await flows.flows.update(ready.flowId, { expiresAt: new Date(Date.now() - 60_000) });
        await targets.disable(actor, targetId);
        expect(await targets.get(targetId)).toMatchObject({ state: "disabled", lastProbeAt: null, lastProbeOk: false });
        expect(await flows.get({ ...identity, flowId: ready.flowId })).toMatchObject({ state: "DISABLED", targetProbedAt: null, revision: ready.revision + 1 });
        await expect(targets.driverTarget(await targets.get(targetId), "fixture-projection")).resolves.toHaveProperty("baseUrl");
        const probe = jest.spyOn(driver, "handshake");
        permissions = [];
        await expect(targets.enable(actor, targetId)).rejects.toThrow("SETUP_ACCESS_DENIED");
        expect(probe).not.toHaveBeenCalled();
        permissions = ["platform:deploy:bootstrap"];
        probe.mockImplementationOnce(async () => {
            permissions = [];
            return { ok: true, capabilities: driver.capabilities };
        });
        await expect(targets.enable(actor, targetId)).rejects.toThrow("SETUP_ACCESS_DENIED");
        expect(await targets.get(targetId)).toMatchObject({ state: "disabled", lastProbeAt: null });
        permissions = ["platform:deploy:bootstrap"];
        await expect(targets.enable(actor, targetId)).resolves.toMatchObject({ state: "active", lastProbeOk: true });
        const reenabled = await targets.get(targetId);
        expect(await flows.get({ ...identity, flowId: ready.flowId })).toMatchObject({
            state: "READY", revision: ready.revision + 2, targetProbedAt: reenabled.lastProbeAt?.toISOString(),
        });
        expect(probe).toHaveBeenCalledTimes(2);
    });

    it("can reprobe and enable a previously deployed Target after initial enrollment expiry", async () => {
        const finalized = await advance(await configured(), "finalize");
        const ready = await advance(await advance(finalized, "probe"), "enable");
        await flows.flows.update(ready.flowId, { expiresAt: new Date(Date.now() - 60_000) });
        await targets.disable({ id: "1" }, ready.targetId!);
        const disabled = await flows.get({ ...identity, flowId: ready.flowId });
        await expect(advance(disabled, "enable")).rejects.toThrow("SETUP_STATE_CONFLICT");
        const probed = await advance(disabled, "probe");
        expect(probed).toMatchObject({ state: "SCOPE_CONFIGURED", targetId: ready.targetId });
        await expect(targets.driverTarget(await targets.get(ready.targetId!), "fixture-projection")).resolves.toHaveProperty("baseUrl");
        await expect(advance(probed, "enable")).resolves.toMatchObject({ state: "READY", targetId: ready.targetId });
    });

    it("keeps a never-enabled Target expired and unable to release its deployment credential", async () => {
        const finalized = await advance(await configured(), "finalize");
        await flows.flows.update(finalized.flowId, { expiresAt: new Date(Date.now() - 60_000) });
        await expect(advance(finalized, "probe")).rejects.toThrow("SETUP_FLOW_EXPIRED");
        await expect(targets.enable({ id: "1" }, finalized.targetId!)).rejects.toThrow("TARGET_ONBOARDING_NOT_READY");
        await expect(targets.driverTarget(await targets.get(finalized.targetId!), "fixture-projection")).rejects.toThrow("TARGET_ONBOARDING_NOT_READY");
        expect(await targets.get(finalized.targetId!)).toMatchObject({ state: "disabled" });
    });

    it("rejects any Admin Target association even when supplied as a corrupt flow reference", async () => {
        const scoped = await configured();
        const admin = await targets.create({ id: "1" }, { driverKey: "fake", baseUrl: "fake://local", name: "admin-fixture", credentialToken: "admin-only" });
        await targets.disable({ id: "1" }, admin.targetId);
        await db.getRepository(OnboardingFlowEntity).update(scoped.flowId, { targetId: String(admin.targetId), targetFinalizedAt: new Date() });
        const corrupted = await flows.get({ ...identity, flowId: scoped.flowId });
        resolve.mockClear();
        expect(await advance(corrupted, "probe")).toMatchObject({ state: "FAILED", failureCode: "SETUP_RESOURCE_NOT_FOUND" });
        expect(resolve).not.toHaveBeenCalled();
        // 手动 Target 的凭据引用与名称解耦,且永远不属于 onboarding 命名空间。
        const adminRow = await targets.get(admin.targetId);
        expect(adminRow).toMatchObject({ state: "disabled" });
        expect(adminRow.credentialRef).toMatch(/^deploy-targets\/TOKEN_[0-9A-F]{32}$/);
        expect(adminRow.credentialRef.startsWith("onboarding/")).toBe(false);
    });

    it("finalize 把凭据引用唯一冲突报告为 SETUP_STATE_CONFLICT,而不是误报 TARGET_NAME_TAKEN", async () => {
        const scoped = await configured();
        const flowEntity = await db.getRepository(OnboardingFlowEntity).findOneOrFail(String(scoped.flowId));
        const credentialRef = await targets["enrolledRef"](flowEntity);
        // 占用该流程将使用的凭据引用:名称不冲突,只有 credential_ref 唯一索引会拒绝。
        await db.getRepository(DeployTargetEntity).insert({
            name: "unrelated-name", driverKey: "coolify-api", baseUrl: "https://coolify.example.test", credentialRef,
            capabilitiesJson: "{}", driverConfigJson: null, state: "disabled", cloudLabeled: false, lastProbeOk: false, createdBy: "1",
        });
        const finalized = await advance(scoped, "finalize");
        // 名称没有被占用,不得误报名称冲突;引用冲突属于流程状态问题,且不留下第二条 Target。
        expect(finalized).toMatchObject({ state: "FAILED", failureCode: "SETUP_STATE_CONFLICT", targetId: null });
        expect(await db.getRepository(DeployTargetEntity).count({ where: { credentialRef } })).toBe(1);
    });
});
