import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, createConnection, Repository } from "typeorm";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import type { RepositoryOnboardingSelection } from "@mosaic-base/repository-provider";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { CoolifyApiDriver } from "../drivers/coolify-driver";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../drivers/coolify-descriptor";
import { RepositoryOnboardingRegistry } from "../repositories/repository-onboarding.registry";
import { RepositoryOnboardingCatalog } from "../repositories/repository-onboarding.catalog";
import { ONBOARDING_ENTITIES, OnboardingCommandEntity, OnboardingFlowEntity, OnboardingRateLimitBucketEntity } from "./onboarding.entity";
import { OnboardingRateLimitService } from "./onboarding-rate-limit.service";
import {
    OnboardingAdapter, OnboardingError, OnboardingFlowService, RepositoryBinder, SETUP_CLAIM_TIMEOUT_MS,
    TargetOnboardingSelection,
} from "./onboarding-flow.service";

const actor = { actorId: "actor-1", clientId: "client-1" };
const repository: RepositoryOnboardingSelection = { provider: "gitea", strategy: "access-token", options: {
    name: "gitea-main", baseUrl: "https://gitea.invalid", operatorIds: ["operator-1"],
} };
const github: RepositoryOnboardingSelection = { provider: "github", strategy: "github-app-manifest", options: {
    name: "github-main", baseUrl: "https://github.com", organization: "acme", webhookEnabled: false, operatorIds: [],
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

function adapter(overrides: Partial<OnboardingAdapter> = {}): OnboardingAdapter & { execute: jest.Mock } {
    return {
        supportsSnapshot: jest.fn(() => true),
        execute: jest.fn(async (action) => {
            if (action === "verify" || action === "installation-verified") return { remoteIdentity: { id: "remote-1" }, capabilities: { apiVersion: "1" } };
            if (action === "complete") return { connectionId: randomUUID() };
            if (action === "finalize") return { targetId: randomUUID() };
            return {};
        }),
        ...overrides,
    } as OnboardingAdapter & { execute: jest.Mock };
}

describe("persistent onboarding flow and recovery commands", () => {
    let db: Connection;
    let service: OnboardingFlowService;
    let catalog: ReturnType<typeof makeCatalog>;
    let clock: Date;

    beforeEach(async () => {
        clock = new Date();
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: ONBOARDING_ENTITIES, synchronize: false });
        const runner = db.createQueryRunner();
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        await runner.release();
        service = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_command"),
            db.getRepository("op_onboarding_callback_ticket"), db.getRepository("op_onboarding_bind_receipt"), () => clock);
        catalog = makeCatalog();
    });
    afterEach(async () => { await db?.close(); });

    async function start(resource: any = repository, commandId = randomUUID(), revision = catalog.catalogRevision) {
        return service.start({ ...actor, commandId, flowVersion: 1, catalogRevision: revision, resource }, catalog);
    }
    async function advance(flowId: string, revision: number, action: any, worker = adapter(), input?: Record<string, unknown>, commandId = randomUUID()) {
        return service.advance({ ...actor, flowId, commandId, expectedRevision: revision, action, input }, worker);
    }

    it("walks token onboarding from STARTED to READY with monotonic revisions and safe next actions", async () => {
        const flow = await start();
        expect(flow).toMatchObject({ state: "STARTED", revision: 0, nextActions: ["external-authorization"] });
        const waiting = await advance(flow.flowId, flow.revision, "external-authorization");
        const stored = await advance(flow.flowId, waiting.revision, "credential-stored");
        const verified = await advance(flow.flowId, stored.revision, "verify");
        const scoped = await advance(flow.flowId, verified.revision, "configure");
        const ready = await advance(flow.flowId, scoped.revision, "complete");
        expect(ready).toMatchObject({ state: "READY", revision: 5, nextActions: [], connectionId: expect.any(String) });
        expect(JSON.stringify(ready)).not.toMatch(/baseUrl|operatorIds|secretRef|credentialToken|privateKey/);
        expect(JSON.parse(JSON.stringify(await db.getRepository(OnboardingFlowEntity).findOneOrFail(flow.flowId))).descriptorSnapshot).toBeDefined();
    });

    it("maps GitHub credential storage and installation to the second WAITING_EXTERNAL_AUTHORIZATION", async () => {
        const flow = await start(github);
        const waiting = await advance(flow.flowId, 0, "external-authorization");
        const stored = await advance(flow.flowId, waiting.revision, "credential-stored");
        const installing = await advance(flow.flowId, stored.revision, "begin-installation");
        expect(installing.state).toBe("WAITING_EXTERNAL_AUTHORIZATION");
        expect(installing.state).not.toMatch(/creating|installing/);
        const verified = await advance(flow.flowId, installing.revision, "installation-verified");
        const scoped = await advance(flow.flowId, verified.revision, "configure");
        expect((await advance(flow.flowId, scoped.revision, "complete")).state).toBe("READY");
    });

    it("keeps Target finalize unenabled and requires a fresh probe before enable and READY", async () => {
        const flow = await start(target);
        let current = await advance(flow.flowId, 0, "external-authorization");
        current = await advance(flow.flowId, current.revision, "credential-stored");
        current = await advance(flow.flowId, current.revision, "verify");
        current = await advance(flow.flowId, current.revision, "configure");
        const finalized = await advance(flow.flowId, current.revision, "finalize");
        expect(finalized).toMatchObject({ state: "SCOPE_CONFIGURED", targetId: expect.any(String), nextActions: ["probe"] });
        await expect(advance(flow.flowId, finalized.revision, "enable")).rejects.toThrow("SETUP_STATE_CONFLICT");
        const probed = await advance(flow.flowId, finalized.revision, "probe");
        clock = new Date(clock.getTime() + 61_000);
        await expect(advance(flow.flowId, probed.revision, "enable")).rejects.toThrow("SETUP_STATE_CONFLICT");
        const fresh = await advance(flow.flowId, probed.revision, "probe");
        const ready = await advance(flow.flowId, fresh.revision, "enable");
        expect(ready.state).toBe("READY");
        const other = await start(target);
        await expect(advance(other.flowId, 0, "probe")).rejects.toThrow("SETUP_STATE_CONFLICT");
    });

    it("fails closed for expiry, illegal transitions, old revisions and terminal MCP REVOKED", async () => {
        const flow = await start();
        await expect(advance(flow.flowId, 0, "verify")).rejects.toThrow("SETUP_STATE_CONFLICT");
        await advance(flow.flowId, 0, "external-authorization");
        await expect(advance(flow.flowId, 0, "credential-stored")).rejects.toThrow("SETUP_STATE_CONFLICT");
        expect((await service.get({ ...actor, flowId: flow.flowId })).revision).toBe(1);

        const expired = await service.expire(flow.flowId);
        expect(expired.nextActions).toEqual(["start-new-flow"]);
        await expect(advance(flow.flowId, expired.revision, "credential-stored")).rejects.toThrow("SETUP_STATE_CONFLICT");

        const readyFlow = await start();
        await db.getRepository(OnboardingFlowEntity).update(readyFlow.flowId, { state: "READY" });
        const revoked = await db.transaction(manager => service.revoke(readyFlow.flowId, manager));
        expect(revoked).toMatchObject({ state: "REVOKED", nextActions: ["admin:recover-or-reconcile"] });
        await expect(advance(readyFlow.flowId, revoked.revision, "verify")).rejects.toThrow("SETUP_STATE_CONFLICT");
        const repeated = await db.transaction(manager => service.revoke(readyFlow.flowId, manager));
        expect(repeated).toMatchObject({ state: "REVOKED", revision: revoked.revision + 1, failureCode: "GITHUB_APP_REVOKED" });
        expect(await service.flows.findOneOrFail(readyFlow.flowId)).toMatchObject({ resumeState: "READY" });
    });

    it("distinguishes retryable failure from non-retryable adapter incompatibility without false READY", async () => {
        const flow = await start();
        await advance(flow.flowId, 0, "external-authorization");
        const failed = await advance(flow.flowId, 1, "credential-stored", adapter({ execute: jest.fn(async () => {
            throw new OnboardingError("SETUP_REMOTE_UNAVAILABLE", { retryable: true });
        }) }));
        expect(failed).toMatchObject({ state: "FAILED", failureCode: "SETUP_REMOTE_UNAVAILABLE", retryable: true });
        const recovered = await advance(flow.flowId, failed.revision, "credential-stored");
        expect(recovered.state).toBe("CREDENTIAL_STORED");

        const incompatible = adapter({ supportsSnapshot: jest.fn(() => false) });
        const terminal = await advance(flow.flowId, recovered.revision, "verify", incompatible);
        expect(terminal).toMatchObject({ state: "FAILED", failureCode: "SETUP_ADAPTER_INCOMPATIBLE", retryable: false,
            nextActions: ["admin:reconcile"] });
        await expect(advance(flow.flowId, terminal.revision, "verify")).rejects.toThrow("SETUP_STATE_CONFLICT");
        expect(terminal.state).not.toBe("READY");
    });

    it("clears prior retryability while a retry is pending and preserves an unconfirmed write for recovery", async () => {
        const flow = await start();
        const waiting = await advance(flow.flowId, 0, "external-authorization");
        const failed = await advance(flow.flowId, waiting.revision, "credential-stored", adapter({ execute: jest.fn(async () => {
            throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: 60 });
        }) }));
        expect(failed).toMatchObject({ state: "FAILED", retryable: true, nextActions: ["retry-with-new-command"] });
        const input = { ...actor, flowId: flow.flowId, commandId: randomUUID(), expectedRevision: failed.revision, action: "credential-stored" as const };
        const worker = adapter({ execute: jest.fn(async () => {
            await expect(service.advance({ ...input, commandId: randomUUID() }, adapter())).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
            throw new Error("fixture-write-outcome-lost");
        }) });
        await expect(service.advance(input, worker)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        const receipt = { failureCode: "SETUP_OUTCOME_UNCONFIRMED", retryable: false,
            nextActions: ["get-setup", "admin:reconcile-if-unconfirmed"] };
        await expect(service.get({ ...actor, flowId: flow.flowId })).resolves.toMatchObject(receipt);
        await expect(service.get({ ...actor, commandId: input.commandId })).resolves.toMatchObject(receipt);
        await expect(service.advance(input, worker)).resolves.toMatchObject(receipt);
        expect(worker.execute).toHaveBeenCalledTimes(1);
    });

    it("checks catalog only for a new start and recovers an existing start after unrelated catalog changes and fresh authorization", async () => {
        await expect(start(repository, randomUUID(), "0".repeat(64))).rejects.toThrow("SETUP_CATALOG_STALE");
        expect(await db.getRepository(OnboardingFlowEntity).count()).toBe(0);
        const input = { ...actor, commandId: randomUUID(), flowVersion: 1, catalogRevision: catalog.catalogRevision, resource: repository };
        const first = await service.start(input, catalog);
        catalog = { ...catalog, catalogRevision: "f".repeat(64), instancePolicy: { ...catalog.instancePolicy, allowsSelfHosted: false } };
        const authorize = jest.fn(async () => undefined);
        expect(await service.start(input, catalog, authorize)).toEqual(first);
        expect(authorize).toHaveBeenCalled();
        await expect(service.start(input, catalog, async () => { throw new OnboardingError("SETUP_ACCESS_DENIED"); })).rejects.toThrow("SETUP_ACCESS_DENIED");
        await expect(service.start({ ...input, resource: { ...repository, options: { ...repository.options, name: "changed" } } }, catalog))
            .rejects.toThrow("SETUP_COMMAND_REUSED");
    });

    it("advances an in-flight flow with its locked snapshot across catalog revisions", async () => {
        const flow = await start();
        await advance(flow.flowId, 0, "external-authorization");
        catalog = { ...catalog, catalogRevision: "e".repeat(64) };
        const worker = adapter();
        const stored = await advance(flow.flowId, 1, "credential-stored", worker);
        expect(stored.catalogRevision).toBe(flow.catalogRevision);
        expect(worker.execute).toHaveBeenCalledWith("credential-stored", expect.objectContaining({ descriptorSnapshot: flow.flowVersion ? expect.any(Object) : null }), {});
    });

    it("serializes identical concurrent advance commands and recovers their exact result without replay", async () => {
        const flow = await start();
        let release!: () => void;
        const gate = new Promise<void>(resolve => release = resolve);
        let entered!: () => void;
        const executing = new Promise<void>(resolve => entered = resolve);
        const worker = adapter({ execute: jest.fn(async () => { entered(); await gate; return {}; }) });
        const input = { ...actor, flowId: flow.flowId, commandId: randomUUID(), expectedRevision: 0, action: "external-authorization" as const };
        const first = service.advance(input, worker);
        await executing;
        const second = service.advance(input, worker).catch(error => error);
        const competing = await service.advance({ ...input, commandId: randomUUID() }, worker).catch(error => error);
        release();
        expect((await first).revision).toBe(1);
        expect(await second).toMatchObject({ code: "SETUP_COMMAND_IN_PROGRESS" });
        expect(competing).toMatchObject({ code: "SETUP_COMMAND_IN_PROGRESS" });
        expect(worker.execute).toHaveBeenCalledTimes(1);
        expect(await service.advance(input, worker)).toMatchObject({ revision: 1, state: "WAITING_EXTERNAL_AUTHORIZATION" });
        expect(worker.execute).toHaveBeenCalledTimes(1);
    });

    it("atomically claims callback tickets, rejects changed fingerprints and recovers the confirmed result", async () => {
        const flow = await start();
        const issued = await service.issueTicket(flow.flowId, "credential-stored", { code: "one-time-code" });
        const claimed = await Promise.all([
            service.claimTicket(issued.token, "credential-stored", { code: "one-time-code" }),
            service.claimTicket(issued.token, "credential-stored", { code: "one-time-code" }),
        ]);
        expect(claimed.filter(row => !row.replayed)).toHaveLength(1);
        await service.completeTicket(issued.ticket.id, { flowId: flow.flowId, state: "CREDENTIAL_STORED" });
        const replay = await service.claimTicket(issued.token, "credential-stored", { code: "one-time-code" });
        expect(replay.ticket.result).toEqual({ flowId: flow.flowId, state: "CREDENTIAL_STORED" });
        await expect(service.claimTicket(issued.token, "credential-stored", { code: "different" })).rejects.toThrow("SETUP_COMMAND_REUSED");
        await expect(service.claimTicket(issued.token, "installation-verified", { code: "one-time-code" })).rejects.toThrow("SETUP_CALLBACK_INVALID");
    });

    it("charges the bind bucket once per call across verify → verifyExisting (replaced receipt) and a retry admit, discovery only on historical recovery", async () => {
        const fixedNow = Date.now();
        const limiter = new OnboardingRateLimitService(db.getRepository(OnboardingRateLimitBucketEntity), () => fixedNow);
        const budget = { actor: actor.actorId, client: actor.clientId, instance: "a".repeat(64) };
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "a".repeat(64) };
        // Seed a finished binding for the SAME remote identity under an older command, so the new command collides
        // on the receipt unique index and goes through recoverContestedBind → verify(…, true) → takeover.
        const oldCommandId = randomUUID();
        const repositoryId = randomUUID();
        const seedReceiptId = randomUUID();
        const seedReceipt = db.getRepository("op_onboarding_bind_receipt").create({
            id: seedReceiptId, actorId: actor.actorId, clientId: actor.clientId, commandId: oldCommandId, connectionId: input.connectionId,
            remoteId: input.remoteId, expectedNamespaceId: input.expectedNamespaceId, instanceKey: input.instanceKey, repositoryId,
            fingerprint: "f".repeat(64), state: "created", failureCode: null,
        });
        await db.getRepository("op_onboarding_bind_receipt").save(seedReceipt);
        let admitCalls = 0;
        let bindVerifyCalls = 0;
        let verifyExistingCalls = 0;
        let discoveryVerifyCalls = 0;
        let takeovers = 0;
        const replacementReceiptId = randomUUID();
        const binder: RepositoryBinder & { bind: jest.Mock } = {
            atomicLocal: true,
            admit: async manager => { admitCalls += 1; await limiter.consume("bind", budget, manager); },
            verify: async (id, newCommand) => {
                await limiter.consume(newCommand ? "bind" : "discovery", budget);
                if (newCommand) bindVerifyCalls += 1; else discoveryVerifyCalls += 1;
            },
            verifyExisting: async () => { verifyExistingCalls += 1; },
            lockExisting: async () => {
                takeovers += 1;
                // First takeover loses the race: ANOTHER takeover already replaced the old receipt with a NEWER created
                // receipt for the same remote identity. Our reservation (keyed on the OLD receipt id) finds nothing,
                // is rolled back, and the OUTER loop retries. The retry collides again on the new receipt, re-enters
                // recoverContestedBind, and must RE-VERIFY (identity / live permission) without a second bind charge.
                if (takeovers === 1) {
                    const receipts = db.getRepository("op_onboarding_bind_receipt");
                    await receipts.delete({ id: seedReceiptId });
                    // The replacement receipt must be owned by a COMPLETED command, otherwise the takeover correctly
                    // refuses it (SETUP_OUTCOME_UNCONFIRMED). Seed that owner exactly like the original seed.
                    const replacementCommandId = randomUUID();
                    await db.getRepository("op_onboarding_command").save(db.getRepository("op_onboarding_command").create({
                        id: randomUUID(), actorId: actor.actorId, clientId: actor.clientId, commandScope: "root",
                        commandId: replacementCommandId, flowId: null, commandType: "bind", fingerprint: "f".repeat(64), state: "completed",
                        result: { state: "created", receiptId: replacementReceiptId, repositoryId }, failureCode: null, completedAt: new Date(),
                    }));
                    await receipts.save(receipts.create({
                        id: replacementReceiptId, actorId: actor.actorId, clientId: actor.clientId, commandId: replacementCommandId,
                        connectionId: input.connectionId, remoteId: input.remoteId, expectedNamespaceId: input.expectedNamespaceId,
                        instanceKey: input.instanceKey, repositoryId, fingerprint: "f".repeat(64), state: "created", failureCode: null,
                    }));
                    return false;
                }
                return false;
            },
            bind: jest.fn(async value => ({ repositoryId: randomUUID(), ...value })),
        };
        const first = await service.bind(input, binder);
        expect(first.state).toBe("created");
        // verify(…, true) exactly once (the single bind charge), then verifyExisting for the re-verification.
        expect(bindVerifyCalls).toBe(1);
        expect(verifyExistingCalls).toBe(1);
        expect(admitCalls).toBe(0);
        expect(discoveryVerifyCalls).toBe(0);
        expect(takeovers).toBe(2);
        const bucket = async (name: "bind" | "discovery") => {
            const rows = await db.getRepository(OnboardingRateLimitBucketEntity).find();
            let total = 0;
            for (const row of rows) {
                // Bucket keys are hashes of [budget, dimension, value, window]; recompute for this budget to count only its rows.
                for (const dimension of ["actor", "client", "instance"] as const) {
                    const value = budget[dimension];
                    const window = Math.floor(fixedNow / 60_000) * 60_000;
                    const { createHash } = await import("node:crypto");
                    const keyHash = createHash("sha256").update(JSON.stringify([name, dimension, value, window])).digest("hex");
                    if (row.keyHash === keyHash) total += row.count;
                }
            }
            return total;
        };
        // Exactly one "bind" charge landed for the whole contested call (each of the 3 dimensions counted once → 3),
        // and no "discovery" charge was made.
        expect(await bucket("bind")).toBe(3);
        expect(await bucket("discovery")).toBe(0);
        // A later call with the same command is a HISTORICAL recovery: it charges "discovery", never "bind" again.
        expect(await service.bind(input, binder)).toEqual(first);
        expect(discoveryVerifyCalls).toBe(1);
        expect(await bucket("bind")).toBe(3);
        expect(await bucket("discovery")).toBe(3);
    });

    it("a paid call that loses the same commandId to a completed competitor re-verifies via verifyExisting: no discovery charge, and a revoked permission still rejects", async () => {
        const fixedNow = Date.now();
        const limiter = new OnboardingRateLimitService(db.getRepository(OnboardingRateLimitBucketEntity), () => fixedNow);
        const budget = { actor: actor.actorId, client: actor.clientId, instance: "a".repeat(64) };
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "a".repeat(64) };
        const repositoryId = randomUUID();
        const seedReceiptId = randomUUID();
        // The competitor command must carry the SAME fingerprint as this bind() call, otherwise it is a
        // SETUP_COMMAND_REUSED mismatch rather than a completed competitor of the same request.
        const stable = (value: any): string => Array.isArray(value) ? `[${value.map(stable).join(",")}]`
            : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`
            : JSON.stringify(value);
        const { createHash } = await import("node:crypto");
        const fingerprint = createHash("sha256").update(stable({ connectionId: input.connectionId, remoteId: input.remoteId,
            expectedNamespaceId: input.expectedNamespaceId })).digest("hex");
        // A stale created receipt for the same remote identity (its owner command is a DIFFERENT command id).
        await db.getRepository("op_onboarding_bind_receipt").save(db.getRepository("op_onboarding_bind_receipt").create({
            id: seedReceiptId, actorId: actor.actorId, clientId: actor.clientId, commandId: randomUUID(), connectionId: input.connectionId,
            remoteId: input.remoteId, expectedNamespaceId: input.expectedNamespaceId, instanceKey: input.instanceKey, repositoryId,
            fingerprint, state: "created", failureCode: null,
        }));
        let bindVerifyCalls = 0;
        let verifyExistingCalls = 0;
        let discoveryVerifyCalls = 0;
        let revoked = false;
        let competitorSeeded = false;
        let pendingCompetitor: { commandId: string; receiptId: string } | null = null;
        const binder: RepositoryBinder & { bind: jest.Mock } = {
            atomicLocal: true,
            verify: async (_id, newCommand) => {
                await limiter.consume(newCommand ? "bind" : "discovery", budget);
                if (newCommand) bindVerifyCalls += 1; else discoveryVerifyCalls += 1;
                // The competitor completes the SAME commandId while this call holds its single bind charge. It must be
                // seeded OUTSIDE the takeover transaction (a write from inside that transaction would be rolled back
                // together with our colliding insert). verify() runs before the takeover and outside it.
                if (newCommand && pendingCompetitor) {
                    competitorSeeded = true;
                    const { commandId, receiptId } = pendingCompetitor;
                    pendingCompetitor = null;
                    await db.getRepository("op_onboarding_command").save(db.getRepository("op_onboarding_command").create({
                        id: randomUUID(), actorId: actor.actorId, clientId: actor.clientId, commandScope: "root",
                        commandId, flowId: null, commandType: "bind", fingerprint, state: "completed",
                        result: { state: "created", receiptId, repositoryId }, failureCode: null, completedAt: new Date(),
                    }));
                }
            },
            // Re-verification of identity / live permission. It MUST still run on the paid path and MUST be able to reject.
            verifyExisting: async () => {
                verifyExistingCalls += 1;
                if (revoked) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
            },
            lockExisting: async () => {
                // The takeover INSERT collides with the competitor command seeded by verify(): the unique error is
                // caught inside recoverContestedBind and the alias path recovers the competitor result.
                return false;
            },
            bind: jest.fn(async value => ({ repositoryId: randomUUID(), ...value })),
        };
        // The seed receipt has no owner command, so the alias owner check in the takeover branch would refuse; give the
        // seed receipt a matching completed owner so the only collision is the one on OUR commandId.
        const seedOwner = await db.getRepository("op_onboarding_bind_receipt").findOne({ where: { id: seedReceiptId } }) as { commandId: string } | undefined;
        await db.getRepository("op_onboarding_command").save(db.getRepository("op_onboarding_command").create({
            id: randomUUID(), actorId: actor.actorId, clientId: actor.clientId, commandScope: "root",
            commandId: seedOwner?.commandId, flowId: null, commandType: "bind", fingerprint, state: "completed",
            result: { state: "created", receiptId: seedReceiptId, repositoryId }, failureCode: null, completedAt: new Date(),
        }));
        // BEFORE the call: tell verify() to complete a competitor for OUR commandId once the bind charge has landed.
        pendingCompetitor = { commandId: input.commandId, receiptId: seedReceiptId };
        const first = await service.bind(input, binder);
        expect(competitorSeeded).toBe(true);
        expect(pendingCompetitor).toBeNull();
        expect(first).toMatchObject({ state: "created", repositoryId });
        expect(bindVerifyCalls).toBe(1);
        expect(verifyExistingCalls).toBe(1);
        expect(discoveryVerifyCalls).toBe(0);
        const bucket = async (name: "bind" | "discovery") => {
            const rows = await db.getRepository(OnboardingRateLimitBucketEntity).find();
            const { createHash } = await import("node:crypto");
            let total = 0;
            for (const row of rows) for (const dimension of ["actor", "client", "instance"] as const) {
                const window = Math.floor(fixedNow / 60_000) * 60_000;
                if (row.keyHash === createHash("sha256").update(JSON.stringify([name, dimension, budget[dimension], window])).digest("hex")) total += row.count;
            }
            return total;
        };
        expect(await bucket("bind")).toBe(3);
        expect(await bucket("discovery")).toBe(0);
        // Security: having paid does NOT buy a bypass. If the live permission is revoked, the re-verification must reject.
        revoked = true;
        // A NEW commandId that again pays once and then loses to a completed same-commandId competitor: this is the
        // paid competitor-recovery path, and its verifyExisting re-check MUST reject the revoked permission.
        const secondInput = { ...input, commandId: randomUUID() };
        pendingCompetitor = { commandId: secondInput.commandId, receiptId: seedReceiptId };
        const second = await service.bind(secondInput, binder).catch(error => error);
        expect(second).toBeInstanceOf(OnboardingError);
        expect((second as OnboardingError).code).toBe("SETUP_IDENTITY_MISMATCH");
        expect(verifyExistingCalls).toBe(2);
        expect(discoveryVerifyCalls).toBe(0);
        // The rejected call charged its own single bind (3) and never discovery; the first call charge is untouched.
        expect(await bucket("bind")).toBe(6);
        expect(await bucket("discovery")).toBe(0);
    });

    it("recovers bind responses and concurrent commands while isolating actor and OAuth client lookups", async () => {
        const flow = await start();
        const binder: RepositoryBinder & { bind: jest.Mock } = { bind: jest.fn(async input => ({ repositoryId: randomUUID(), ...input })) };
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "a".repeat(64) };
        const [first, raced] = await Promise.all([service.bind(input, binder), service.bind(input, binder).catch(error => error)]);
        expect(first.state).toBe("created");
        expect(raced.code).toBe("SETUP_COMMAND_IN_PROGRESS");
        expect(binder.bind).toHaveBeenCalledTimes(1);
        expect(await service.bind(input, binder)).toEqual(first);
        expect(binder.bind).toHaveBeenCalledTimes(1);
        await expect(service.bind({ ...input, remoteId: "43" }, binder)).rejects.toThrow("SETUP_COMMAND_REUSED");
        expect(await service.get({ ...actor, commandId: input.commandId })).toEqual(first);
        await expect(service.get({ actorId: "actor-2", clientId: actor.clientId, commandId: input.commandId })).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
        await expect(service.get({ actorId: actor.actorId, clientId: "client-2", commandId: input.commandId })).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
        await expect(service.get({ actorId: "actor-2", clientId: actor.clientId, flowId: flow.flowId })).rejects.toThrow("SETUP_FLOW_NOT_FOUND");
    });

    it("recovers the committed bind receipt if the transaction acknowledgement is lost", async () => {
        const fixedNow = Date.now();
        const limiter = new OnboardingRateLimitService(db.getRepository(OnboardingRateLimitBucketEntity), () => fixedNow);
        const budget = { actor: actor.actorId, client: actor.clientId, instance: "b".repeat(64) };
        let bindCharges = 0; let discoveryCharges = 0; let verifyExistingCalls = 0; let revoked = false;
        const binder: RepositoryBinder & { bind: jest.Mock } = {
            admit: async manager => { await limiter.consume("bind", budget, manager); bindCharges += 1; },
            verify: async (_id, newCommand) => {
                await limiter.consume(newCommand ? "bind" : "discovery", budget);
                if (newCommand) bindCharges += 1; else discoveryCharges += 1;
            },
            verifyExisting: async () => { verifyExistingCalls += 1; if (revoked) throw new OnboardingError("SETUP_IDENTITY_MISMATCH"); },
            bind: jest.fn(async input => ({ repositoryId: randomUUID(), ...input })),
        };
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "b".repeat(64) };
        const manager = db.getRepository("op_onboarding_command").manager;
        const transaction = manager.transaction.bind(manager);
        let calls = 0;
        const spy = jest.spyOn(manager, "transaction");
        (spy as jest.Mock).mockImplementation(async work => {
            const call = ++calls;
            const result = await transaction(work);
            // call 1 = plain reservation (admit inside, commits). call 2 = the FINAL binding transaction: it COMMITS,
            // then the acknowledgement is lost. The catch path re-reads the completed command and must recover it as the
            // SAME paid call: verifyExisting (identity/permission only), never a second bind or discovery charge.
            if (call === 2) throw new Error("fixture commit acknowledgement lost");
            return result;
        });
        const bucket = async (name: "bind" | "discovery") => {
            const rows = await db.getRepository(OnboardingRateLimitBucketEntity).find();
            const { createHash } = await import("node:crypto");
            let total = 0;
            for (const row of rows) for (const dimension of ["actor", "client", "instance"] as const) {
                const window = Math.floor(fixedNow / 60_000) * 60_000;
                if (row.keyHash === createHash("sha256").update(JSON.stringify([name, dimension, budget[dimension], window])).digest("hex")) total += row.count;
            }
            return total;
        };
        try {
            const confirmed = await service.bind(input, binder);
            expect(confirmed).toMatchObject({ state: "created", repositoryId: expect.any(String) });
            expect(binder.bind).toHaveBeenCalledTimes(1);
            expect(bindCharges).toBe(1);
            expect(verifyExistingCalls).toBe(1);
            expect(discoveryCharges).toBe(0);
            expect(await bucket("bind")).toBe(3);
            expect(await bucket("discovery")).toBe(0);
            // A LATER independent lookup of the same command is a historical query: it still charges discovery (once),
            // never bind, and does not replay the binding.
            expect(await service.bind(input, binder)).toEqual(confirmed);
            expect(await service.get({ ...actor, commandId: input.commandId })).toEqual(confirmed);
            expect(discoveryCharges).toBe(1);
            expect(bindCharges).toBe(1);
            expect(await bucket("bind")).toBe(3);
            expect(await bucket("discovery")).toBe(3);
            // Security: the paid path still re-checks live permission. Revoke and repeat the lost-ack recovery: it must reject.
            revoked = true;
            calls = 0;
            // A DIFFERENT remote identity so the second call takes the plain path (no receipt collision), pays once, and
            // loses the final transaction acknowledgement again.
            const secondInput = { ...input, commandId: randomUUID(), instanceKey: "c".repeat(64) };
            const secondError = await service.bind(secondInput, binder).catch(error => error);
            expect(secondError).toBeInstanceOf(OnboardingError);
            expect((secondError as OnboardingError).code).toBe("SETUP_IDENTITY_MISMATCH");
            expect(bindCharges).toBe(2);
            expect(verifyExistingCalls).toBe(2);
            expect(await bucket("bind")).toBe(6);
            expect(discoveryCharges).toBe(1);
            expect(await bucket("discovery")).toBe(3);
        } finally { spy.mockRestore(); }
    });

    // Every recoverBind entry point reached AFTER the single bind charge, driven through the real service with the real
    // limiter. One table row per entry so a future edit that drops the paid flag fails a named case instead of slipping
    // through. The independent entry (bind() start → previous) is listed too and MUST keep charging discovery.
    it.each([
        { name: "expired claim after reservation (before the final transaction)", entry: "expired-claim" as const,
          expect: { bind: 1, discovery: 0, verifyExisting: 1 } },
        { name: "final transaction failed; the closing raced read finds the completed command", entry: "failed-final" as const,
          expect: { bind: 1, discovery: 0, verifyExisting: 1 } },
        { name: "independent later call finding the previous command", entry: "historical" as const,
          // Counters are reset before the independent call: it must charge discovery ONLY, never bind.
          expect: { bind: 0, discovery: 1, verifyExisting: 0 } },
    ])("paid recovery: $name", async ({ entry, expect: expected }) => {
        const recoverCalls: boolean[] = [];
        const recoverSpy = jest.spyOn(service as unknown as { recoverBind: (...args: unknown[]) => Promise<unknown> }, "recoverBind");
        try {
            const fixedNow = Date.now();
            const limiter = new OnboardingRateLimitService(db.getRepository(OnboardingRateLimitBucketEntity), () => fixedNow);
            const budget = { actor: actor.actorId, client: actor.clientId, instance: "p".repeat(64) };
            const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "43", expectedNamespaceId: "7", instanceKey: "d".repeat(64) };
            let bindCharges = 0; let discoveryCharges = 0; let verifyExistingCalls = 0;
            const commands = db.getRepository("op_onboarding_command");
            const completeOwnCommand = async () => {
                // Make the own pending command look COMPLETED (binding confirmed) so recoverBind reaches the verify branch
                await commands.update({ commandId: input.commandId }, { state: "completed", completedAt: new Date(),
                    result: { state: "created", receiptId: "r".repeat(36), repositoryId: randomUUID() } });
            };
            const binder: RepositoryBinder & { bind: jest.Mock } = {
                atomicLocal: true,
                admit: async manager => {
                    await limiter.consume("bind", budget, manager); bindCharges += 1;
                    // Runs INSIDE the reservation transaction (committed, so the row change survives) and BEFORE the
                    // post-reservation claimExpired check, which is the only hook that can reach that entry with a
                    // completed row. Advancing the shared clock makes the claim look expired to that check.
                    if (entry === "expired-claim") {
                        await completeOwnCommand();
                        clock = new Date(clock.getTime() + SETUP_CLAIM_TIMEOUT_MS + 1);
                    }
                },
                verify: async (_id, newCommand) => {
                    await limiter.consume(newCommand ? "bind" : "discovery", budget);
                    if (newCommand) bindCharges += 1; else discoveryCharges += 1;
                },
                verifyExisting: async () => { verifyExistingCalls += 1; },
                bind: jest.fn(async () => {
                    if (entry === "failed-final") throw new Error("fixture final binding write failed");
                    return { repositoryId: randomUUID(), connectionId: input.connectionId, remoteId: input.remoteId,
                        expectedNamespaceId: input.expectedNamespaceId, instanceKey: input.instanceKey };
                }),
            };
            // failed-final: the FIRST re-read in the catch must still see "pending" (so the 341 entry is NOT taken); the
            // competitor completes the command only right before the closing CONDITIONAL update, which must then match 0
            // rows, so the closing raced read recovers the completed command through the 357 entry.
            let affected: number | undefined;
            // Transaction-scoped repositories are fresh instances, so the spy must live on the Repository prototype and
            // filter by the entity target; an instance spy on service.commands never sees the closing update.
            const prototypeUpdate = Repository.prototype.update;
            const updateSpy = entry === "failed-final" ? jest.spyOn(Repository.prototype, "update") : undefined;
            try {
                if (updateSpy) {
                    updateSpy.mockImplementation((async function (this: Repository<OnboardingCommandEntity>, criteria: Record<string, unknown>, ...rest: unknown[]) {
                        if (this.target !== OnboardingCommandEntity) return prototypeUpdate.apply(this, [criteria, ...rest]);
                        const patch = rest[0] as { state?: string } | undefined;
                        // holdClaim also issues update({id, state:"pending"}, {state:"pending"}); skip it so the final transaction
                        // really enters binder.bind and fails there. Only the CLOSING update (patch state failed/unconfirmed) is
                        // preceded by the competitor completing the command.
                        const closing = !!patch && patch.state !== "pending";
                        if (closing && criteria && typeof criteria === "object" && "state" in criteria && criteria.state === "pending" && affected === undefined) {
                            await completeOwnCommand();
                        }
                        const result = await prototypeUpdate.apply(this, [criteria, ...rest]);
                        if (closing) affected = result.affected;
                        return result;
                    }) as typeof prototypeUpdate);
                }
                expect(await service.bind(input, binder)).toMatchObject({ state: "created" });
                if (entry === "historical") {
                    // A LATER, independent call that finds the previous command: the entry at the very start of bind().
                    bindCharges = 0; discoveryCharges = 0; verifyExistingCalls = 0;
                    expect(await service.bind(input, binder)).toMatchObject({ state: "created" });
                }
                expect({ bind: bindCharges, discovery: discoveryCharges, verifyExisting: verifyExistingCalls }).toEqual(expected);
                if (entry === "failed-final") {
                    expect(affected).toBe(0);
                    expect(recoverSpy).toHaveBeenCalledTimes(1);
                }
                // Prove the row went through the INTENDED entry: the paid flag must match the phase, and the independent
                // entry must be false. (This is what prevents a future edit from silently dropping the flag.)
                const flags = recoverSpy.mock.calls.map(call => call[2] === true);
                if (entry === "historical") expect(flags).toEqual([false]);
                else { expect(flags.length).toBeGreaterThan(0); expect(flags.every(Boolean)).toBe(true); }
            } finally {
                // Restore unconditionally: a failed assertion must never leak a prototype / service spy into later tests.
                updateSpy?.mockRestore();
            }
        } finally {
            recoverSpy.mockRestore();
        }
    });

    it("closes an abandoned advance as unconfirmed and rejects a delayed local write", async () => {
        const flow = await start();
        const input = { ...actor, flowId: flow.flowId, commandId: randomUUID(), expectedRevision: 0, action: "external-authorization" as const };
        let release!: () => void;
        let entered!: () => void;
        const enteredAdapter = new Promise<void>(resolve => entered = resolve);
        const paused = new Promise<void>(resolve => release = resolve);
        const persist = jest.fn(async () => ({}));
        const worker = adapter({ execute: jest.fn(async () => { entered(); await paused; return { persist }; }) });
        const original = service.advance(input, worker);
        await enteredAdapter;
        const resumed = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_command"),
            db.getRepository("op_onboarding_callback_ticket"), db.getRepository("op_onboarding_bind_receipt"), () => clock);
        try {
            clock = new Date(clock.getTime() + SETUP_CLAIM_TIMEOUT_MS - 1);
            await expect(resumed.advance(input, worker)).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
            clock = new Date(clock.getTime() + 1);
            const receipt = { state: "STARTED", revision: 0, failureCode: "SETUP_OUTCOME_UNCONFIRMED", retryable: false };
            const results = await Promise.all([resumed.get({ ...actor, flowId: flow.flowId }), resumed.get({ ...actor, commandId: input.commandId })]);
            expect(results).toEqual([expect.objectContaining(receipt), expect.objectContaining(receipt)]);
            await expect(resumed.advance({ ...input, commandId: randomUUID() }, worker)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
            expect(worker.execute).toHaveBeenCalledTimes(1);
        } finally { release(); }
        await expect(original).resolves.toMatchObject({ failureCode: "SETUP_OUTCOME_UNCONFIRMED" });
        expect(persist).not.toHaveBeenCalled();
    });

    it("closes an abandoned bind from a competing command without replaying it", async () => {
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "b".repeat(64) };
        let entered!: () => void;
        let release!: () => void;
        const preparing = new Promise<void>(resolve => entered = resolve);
        const paused = new Promise<void>(resolve => release = resolve);
        const binder = { prepare: jest.fn(async () => { entered(); await paused; }),
            bind: jest.fn(async value => ({ repositoryId: randomUUID(), ...value })) };
        const original = service.bind(input, binder);
        await preparing;
        try {
            const competing = { ...input, commandId: randomUUID() };
            await expect(service.bind(competing, binder)).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
            clock = new Date(clock.getTime() + SETUP_CLAIM_TIMEOUT_MS);
            await expect(service.bind(competing, binder)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
            await expect(service.get({ ...actor, commandId: input.commandId })).resolves.toMatchObject({ state: "unconfirmed" });
            await expect(service.bind(input, binder)).resolves.toMatchObject({ state: "unconfirmed", repositoryId: null });
        } finally { release(); }
        await expect(original).resolves.toMatchObject({ state: "unconfirmed" });
        expect(binder.prepare).toHaveBeenCalledTimes(1);
        expect(binder.bind).not.toHaveBeenCalled();
    });

    it("releases only an expired local-only bind and fences the delayed worker", async () => {
        await db.query("CREATE TABLE fixture_bound_repository (id varchar(36) PRIMARY KEY)");
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "a".repeat(64) };
        let entered!: () => void;
        let release!: () => void;
        const preparing = new Promise<void>(resolve => entered = resolve);
        const paused = new Promise<void>(resolve => release = resolve);
        const bind = jest.fn<ReturnType<RepositoryBinder["bind"]>, Parameters<RepositoryBinder["bind"]>>(async (value, manager) => {
            const repositoryId = randomUUID();
            await manager.query("INSERT INTO fixture_bound_repository (id) VALUES (?)", [repositoryId]);
            return { ...value, repositoryId };
        });
        const old = service.bind(input, { atomicLocal: true, prepare: async () => { entered(); await paused; }, bind })
            .catch(error => error);
        const competing = { ...input, commandId: randomUUID() };
        const next: RepositoryBinder = { atomicLocal: true, prepare: jest.fn(async () => undefined), bind };
        const authorize = jest.fn(async () => undefined);
        await preparing;
        try {
            await expect(service.bind(competing, next, authorize)).rejects.toThrow("SETUP_COMMAND_IN_PROGRESS");
            expect(next.prepare).not.toHaveBeenCalled();
            clock = new Date(clock.getTime() + SETUP_CLAIM_TIMEOUT_MS);
            const [expired, created] = await Promise.all([
                service.get({ ...actor, commandId: input.commandId }),
                service.bind(competing, next, authorize),
            ]);
            expect(expired).toMatchObject({ state: "rejected", failureCode: "SETUP_BIND_CLAIM_EXPIRED", repositoryId: null });
            expect(created).toMatchObject({ state: "created" });
            expect(authorize.mock.calls.length).toBeGreaterThanOrEqual(2);
            expect(next.prepare).toHaveBeenCalledTimes(1);
            await expect(service.bind(input, next)).rejects.toThrow("SETUP_BIND_CLAIM_EXPIRED");
        } finally { release(); }
        expect(await old).toMatchObject({ code: "SETUP_BIND_CLAIM_EXPIRED" });
        expect(bind).toHaveBeenCalledTimes(1);
        expect(await db.query("SELECT id FROM fixture_bound_repository")).toHaveLength(1);
    });

    it("reconciles an expired bind only from an already-confirmed binding receipt", async () => {
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "c".repeat(64) };
        const binder = { bind: jest.fn(async value => ({ repositoryId: randomUUID(), ...value })), verify: jest.fn(async () => undefined) };
        const first = await service.bind(input, binder);
        await db.getRepository("op_onboarding_command").update({ commandId: input.commandId }, { state: "pending", result: { localBind: true }, completedAt: null });
        clock = new Date(clock.getTime() + SETUP_CLAIM_TIMEOUT_MS);
        await expect(service.bind(input, binder)).resolves.toEqual(expect.objectContaining({ state: "created", repositoryId: first.repositoryId }));
        expect(binder.verify).toHaveBeenCalledWith(first.repositoryId);
        expect(binder.bind).toHaveBeenCalledTimes(1);
    });

    it("keeps unknown bind outcomes queryable and never automatically replays the non-idempotent write", async () => {
        const binder: RepositoryBinder & { bind: jest.Mock } = { bind: jest.fn(async () => { throw new Error("response lost"); }) };
        const input = { ...actor, commandId: randomUUID(), connectionId: randomUUID(), remoteId: "42", expectedNamespaceId: "7", instanceKey: "b".repeat(64) };
        await expect(service.bind(input, binder)).rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect(binder.bind).toHaveBeenCalledTimes(1);
        expect(await service.bind(input, binder)).toMatchObject({ state: "unconfirmed", failureCode: "SETUP_OUTCOME_UNCONFIRMED" });
        expect(binder.bind).toHaveBeenCalledTimes(1);
        expect(await service.get({ ...actor, commandId: input.commandId })).toMatchObject({ state: "unconfirmed" });
    });
});
