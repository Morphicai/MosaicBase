import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import type { RepositoryOnboardingSelection } from "@mosaic-base/repository-provider";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { SecretsService } from "../../secrets/secrets.service";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { CoolifyApiDriver } from "../drivers/coolify-driver";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../drivers/coolify-descriptor";
import { RepositoryOnboardingCatalog } from "../repositories/repository-onboarding.catalog";
import { RepositoryOnboardingRegistry } from "../repositories/repository-onboarding.registry";
import { ONBOARDING_ENTITIES, OnboardingFlowEntity } from "./onboarding.entity";
import { OnboardingFlowService, TargetOnboardingSelection } from "./onboarding-flow.service";
import { SecretEnrollmentService } from "./secret-enrollment.service";
import { SecretEnrollmentStore, SecretsServiceEnrollmentStore } from "./secret-enrollment-store";

const actor = { actorId: "actor-1", clientId: "client-1" };
const repository: RepositoryOnboardingSelection = { provider: "gitea", strategy: "access-token", options: {
    name: "gitea-main", baseUrl: "https://gitea.invalid", operatorIds: ["operator-1"],
} };
const target: TargetOnboardingSelection = { driverKey: "coolify-api", strategy: "access-token", options: {
    name: "coolify-main", baseUrl: "https://coolify.invalid", projectUuid: "project-1", serverUuid: "server-1", cloudConfirmed: false,
} };

function makeCatalog() {
    const drivers = new DeployDriverRegistry();
    const driver = new CoolifyApiDriver();
    drivers.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
    return new RepositoryOnboardingCatalog(new RepositoryOnboardingRegistry(createRepositoryProvider), drivers).get();
}

describe("one-time onboarding secret enrollment", () => {
    let db: Connection;
    let onboarding: OnboardingFlowService;
    let service: SecretEnrollmentService;
    let store: jest.Mocked<SecretEnrollmentStore>;
    let logs: { createLog: jest.Mock };
    let values: Map<string, string>;
    const catalog = makeCatalog();

    beforeEach(async () => {
        values = new Map();
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: ONBOARDING_ENTITIES, synchronize: false });
        const runner = db.createQueryRunner();
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        await runner.release();
        onboarding = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_command"),
            db.getRepository("op_onboarding_callback_ticket"), db.getRepository("op_onboarding_bind_receipt"));
        store = {
            store: jest.fn(async input => { values.set(input.secretRef, input.value); return { secretRef: input.secretRef }; }),
            resolve: jest.fn(async input => {
                const value = values.get(input.secretRef);
                if (!value) throw new Error("SECRET_NOT_FOUND");
                return value;
            }),
        };
        logs = { createLog: jest.fn(async () => null) };
        service = new SecretEnrollmentService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_secret_enrollment"),
            store, onboarding, logs as unknown as OperationLogService);
    });
    afterEach(async () => { await db?.close(); });

    async function waiting(resource: RepositoryOnboardingSelection | TargetOnboardingSelection = repository) {
        const started = await onboarding.start({ ...actor, commandId: randomUUID(), flowVersion: 1,
            catalogRevision: catalog.catalogRevision, resource }, catalog);
        await onboarding.advance({ ...actor, flowId: started.flowId, commandId: randomUUID(), expectedRevision: 0,
            action: "external-authorization" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        return onboarding.flows.findOneOrFail(started.flowId);
    }

    async function issue(flowId: string) {
        const issued = await service.issue(actor.actorId, flowId, { coreOrigin: "https://core.example.test",
            returnUrl: "https://core.example.test/setup/complete?flow=current" });
        return { ...issued, token: new URL(issued.enrollmentUrl).pathname.split("/").pop()! };
    }

    it.each([
        ["repository", repository, "onboarding/TOKEN_"],
        ["target", target, "onboarding/CREDENTIAL_"],
    ] as const)("returns a safe %s receipt and resolves only inside Core", async (_type, resource, refPrefix) => {
        const flow = await waiting(resource);
        const { token } = await issue(flow.id);
        const canary = `canary-${randomUUID()}-credential`;
        const result = await service.submit(actor.actorId, token, { csrfToken: token, credential: canary, origin: "https://core.example.test" });
        expect(result).toMatchObject({ flowId: flow.id, state: "CREDENTIAL_STORED",
            redirectUrl: "https://core.example.test/setup/complete?flow=current" });
        expect(result.credentials).toEqual([expect.objectContaining({ kind: "access-token", state: "stored",
            secretRef: expect.stringContaining(refPrefix) }) ]);
        expect(JSON.stringify(result)).not.toContain(canary);
        expect(JSON.stringify(await db.getRepository(OnboardingFlowEntity).findOneOrFail(flow.id))).not.toContain(canary);
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain(canary);
        const receipt = (await service.receipts(flow.id))[0];
        await expect(service.resolve({ flowId: flow.id, kind: "access-token", secretRef: receipt.secretRef,
            caller: `onboarding-flow:${flow.id}` })).resolves.toBe(canary);
        const other = await waiting(resource);
        await expect(service.resolve({ flowId: other.id, kind: "access-token", secretRef: receipt.secretRef,
            caller: `onboarding-flow:${other.id}` })).rejects.toThrow("SECRET_ENROLLMENT_NOT_AVAILABLE");
        await expect(service.resolve({ flowId: flow.id, kind: "private-key", secretRef: receipt.secretRef,
            caller: `onboarding-flow:${flow.id}` })).rejects.toThrow("SECRET_ENROLLMENT_NOT_AVAILABLE");
        expect(store.resolve).toHaveBeenCalledTimes(1);
    });

    it("maps the default adapter to SecretsService and permits a replacement without changing receipts", async () => {
        const secrets = { writeInternal: jest.fn(async () => ({ version: 1 })), resolve: jest.fn(async () => "resolved-internally") };
        const adapter = new SecretsServiceEnrollmentStore(secrets as unknown as SecretsService);
        const write = { secretRef: "onboarding/TOKEN_ABC", value: "private-value", caller: "onboarding-flow:abc",
            owner: { type: "onboarding-flow", id: "abc" } };
        await expect(adapter.store(write)).resolves.toEqual({ secretRef: write.secretRef });
        expect(secrets.writeInternal).toHaveBeenCalledWith(write.secretRef, "default", write.value, write.caller, undefined, write.owner);
        await expect(adapter.resolve({ secretRef: write.secretRef, caller: write.caller })).resolves.toBe("resolved-internally");
        expect(secrets.resolve).toHaveBeenCalledWith(write.secretRef, "default", write.caller);
        expect(adapter).not.toHaveProperty("readViaMcp");
    });

    it("rejects every secret-shaped MCP field before business writes and keeps canaries out of errors and audit", async () => {
        for (const field of ["token", "privateKey", "clientSecret", "webhookSecret", "credentialToken"]) {
            const canary = `canary-${field}-${randomUUID()}`;
            const resource = { ...repository, options: { ...repository.options, [field]: canary } } as RepositoryOnboardingSelection;
            const error = await onboarding.start({ ...actor, commandId: randomUUID(), flowVersion: 1,
                catalogRevision: catalog.catalogRevision, resource }, catalog).catch(reason => reason);
            expect(error).toMatchObject({ code: "SETUP_INPUT_INVALID" });
            expect(JSON.stringify(error)).not.toContain(canary);
        }
        expect(await db.getRepository(OnboardingFlowEntity).count()).toBe(0);
        expect(store.store).not.toHaveBeenCalled();
        expect(logs.createLog).not.toHaveBeenCalled();

        const flow = await waiting();
        const { token } = await issue(flow.id);
        const canary = `canary-store-${randomUUID()}`;
        store.store.mockRejectedValueOnce(new Error(`backend failed: ${canary}`));
        const error = await service.submit(actor.actorId, token, { csrfToken: token, credential: canary,
            origin: "https://core.example.test" }).catch(reason => reason);
        expect(error.message).toBe("SETUP_OUTCOME_UNCONFIRMED");
        expect(JSON.stringify(error)).not.toContain(canary);
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain(canary);
        expect(JSON.stringify(await db.getRepository(OnboardingFlowEntity).findOneOrFail(flow.id))).not.toContain(canary);
    });

    it("does not let internal callers enroll a value into another flow or reuse a foreign reference", async () => {
        const flow = await waiting();
        await expect(service.store({ flowId: flow.id, kind: "access-token", secretRef: "github-apps/PRIVATE_FOREIGN",
            value: "not-persisted", caller: `onboarding-flow:${flow.id}`, ownerType: "onboarding-flow" }))
            .rejects.toThrow("SETUP_STATE_CONFLICT");
        await expect(service.store({ flowId: flow.id, kind: "private-key", secretRef: `github-apps/PRIVATE_${flow.id.replace(/-/g, "").toUpperCase()}`,
            value: "not-persisted", caller: `onboarding-flow:${flow.id}`, ownerType: "onboarding-flow" }))
            .rejects.toThrow("SETUP_STATE_CONFLICT");
        expect(store.store).not.toHaveBeenCalled();
        expect(await service.receipts(flow.id)).toEqual([]);
    });
});
