import { Injectable, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EntityManager, IsNull, Repository } from "typeorm";
import { assertRepositoryOnboardingSelection, canonicalRepositoryBaseUrl, RepositoryOnboardingInputError, RepositoryProviderError } from "@mosaic-base/repository-provider";
import type { RepositoryOnboardingSelection } from "@mosaic-base/repository-provider";
import { databaseTransaction } from "../../../shared/database/transaction";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { acceptsTargetSelection, TargetDriverDescriptor } from "../contract/target-driver-descriptor";
import type { RepositoryOnboardingCatalog } from "../repositories/repository-onboarding.catalog";
import {
    OnboardingBindReceiptEntity, OnboardingCallbackTicketEntity, OnboardingCommandEntity, OnboardingFlowEntity,
    OnboardingFlowState, OnboardingResourceType, wasEnabledTarget,
} from "./onboarding.entity";

const COMMAND_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const CLIENT_ID = /^[A-Za-z0-9_.:-]{1,256}$/;
const ROOT = "root";
export const TARGET_PROBE_FRESHNESS_MS = 60_000;
export const SETUP_CLAIM_TIMEOUT_MS = 5 * 60_000;
const digest = (value: unknown) => createHash("sha256").update(stable(value)).digest("hex");
const unique = (error: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(error?.driverError?.code ?? error?.code);

export type SetupErrorCode = "SETUP_INPUT_INVALID" | "SETUP_ACCESS_DENIED" | "SETUP_CAPABILITY_UNSUPPORTED" | "SETUP_CATALOG_STALE"
    | "SETUP_FLOW_NOT_FOUND" | "SETUP_FLOW_EXPIRED" | "SETUP_STATE_CONFLICT" | "SETUP_COMMAND_REUSED"
    | "SETUP_COMMAND_IN_PROGRESS" | "SETUP_ADAPTER_INCOMPATIBLE" | "SETUP_CALLBACK_INVALID" | "SETUP_OUTCOME_UNCONFIRMED"
    | "SETUP_IDENTITY_MISMATCH" | "SETUP_SCOPE_INVALID" | "SETUP_REMOTE_UNAVAILABLE";

export class OnboardingError extends Error {
    constructor(readonly code: string, readonly options: { retryable?: boolean; retryAfter?: number; unconfirmed?: boolean; flowId?: string; revision?: number; state?: OnboardingFlowState } = {}) {
        super(code);
        this.name = "OnboardingError";
    }
}

export type TargetOnboardingSelection = {
    driverKey: string;
    strategy: "access-token";
    options: Record<string, unknown> & { name: string; baseUrl: string; cloudConfirmed: boolean };
};
export type OnboardingSelection = RepositoryOnboardingSelection | TargetOnboardingSelection;
export type OnboardingAction = "external-authorization" | "credential-stored" | "begin-installation" | "installation-verified"
    | "verify" | "configure" | "complete" | "finalize" | "probe" | "enable";

export interface OnboardingActorClient { actorId: string; clientId: string }
export interface OnboardingAuthorizationContext {
    operation: "start" | "get" | "advance" | "bind";
    flowId?: string;
    connectionId?: string;
    expectedNamespaceId?: string;
    remoteId?: string;
    repositoryId?: string;
}
export type AuthorizeOnboarding = (context: OnboardingAuthorizationContext) => void | Promise<void>;

export interface OnboardingAdapterResult {
    outcome?: "confirmed" | "unconfirmed";
    failure?: { code: string; retryable: boolean; retryAfter?: number };
    remoteIdentity?: Record<string, unknown> | null;
    capabilities?: Record<string, unknown> | null;
    connectionId?: string | null;
    targetId?: string | null;
    targetFinalizedAt?: Date | null;
    targetProbedAt?: Date | null;
    expiresAt?: Date;
    persist?: (manager: EntityManager) => Promise<OnboardingAdapterResult>;
}
export interface OnboardingAdapter {
    supportsSnapshot(flow: OnboardingFlowEntity): boolean;
    execute(action: OnboardingAction, flow: OnboardingFlowEntity, input: Record<string, unknown>): Promise<OnboardingAdapterResult | void>;
    onCommitted?(action: OnboardingAction, view: OnboardingFlowView): Promise<void>;
}
type AdmitFlow = (manager: EntityManager, flow: OnboardingFlowEntity) => Promise<void>;

export interface RepositoryBinder {
    /** Preparation is read-only and the binding write uses only the supplied transaction. */
    atomicLocal?: true;
    admit?(manager: EntityManager): Promise<void>;
    prepare?(): Promise<void>;
    verify?(repositoryId: string, newCommand?: boolean): Promise<void>;
    /**
     * Re-verify an existing binding WITHOUT charging any budget. Used when the same bind() call already committed its
     * single "bind" charge (via admit or a first verify) and a contested retry must still confirm identity / live
     * permissions before taking the receipt over. Falls back to `verify(id)` (discovery charge) when not provided.
     */
    verifyExisting?(repositoryId: string): Promise<void>;
    /** Recheck the already verified local row under the claim transaction. False means an exact, unbound row. */
    lockExisting?(manager: EntityManager, repositoryId: string): Promise<boolean>;
    bind(input: { connectionId: string; remoteId: string; expectedNamespaceId: string; instanceKey: string; actorId: string }, manager: EntityManager): Promise<{
        repositoryId: string; instanceKey: string; remoteId: string; connectionId: string; expectedNamespaceId: string;
    }>;
}

export type OnboardingFlowView = ReturnType<OnboardingFlowService["view"]>;

@Injectable()
export class OnboardingFlowService {
    constructor(
        @InjectRepository(OnboardingFlowEntity) readonly flows: Repository<OnboardingFlowEntity>,
        @InjectRepository(OnboardingCommandEntity) readonly commands: Repository<OnboardingCommandEntity>,
        @InjectRepository(OnboardingCallbackTicketEntity) readonly tickets: Repository<OnboardingCallbackTicketEntity>,
        @InjectRepository(OnboardingBindReceiptEntity) readonly bindReceipts: Repository<OnboardingBindReceiptEntity>,
        @Optional() private readonly now: () => Date = () => new Date(),
    ) {}

    async start(input: OnboardingActorClient & {
        commandId: string; flowVersion: number; catalogRevision: string; resource: OnboardingSelection; expiresAt?: Date;
        context?: Record<string, unknown>;
    }, catalog: ReturnType<RepositoryOnboardingCatalog["get"]>, authorize: AuthorizeOnboarding = allow, admit?: AdmitFlow): Promise<OnboardingFlowView> {
        this.actorClient(input);
        if (!COMMAND_ID.test(input.commandId) || !Number.isInteger(input.flowVersion) || !/^[a-f0-9]{64}$/.test(input.catalogRevision)) invalid();
        this.validateSelection(input.resource);
        await authorize({ operation: "start" });
        const options = { ...input.resource.options, baseUrl: canonicalSetupBaseUrl(input.resource.options.baseUrl) };
        const fingerprint = digest({ flowVersion: input.flowVersion, catalogRevision: input.catalogRevision, resource: { ...input.resource, options } });
        const previous = await this.command(input, ROOT, input.commandId);
        if (previous) {
            this.sameFingerprint(previous, fingerprint);
            return this.recoverCommand(previous);
        }
        if (input.flowVersion !== catalog.flowVersion || input.catalogRevision !== catalog.catalogRevision)
            throw new OnboardingError("SETUP_CATALOG_STALE");
        const descriptor = this.descriptor(catalog, input.resource);
        const flowId = randomUUID();
        const instanceId = randomUUID();
        const ttl = input.resource.strategy === "github-app-manifest" ? 24 * 60 * 60_000 : 30 * 60_000;
        const expiresAt = input.expiresAt ?? new Date(this.now().getTime() + ttl);
        if (expiresAt <= this.now()) throw new OnboardingError("SETUP_FLOW_EXPIRED");
        try {
            return await databaseTransaction(this.flows.manager, async manager => {
                const flow = manager.getRepository(OnboardingFlowEntity).create({
                    id: flowId, resourceType: resourceType(input.resource), providerKind: "provider" in input.resource ? input.resource.provider : null,
                    driverKey: "driverKey" in input.resource ? input.resource.driverKey : null, strategy: input.resource.strategy,
                    instanceId, flowVersion: input.flowVersion, catalogRevision: input.catalogRevision, revision: 0, state: "STARTED",
                    resumeState: null, failureCode: null, retryable: false, options, context: input.context ?? null,
                    descriptorSnapshot: descriptor,
                    remoteIdentity: null, capabilities: null, createdBy: input.actorId, clientId: input.clientId, connectionId: null, targetId: null,
                    targetFinalizedAt: null, targetProbedAt: null, unconfirmedAction: null, expiresAt,
                });
                await manager.getRepository(OnboardingFlowEntity).insert(flow);
                await manager.getRepository(OnboardingCommandEntity).insert(manager.getRepository(OnboardingCommandEntity).create({
                    id: randomUUID(), actorId: input.actorId, clientId: input.clientId, commandScope: ROOT, commandId: input.commandId,
                    flowId, commandType: "start", fingerprint, state: "completed", result: this.view(flow), failureCode: null, completedAt: this.now(),
                }));
                await admit?.(manager, flow);
                return this.view(flow);
            });
        } catch (error) {
            if (!unique(error)) throw error;
            const raced = await this.command(input, ROOT, input.commandId);
            if (!raced) throw error;
            this.sameFingerprint(raced, fingerprint);
            return this.recoverCommand(raced);
        }
    }

    async get(input: OnboardingActorClient & ({ flowId: string; commandId?: never } | { commandId: string; flowId?: never }),
        authorize: AuthorizeOnboarding = allow): Promise<Record<string, unknown>> {
        this.actorClient(input);
        if ((input.flowId === undefined) === (input.commandId === undefined) || input.flowId !== undefined && !COMMAND_ID.test(input.flowId) || input.commandId !== undefined && !COMMAND_ID.test(input.commandId)) invalid();
        await authorize({ operation: "get", flowId: input.flowId });
        if (input.flowId) {
            const flow = await this.flows.findOne(input.flowId);
            if (!flow || flow.createdBy !== input.actorId || flow.clientId !== input.clientId) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
            return this.view(await this.reconcileFlowClaim(flow));
        }
        const rows = await this.commands.find({ actorId: input.actorId, clientId: input.clientId, commandId: input.commandId });
        if (rows.length !== 1) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
        const [command] = rows;
        if (command.commandType === "bind") {
            const receipt = (command.state === "pending" ? null : command.result) ?? await this.bindReceipts.findOne({ actorId: input.actorId, clientId: input.clientId, commandId: input.commandId });
            if (!receipt) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
            await authorize({ operation: "bind", connectionId: String(receipt.connectionId), remoteId: String(receipt.remoteId),
                expectedNamespaceId: String(receipt.expectedNamespaceId), repositoryId: typeof receipt.repositoryId === "string" ? receipt.repositoryId : undefined });
        }
        return this.recoverCommand(command);
    }

    async advance(input: OnboardingActorClient & {
        flowId: string; commandId: string; expectedRevision: number; action: OnboardingAction; input?: Record<string, unknown>;
    }, adapter: OnboardingAdapter, authorize: AuthorizeOnboarding = allow, admit?: AdmitFlow): Promise<OnboardingFlowView> {
        this.actorClient(input);
        if (!COMMAND_ID.test(input.flowId) || !COMMAND_ID.test(input.commandId) || !Number.isInteger(input.expectedRevision) || input.expectedRevision < 0 ||
            !ACTIONS.includes(input.action) || input.input !== undefined && !isRecord(input.input)) invalid();
        await authorize({ operation: "advance", flowId: input.flowId });
        const fingerprint = digest({ action: input.action, expectedRevision: input.expectedRevision, input: input.input ?? {} });
        const previous = await this.command(input, input.flowId, input.commandId);
        if (previous) {
            this.sameFingerprint(previous, fingerprint);
            return this.recoverCommand(previous) as Promise<OnboardingFlowView>;
        }
        const flow = await this.reconcileFlowClaim(await this.ownedFlow(input.flowId, input));
        if (flow.unconfirmedAction) throw new OnboardingError(flow.failureCode ? "SETUP_OUTCOME_UNCONFIRMED" : "SETUP_COMMAND_IN_PROGRESS",
            { flowId: flow.id, revision: flow.revision, state: flow.state });
        await this.assertLive(flow);
        const resumable = flow.state === "FAILED" && flow.retryable && flow.resumeState ? { ...flow, state: flow.resumeState } : flow;
        if (flow.revision !== input.expectedRevision) throw new OnboardingError("SETUP_STATE_CONFLICT", { flowId: flow.id, revision: flow.revision });
        const compatible = flow.flowVersion === 1 && adapter.supportsSnapshot(flow);
        if (compatible) this.assertTransition(resumable, input.action);
        const command = this.commands.create({ id: randomUUID(), actorId: input.actorId, clientId: input.clientId, commandScope: input.flowId,
            commandId: input.commandId, flowId: input.flowId, commandType: "advance", fingerprint, state: "pending", result: null,
            failureCode: null, completedAt: null, createdAt: this.now() });
        try {
            await databaseTransaction(this.commands.manager, async manager => {
                const claimed = await manager.getRepository(OnboardingFlowEntity).update(
                    { id: flow.id, revision: flow.revision, unconfirmedAction: IsNull() },
                    { unconfirmedAction: input.action, failureCode: null, retryable: false });
                if (!claimed.affected) throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS", { flowId: flow.id, revision: flow.revision });
                await manager.getRepository(OnboardingCommandEntity).insert(command);
                if (compatible) await admit?.(manager, flow);
            });
        } catch (error) {
            if (!unique(error) && !(error instanceof OnboardingError)) throw error;
            const raced = await this.command(input, input.flowId, input.commandId);
            if (!raced) {
                if (error instanceof OnboardingError) throw new OnboardingError(error.code,
                    { ...error.options, flowId: flow.id, revision: flow.revision, state: flow.state });
                throw error;
            }
            this.sameFingerprint(raced, fingerprint);
            return this.recoverCommand(raced) as Promise<OnboardingFlowView>;
        }
        if (!compatible) {
            const view = await this.failAdvance(flow, command, "SETUP_ADAPTER_INCOMPATIBLE", false);
            await adapter.onCommitted?.(input.action, view);
            return view;
        }
        let writing = !["verify", "configure", "probe"].includes(input.action);
        try {
            if (this.claimExpired(command)) return this.recoverCommand(command);
            const prepared = await adapter.execute(input.action, resumable, input.input ?? {}) || {};
            writing = writing || !!prepared.persist;
            const saved = await databaseTransaction(this.flows.manager, async manager => {
                await this.holdClaim(manager, command);
                if (prepared.persist && this.enrollmentExpired(flow)) throw new OnboardingError("SETUP_FLOW_EXPIRED");
                const result = prepared.persist ? { ...prepared, ...await prepared.persist(manager) } : prepared;
                if (result.outcome === "unconfirmed" ||
                    input.action === "complete" && !flow.connectionId && !result.connectionId ||
                    input.action === "finalize" && !result.targetId || input.action === "enable" && !flow.targetId)
                    throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
                const next = result.failure
                    ? this.failureTransition(flow, result.failure.code, result.failure.retryable, input.action === "probe")
                    : this.transition(resumable, input.action, result);
                const updated = await manager.getRepository(OnboardingFlowEntity).update(
                    { id: flow.id, revision: flow.revision, unconfirmedAction: input.action }, next);
                if (!updated.affected) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
                const view = this.view({ ...flow, ...next }, result.failure?.retryAfter);
                const receipt = await manager.getRepository(OnboardingCommandEntity).update({ id: command.id, state: "pending" },
                    { state: "completed", result: view, failureCode: view.failureCode, completedAt: this.now() });
                if (!receipt.affected) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
                return view;
            });
            await adapter.onCommitted?.(input.action, saved);
            return saved;
        } catch (error) {
            // A lost transaction acknowledgement may already have committed both resource and receipt.
            const current = await this.commands.findOne(command.id);
            if (current && (current.state !== "pending" || this.claimExpired(current))) return this.recoverCommand(current);
            if (error instanceof OnboardingError && !error.options.unconfirmed) {
                const view = await this.failAdvance(flow, command, error.code, !!error.options.retryable,
                    flow.resourceType === "target" && ["probe", "enable"].includes(input.action), error.options.retryAfter);
                await adapter.onCommitted?.(input.action, view);
                return view;
            }
            if (!writing && !(error instanceof OnboardingError)) {
                const view = await this.failAdvance(flow, command, "MCP_INTERNAL_ERROR", false, input.action === "probe");
                throw new OnboardingError("MCP_INTERNAL_ERROR", { flowId: view.flowId, revision: view.revision, state: view.state });
            }
            const closed = await this.closeUnconfirmedClaim(command, error instanceof OnboardingError ? error.code : "SETUP_OUTCOME_UNCONFIRMED");
            if (closed.state === "completed") return this.recoverCommand(closed);
            throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true, flowId: flow.id, revision: flow.revision, state: flow.state });
        }
    }

    async bind(input: OnboardingActorClient & {
        commandId: string; connectionId: string; remoteId: string; expectedNamespaceId: string; instanceKey: string;
    }, binder: RepositoryBinder, authorize: AuthorizeOnboarding = allow): Promise<Record<string, unknown>> {
        this.actorClient(input);
        if (!COMMAND_ID.test(input.commandId) || !COMMAND_ID.test(input.connectionId) || !/^[A-Za-z0-9_-]{1,64}$/.test(input.remoteId) ||
            !/^[0-9A-Za-z_.:-]{1,64}$/.test(input.expectedNamespaceId) || !/^[a-f0-9]{64}$/.test(input.instanceKey)) invalid();
        await authorize({ operation: "bind", connectionId: input.connectionId, expectedNamespaceId: input.expectedNamespaceId });
        const publicFingerprint = { connectionId: input.connectionId, remoteId: input.remoteId, expectedNamespaceId: input.expectedNamespaceId };
        const fingerprint = digest(publicFingerprint);
        const previous = await this.command(input, ROOT, input.commandId);
        if (previous) {
            this.sameFingerprint(previous, fingerprint);
            return this.recoverBind(previous, binder);
        }
        const command = this.commands.create({ id: randomUUID(), actorId: input.actorId, clientId: input.clientId, commandScope: ROOT,
            commandId: input.commandId, flowId: null, commandType: "bind", fingerprint, state: "pending", result: binder.atomicLocal ? { localBind: true } : null, failureCode: null,
            completedAt: null, createdAt: this.now() });
        const receipt = this.bindReceipts.create({ id: randomUUID(), actorId: input.actorId, clientId: input.clientId, commandId: input.commandId,
            connectionId: input.connectionId, remoteId: input.remoteId, expectedNamespaceId: input.expectedNamespaceId, instanceKey: input.instanceKey,
            repositoryId: null, fingerprint, state: "pending", failureCode: null });
        // The bind bucket is charged ONCE per bind() call. The first successful `admit` is that charge (it lives inside
        // the reservation transaction, so a rolled-back attempt never leaves a charge behind). If a contested attempt
        // ends up charging through `verify(repositoryId, true)` in recoverContestedBind, every later step of the SAME
        // call — the retry admit AND any further contested verify — must re-verify without charging again. Historical
        // recovery (recoverBind → verify(id)) keeps charging "discovery" and is untouched by this flag.
        let bindCharged = false;
        for (let attempt = 0; ; attempt++) {
            try {
                await databaseTransaction(this.commands.manager, async manager => {
                    await manager.getRepository(OnboardingCommandEntity).insert(command);
                    await manager.getRepository(OnboardingBindReceiptEntity).insert(receipt);
                    if (!bindCharged) await binder.admit?.(manager);
                });
                bindCharged = true;
                break;
            } catch (error) {
                if (!unique(error)) throw error;
                const result = await this.recoverContestedBind(receipt, command, binder, bindCharged, () => { bindCharged = true; });
                if (result === "reserved") break;
                if (result) return result;
                if (attempt > 0) throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS");
                await authorize({ operation: "bind", connectionId: input.connectionId, expectedNamespaceId: input.expectedNamespaceId });
            }
        }
        try {
            // Past the reservation loop the single bind charge has landed. Every recovery from here on belongs to THIS
            // call and must re-verify without charging again (an expired claim re-reads the same command).
            if (this.claimExpired(command)) return this.recoverBind(command, binder, bindCharged);
            await binder.prepare?.();
            return await databaseTransaction(this.commands.manager, async manager => {
                await this.holdClaim(manager, command);
                const bound = await binder.bind(input, manager);
                if (bound.instanceKey !== input.instanceKey || bound.remoteId !== input.remoteId || bound.connectionId !== input.connectionId ||
                    bound.expectedNamespaceId !== input.expectedNamespaceId) throw new OnboardingError("SETUP_IDENTITY_MISMATCH");
                const view = { ...this.bindView(receipt), state: "created", repositoryId: bound.repositoryId };
                const saved = await manager.getRepository(OnboardingCommandEntity).update({ id: command.id, state: "pending" },
                    { state: "completed", result: view, failureCode: null, completedAt: this.now() });
                const boundReceipt = await manager.getRepository(OnboardingBindReceiptEntity).update({ id: receipt.id, state: "pending" },
                    { state: "created", repositoryId: bound.repositoryId, failureCode: null });
                if (!saved.affected || !boundReceipt.affected) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
                return view;
            });
        } catch (error) {
            const current = await this.commands.findOne(command.id);
            // The final binding transaction may have committed but its acknowledgement was lost: the re-read then finds
            // the completed command. This is still the SAME paid call, so its recovery must re-verify without a second
            // charge (bindCharged is true here: the reservation loop only exits after the single bind charge landed).
            if (current && (current.state !== "pending" || this.claimExpired(current))) return this.recoverBind(current, binder, bindCharged);
            const mismatch = error instanceof OnboardingError && !error.options.unconfirmed;
            const state = mismatch ? "rejected" : "unconfirmed";
            const code = mismatch ? error.code : "SETUP_OUTCOME_UNCONFIRMED";
            const raced = await databaseTransaction(this.commands.manager, async manager => {
                const commands = manager.getRepository(OnboardingCommandEntity);
                const updated = await commands.update({ id: command.id, state: "pending" }, { state: mismatch ? "failed" : "unconfirmed", result: {
                    state, receiptId: receipt.id, connectionId: input.connectionId, remoteId: input.remoteId, expectedNamespaceId: input.expectedNamespaceId,
                    failureCode: code, ...(error instanceof OnboardingError && error.options.retryAfter !== undefined ? { retryAfter: error.options.retryAfter } : {}),
                }, failureCode: code, completedAt: this.now() });
                if (!updated.affected) return commands.findOne(command.id);
                const receipts = manager.getRepository(OnboardingBindReceiptEntity);
                const pending = { id: receipt.id, state: "pending" as const };
                const saved = mismatch ? await receipts.delete(pending) : await receipts.update(pending, { state, failureCode: code });
                if (!saved.affected) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
            });
            if (raced) return this.recoverBind(raced, binder, bindCharged);
            if (mismatch) throw error;
            throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
        }
    }

    private async recoverContestedBind(input: OnboardingBindReceiptEntity, command: OnboardingCommandEntity, binder: RepositoryBinder,
        bindCharged: boolean, onBindCharged: () => void) {
        const raced = await this.command(input, ROOT, input.commandId);
        if (raced) {
            this.sameFingerprint(raced, command.fingerprint);
            // This call already paid for "bind" (admit or verify(…, true)); losing the race to a completed competitor
            // is a recovery of THAT payment, not a fresh historical lookup. Re-verify identity / live permission
            // through verifyExisting, but never charge discovery here (a full discovery bucket would otherwise turn a
            // successful binding into SETUP_RATE_LIMITED).
            return this.recoverBind(raced, binder, bindCharged);
        }
        let existing = await this.bindReceipts.findOne({ instanceKey: input.instanceKey, remoteId: input.remoteId });
        if (existing?.state === "pending") {
            const owner = await this.command(existing, ROOT, existing.commandId);
            if (owner?.state === "pending" && this.claimExpired(owner)) await this.closeUnconfirmedClaim(owner);
            if (!owner || owner.state !== "pending" || this.claimExpired(owner))
                existing = await this.bindReceipts.findOne(existing.id);
        }
        if (!existing) return undefined;
        if (existing.state === "pending") throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS");
        if (existing.state === "unconfirmed") throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED");
        if (existing.state !== "created" || existing.connectionId !== input.connectionId
            || existing.expectedNamespaceId !== input.expectedNamespaceId || !existing.repositoryId || !binder.verify)
            throw new OnboardingError("SETUP_IDENTITY_MISMATCH");

        const { id: receiptId, repositoryId } = existing;
        if (bindCharged) {
            // This call already committed its single bind charge (e.g. the old receipt was replaced by a newer created
            // receipt and we are verifying again). Identity / live permission are STILL checked, but no budget is consumed.
            if (binder.verifyExisting) await binder.verifyExisting(repositoryId);
            else await binder.verify?.(repositoryId);
        } else {
            await binder.verify(repositoryId, true);
            // verify(…, true) charges the "bind" bucket in its OWN transaction, so it has landed even if the takeover
            // below is rolled back. Tell the caller so later steps of this call skip admit / further bind charges.
            // The local copy must be updated too: the catch / raced branches below read THIS parameter, and after this
            // charge they must treat the call as paid (re-verify via verifyExisting, never charge discovery).
            bindCharged = true;
            onBindCharged();
        }
        const view = this.bindView(existing);
        try {
            return await databaseTransaction(this.commands.manager, async manager => {
                const commands = manager.getRepository(OnboardingCommandEntity);
                const receipts = manager.getRepository(OnboardingBindReceiptEntity);
                // Lock order is ALWAYS command row/index first, then receipt: the plain reservation path
                // (bind) inserts the command before its receipt, so a takeover that locked the old receipt
                // before inserting the new command could deadlock against it (40P01) on PostgreSQL.
                // Reserve the new command first on EVERY path (takeover and reuse alike). If the old receipt
                // turns out to have been taken over by someone else, the reservation is undone in this same
                // transaction and the caller re-reads the winner, so no half-bound command is left behind.
                const takeover = binder.atomicLocal && binder.lockExisting && !await binder.lockExisting(manager, repositoryId);
                await commands.insert(takeover ? command : { ...command, state: "completed", result: view, completedAt: this.now() });
                const current = await receipts.findOne({ where: { id: receiptId }, ...deploymentWriteLock(manager) });
                if (!current) {
                    // The receipt disappeared while this command was reserved (another takeover won).
                    // Undo the reservation in the SAME transaction and signal the caller to re-read the winner,
                    // preserving the original retry semantics without leaving a half-bound command behind.
                    await commands.delete(command.id);
                    return undefined;
                }
                if (current.state !== "created" || current.repositoryId !== repositoryId)
                    throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED");
                if (takeover) {
                    // The local binding is unbound. Keep the completed command result as history and
                    // transfer the unique remote claim to this new command in the same transaction.
                    const owner = await commands.findOne({ actorId: current.actorId, clientId: current.clientId,
                        commandScope: ROOT, commandId: current.commandId });
                    if (owner?.state !== "completed" || owner.commandType !== "bind" || owner.fingerprint !== current.fingerprint
                        || owner.result?.state !== "created" || owner.result.receiptId !== current.id
                        || owner.result.repositoryId !== current.repositoryId)
                        throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED");
                    await receipts.delete(current.id);
                    await receipts.insert(input);
                    return "reserved" as const;
                }
                return view;
            });
        } catch (error) {
            if (!unique(error)) throw error;
            const alias = await this.command(input, ROOT, input.commandId);
            if (!alias) throw error;
            this.sameFingerprint(alias, command.fingerprint);
            return this.recoverBind(alias, binder, bindCharged);
        }
    }

    /**
     * @param alreadyPaid true when the CURRENT bind() call already committed its single "bind" charge: the binding is
     * re-verified with `verifyExisting` (identity + live permission, no budget). false for independent lookups
     * (a later call, or a fresh request that found a previous command): those still charge "discovery".
     */
    private async recoverBind(command: OnboardingCommandEntity, binder: RepositoryBinder, alreadyPaid = false) {
        const result = await this.recoverCommand(command);
        if (result.state === "created" && typeof result.repositoryId === "string") {
            if (alreadyPaid && binder.verifyExisting) await binder.verifyExisting(result.repositoryId);
            else await binder.verify?.(result.repositoryId);
        }
        if (result.state === "rejected") throw new OnboardingError(result.failureCode ?? "SETUP_STATE_CONFLICT",
            { retryAfter: result.retryAfter, retryable: result.failureCode === "SETUP_RATE_LIMITED" });
        return result;
    }

    async issueTicket(flowId: string, action: string, fingerprintInput: unknown, options: { expiresAt?: Date; origin?: { requestId?: string; grantId?: string } } = {}): Promise<{ token: string; ticket: OnboardingCallbackTicketEntity }> {
        const flow = await this.flows.findOne(flowId);
        if (!flow) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
        const expiresAt = options.expiresAt ?? flow.expiresAt;
        if (expiresAt > flow.expiresAt || expiresAt <= this.now()) throw new OnboardingError("SETUP_FLOW_EXPIRED");
        const token = randomBytes(32).toString("base64url");
        const ticket = this.tickets.create({ id: randomUUID(), flowId, action, actorId: flow.createdBy, strategy: flow.strategy,
            instanceId: flow.instanceId, tokenHash: createHash("sha256").update(token).digest("hex"), fingerprint: digest(fingerprintInput),
            state: "active", result: options.origin ? { originRequestId: options.origin.requestId, grantId: options.origin.grantId } : null, expiresAt, consumedAt: null });
        await this.tickets.insert(ticket);
        return { token, ticket };
    }

    async requireTicketFlow(ticket: OnboardingCallbackTicketEntity): Promise<OnboardingFlowEntity> {
        const flow = await this.flows.findOne(ticket.flowId);
        if (!flow || ticket.actorId !== flow.createdBy || ticket.strategy !== flow.strategy || ticket.instanceId !== flow.instanceId ||
            ticket.expiresAt > flow.expiresAt && flow.expiresAt > this.now()) throw new OnboardingError("SETUP_CALLBACK_INVALID");
        return flow;
    }

    async claimTicket(token: string, action: string, fingerprintInput: unknown, options: { requestFingerprint?: string; admit?: (manager: EntityManager) => Promise<void> } = {}): Promise<{ ticket: OnboardingCallbackTicketEntity; replayed: boolean }> {
        if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) throw new OnboardingError("SETUP_CALLBACK_INVALID");
        const ticket = await this.tickets.findOne({ tokenHash: createHash("sha256").update(token).digest("hex") });
        if (!ticket || ticket.action !== action) throw new OnboardingError("SETUP_CALLBACK_INVALID");
        const fingerprint = digest(fingerprintInput);
        if (ticket.state === "consumed") {
            if (ticket.fingerprint !== fingerprint || options.requestFingerprint && ticket.result?.requestFingerprint !== options.requestFingerprint)
                throw new OnboardingError("SETUP_COMMAND_REUSED");
            return { ticket, replayed: true };
        }
        if (ticket.state !== "active" || ticket.expiresAt <= this.now()) {
            await this.tickets.update(ticket.id, { state: "expired" });
            throw new OnboardingError("SETUP_FLOW_EXPIRED");
        }
        if (ticket.fingerprint !== fingerprint) throw new OnboardingError("SETUP_COMMAND_REUSED");
        const result = options.requestFingerprint ? { ...ticket.result, requestFingerprint: options.requestFingerprint } : ticket.result;
        const consumedAt = this.now();
        const claimed = await databaseTransaction(this.tickets.manager, async manager => {
            const update = await manager.getRepository(OnboardingCallbackTicketEntity)
                .update({ id: ticket.id, state: "active" }, { state: "consumed", consumedAt, result });
            if (update.affected) await options.admit?.(manager);
            return update;
        });
        if (!claimed.affected) {
            const current = await this.tickets.findOneOrFail(ticket.id);
            if (current.fingerprint === fingerprint && current.state === "consumed"
                && (!options.requestFingerprint || current.result?.requestFingerprint === options.requestFingerprint))
                return { ticket: current, replayed: true };
            throw new OnboardingError("SETUP_COMMAND_REUSED");
        }
        return { ticket: { ...ticket, state: "consumed", consumedAt, result }, replayed: false };
    }

    async completeTicket(ticketId: string, result: Record<string, unknown>, manager?: EntityManager): Promise<void> {
        const tickets = manager?.getRepository(OnboardingCallbackTicketEntity) ?? this.tickets;
        const ticket = await tickets.findOneOrFail(ticketId);
        await tickets.update(ticketId, { result: { ...(ticket.result ?? {}), ...result } });
    }

    async findTicket(token: string, action: string): Promise<OnboardingCallbackTicketEntity> {
        if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) throw new OnboardingError("SETUP_CALLBACK_INVALID");
        const ticket = await this.tickets.findOne({ tokenHash: createHash("sha256").update(token).digest("hex") });
        if (!ticket || ticket.action !== action) throw new OnboardingError("SETUP_CALLBACK_INVALID");
        return ticket;
    }

    async releaseTicket(ticketId: string): Promise<void> {
        await this.tickets.update(ticketId, { state: "active", consumedAt: null });
    }

    async expire(id: string): Promise<OnboardingFlowView> {
        const flow = await this.flows.findOneOrFail(id);
        if (wasEnabledTarget(flow) || ["READY", "REVOKED"].includes(flow.state)) throw new OnboardingError("SETUP_STATE_CONFLICT");
        const result = await this.flows.update({ id, revision: flow.revision, unconfirmedAction: IsNull() },
            { state: "EXPIRED", revision: flow.revision + 1, failureCode: "SETUP_FLOW_EXPIRED", retryable: false });
        if (!result.affected) throw new OnboardingError("SETUP_STATE_CONFLICT");
        return this.view({ ...flow, state: "EXPIRED", revision: flow.revision + 1, failureCode: "SETUP_FLOW_EXPIRED", retryable: false });
    }

    async revoke(id: string, manager: EntityManager): Promise<OnboardingFlowView> {
        const flows = manager.getRepository(OnboardingFlowEntity);
        const flow = await flows.findOneOrFail({ where: { id }, ...deploymentWriteLock(manager) });
        if (flow.state === "EXPIRED") throw new OnboardingError("SETUP_STATE_CONFLICT");
        // A repeated revocation must fence any Admin verification already in progress.
        const fields = { state: "REVOKED" as const, revision: flow.revision + 1,
            resumeState: flow.state === "REVOKED" ? flow.resumeState : flow.state,
            failureCode: "GITHUB_APP_REVOKED", retryable: false, unconfirmedAction: null };
        const updated = await flows.update({ id, revision: flow.revision, state: flow.state }, fields);
        if (!updated.affected) throw new OnboardingError("SETUP_STATE_CONFLICT");
        return this.view({ ...flow, ...fields });
    }

    async disable(id: string): Promise<OnboardingFlowView> {
        const flow = await this.flows.findOneOrFail(id);
        if (flow.state !== "READY") throw new OnboardingError("SETUP_STATE_CONFLICT");
        await this.flows.update(id, { state: "DISABLED", revision: flow.revision + 1, failureCode: null, retryable: true });
        return this.view({ ...flow, state: "DISABLED", revision: flow.revision + 1, failureCode: null, retryable: true });
    }

    view(flow: OnboardingFlowEntity, retryAfter?: number) {
        return {
            flowId: flow.id, resourceType: flow.resourceType, providerKind: flow.providerKind, driverKey: flow.driverKey,
            strategy: flow.strategy, instanceId: flow.instanceId, flowVersion: flow.flowVersion, catalogRevision: flow.catalogRevision,
            revision: flow.revision, state: flow.state, failureCode: flow.failureCode, retryable: flow.retryable && !flow.unconfirmedAction,
            ...(retryAfter === undefined ? {} : { retryAfter }),
            connectionId: flow.connectionId, targetId: flow.targetId, targetProbedAt: flow.targetProbedAt?.toISOString() ?? null, remoteIdentity: flow.remoteIdentity, capabilities: flow.capabilities,
            unconfirmedAction: flow.unconfirmedAction, nextActions: nextActions(flow, this.now()), expiresAt: new Date(flow.expiresAt).toISOString(),
        };
    }

    private async recoverCommand(command: OnboardingCommandEntity): Promise<any> {
        if (command.state === "pending") {
            if (!this.claimExpired(command)) throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS", { flowId: command.flowId ?? undefined });
            command = await this.closeUnconfirmedClaim(command);
        }
        if (command.result) {
            if (command.flowId && command.state === "unconfirmed")
                return { ...command.result, retryable: false, nextActions: ["get-setup", "admin:reconcile-if-unconfirmed"] };
            return command.result;
        }
        if (command.flowId) return this.view(await this.flows.findOneOrFail(command.flowId));
        const receipt = await this.bindReceipts.findOne({ actorId: command.actorId, clientId: command.clientId, commandId: command.commandId });
        if (receipt) return this.bindView(receipt);
        throw new OnboardingError(command.state === "unconfirmed" ? "SETUP_OUTCOME_UNCONFIRMED" : "SETUP_STATE_CONFLICT");
    }

    // createdAt is immutable and persisted with the claim, including for older pending rows.
    private claimExpired(command: OnboardingCommandEntity) {
        return this.now().getTime() - command.createdAt.getTime() >= SETUP_CLAIM_TIMEOUT_MS;
    }

    private async holdClaim(manager: EntityManager, command: OnboardingCommandEntity) {
        if (this.claimExpired(command)) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
        // Lock the command before any local side effect. Recovery competes for the same row.
        const commands = manager.getRepository(OnboardingCommandEntity);
        const pending = { id: command.id, state: "pending" as const };
        const lock = deploymentWriteLock(manager);
        const held = lock.lock ? await commands.findOne({ where: pending, ...lock })
            : (await commands.update(pending, { state: "pending" })).affected;
        if (!held || this.claimExpired(command)) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
    }

    /** Called after flow ownership or callback authorization has been checked. */
    async reconcileFlowClaim(flow: OnboardingFlowEntity) {
        if (!flow.unconfirmedAction) return flow;
        const claim = await this.commands.findOne({ flowId: flow.id, commandType: "advance", state: "pending" });
        if (!claim || this.claimExpired(claim)) {
            if (claim) await this.closeUnconfirmedClaim(claim);
            return this.flows.findOneOrFail(flow.id);
        }
        return flow;
    }

    private closeUnconfirmedClaim(command: OnboardingCommandEntity, code = "SETUP_OUTCOME_UNCONFIRMED") {
        return databaseTransaction(this.commands.manager, async manager => {
            const commands = manager.getRepository(OnboardingCommandEntity);
            const closed = await commands.update({ id: command.id, state: "pending" },
                { state: "unconfirmed", failureCode: code, completedAt: this.now(), ...(command.commandType === "bind" ? { result: null } : {}) });
            if (!closed.affected) return commands.findOneOrFail(command.id);

            if (command.flowId) {
                const flows = manager.getRepository(OnboardingFlowEntity);
                const flow = await flows.findOneOrFail(command.flowId);
                const outcome = { failureCode: code, retryable: false };
                if (flow.unconfirmedAction) {
                    await flows.update({ id: flow.id, revision: flow.revision, unconfirmedAction: flow.unconfirmedAction }, outcome);
                    await commands.update(command.id, { result: this.view({ ...flow, ...outcome }) });
                }
            } else if (command.commandType === "bind") {
                const receipts = manager.getRepository(OnboardingBindReceiptEntity);
                const receipt = await receipts.findOne({ actorId: command.actorId, clientId: command.clientId, commandId: command.commandId });
                if (receipt?.fingerprint !== command.fingerprint) return commands.findOneOrFail(command.id);
                if (receipt.state === "created" && receipt.repositoryId) {
                    await commands.update(command.id, { state: "completed", failureCode: null, result: this.bindView(receipt) });
                } else if (receipt.state === "pending" && receipt.repositoryId === null && command.result?.localBind === true) {
                    // Both the local binding and its confirmed receipt commit under the command lock.
                    // A still-pending local-only receipt proves that commit never happened.
                    const released = await receipts.delete({ id: receipt.id, state: "pending", repositoryId: IsNull() });
                    if (!released.affected) throw new OnboardingError("SETUP_OUTCOME_UNCONFIRMED", { unconfirmed: true });
                    const failureCode = "SETUP_BIND_CLAIM_EXPIRED";
                    await commands.update(command.id, { state: "failed", failureCode,
                        result: this.bindView({ ...receipt, state: "rejected", failureCode }) });
                } else {
                    const outcome = { state: "unconfirmed" as const, failureCode: code };
                    await receipts.update({ id: receipt.id, state: "pending" }, outcome);
                    await commands.update(command.id, { result: this.bindView({ ...receipt, ...outcome }) });
                }
            }
            return commands.findOneOrFail(command.id);
        });
    }

    private failureTransition(flow: OnboardingFlowEntity, code: string, retryable: boolean, clearProbe: boolean) {
        return { state: "FAILED" as const, resumeState: flow.state === "FAILED" ? flow.resumeState : flow.state, failureCode: code, retryable,
            revision: flow.revision + 1, unconfirmedAction: null, ...(clearProbe ? { targetProbedAt: null } : {}) };
    }

    private async failAdvance(flow: OnboardingFlowEntity, command: OnboardingCommandEntity, code: string, retryable: boolean, clearProbe = false, retryAfter?: number) {
        const next = this.failureTransition(flow, code, retryable, clearProbe);
        return databaseTransaction(this.flows.manager, async manager => {
            await this.holdClaim(manager, command);
            const updated = await manager.getRepository(OnboardingFlowEntity).update({ id: flow.id, revision: flow.revision }, next);
            if (!updated.affected) throw new OnboardingError("SETUP_STATE_CONFLICT");
            const view = this.view({ ...flow, ...next }, retryAfter);
            await manager.getRepository(OnboardingCommandEntity).update(command.id, { state: "completed", result: view, failureCode: code, completedAt: this.now() });
            return view;
        });
    }

    private transition(flow: OnboardingFlowEntity, action: OnboardingAction, result: OnboardingAdapterResult): Partial<OnboardingFlowEntity> {
        const common: Partial<OnboardingFlowEntity> = {
            revision: flow.revision + 1, resumeState: null, failureCode: null, retryable: false, unconfirmedAction: null,
            remoteIdentity: result.remoteIdentity === undefined ? flow.remoteIdentity : result.remoteIdentity,
            capabilities: result.capabilities === undefined ? flow.capabilities : result.capabilities,
            connectionId: result.connectionId === undefined ? flow.connectionId : result.connectionId,
            targetId: result.targetId === undefined ? flow.targetId : result.targetId,
            targetFinalizedAt: result.targetFinalizedAt === undefined ? flow.targetFinalizedAt : result.targetFinalizedAt,
            targetProbedAt: result.targetProbedAt === undefined ? flow.targetProbedAt : result.targetProbedAt,
            ...(result.expiresAt ? { expiresAt: result.expiresAt } : {}),
        };
        switch (action) {
            case "external-authorization": return { ...common, state: "WAITING_EXTERNAL_AUTHORIZATION" };
            case "credential-stored": return { ...common, state: "CREDENTIAL_STORED" };
            case "begin-installation": return { ...common, state: "WAITING_EXTERNAL_AUTHORIZATION" };
            case "installation-verified": case "verify": return { ...common, state: "IDENTITY_VERIFIED" };
            case "configure": return { ...common, state: "SCOPE_CONFIGURED" };
            case "complete": return { ...common, state: "READY" };
            case "enable": return { ...common, state: "READY", context: { ...flow.context, targetPreviouslyEnabled: true } };
            case "finalize": return { ...common, state: "SCOPE_CONFIGURED", targetFinalizedAt: result.targetFinalizedAt ?? this.now() };
            case "probe": return { ...common, state: "SCOPE_CONFIGURED", targetProbedAt: result.targetProbedAt ?? this.now() };
        }
    }

    private assertTransition(flow: OnboardingFlowEntity, action: OnboardingAction): void {
        if (["READY", "EXPIRED", "REVOKED", "FAILED"].includes(flow.state) || flow.state === "DISABLED" && !(flow.resourceType === "target" && action === "probe"))
            throw new OnboardingError("SETUP_STATE_CONFLICT");
        const expected: Record<OnboardingAction, OnboardingFlowState[]> = {
            "external-authorization": ["STARTED"], "credential-stored": ["WAITING_EXTERNAL_AUTHORIZATION"],
            "begin-installation": ["CREDENTIAL_STORED"], "installation-verified": ["WAITING_EXTERNAL_AUTHORIZATION"],
            verify: ["CREDENTIAL_STORED"], configure: ["IDENTITY_VERIFIED"], complete: ["SCOPE_CONFIGURED"],
            finalize: ["SCOPE_CONFIGURED"], probe: ["SCOPE_CONFIGURED", "DISABLED"], enable: ["SCOPE_CONFIGURED"],
        };
        if (!expected[action].includes(flow.state)) throw new OnboardingError("SETUP_STATE_CONFLICT");
        if (flow.resourceType === "repository") {
            if (["finalize", "probe", "enable"].includes(action) || action === "begin-installation" && flow.providerKind !== "github" ||
                action === "installation-verified" && flow.providerKind !== "github") throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
            if (action === "complete" && flow.targetId) throw new OnboardingError("SETUP_STATE_CONFLICT");
        } else {
            if (!["external-authorization", "credential-stored", "verify", "configure", "finalize", "probe", "enable"].includes(action))
                throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
            if (action === "finalize" && flow.targetId || ["probe", "enable"].includes(action) && (!flow.targetId || !flow.targetFinalizedAt))
                throw new OnboardingError("SETUP_STATE_CONFLICT");
            if (action === "enable" && (!flow.targetProbedAt || this.now().getTime() - flow.targetProbedAt.getTime() > TARGET_PROBE_FRESHNESS_MS))
                throw new OnboardingError("SETUP_STATE_CONFLICT");
        }
    }

    private enrollmentExpired(flow: OnboardingFlowEntity) {
        return !wasEnabledTarget(flow) && flow.expiresAt <= this.now();
    }

    private async assertLive(flow: OnboardingFlowEntity): Promise<void> {
        if (this.enrollmentExpired(flow) && !["READY", "REVOKED", "EXPIRED"].includes(flow.state)) {
            const expired = await this.flows.update({ id: flow.id, revision: flow.revision, unconfirmedAction: IsNull() },
                { state: "EXPIRED", failureCode: "SETUP_FLOW_EXPIRED", revision: flow.revision + 1 });
            if (!expired.affected) throw new OnboardingError("SETUP_STATE_CONFLICT");
            throw new OnboardingError("SETUP_FLOW_EXPIRED");
        }
        if (flow.state === "REVOKED") throw new OnboardingError("SETUP_STATE_CONFLICT");
    }

    private descriptor(catalog: ReturnType<RepositoryOnboardingCatalog["get"]>, selection: OnboardingSelection): Record<string, unknown> {
        const descriptor = "provider" in selection
            ? catalog.providers.find(row => row.kind === selection.provider && row.strategy === selection.strategy)
            : catalog.targetDrivers.find(row => row.driverKey === selection.driverKey && row.strategy === selection.strategy);
        if (!descriptor) throw new OnboardingError("SETUP_CAPABILITY_UNSUPPORTED");
        if ("driverKey" in selection && !acceptsTargetSelection(descriptor as TargetDriverDescriptor, selection)) invalid();
        return JSON.parse(JSON.stringify(descriptor));
    }

    private validateSelection(selection: OnboardingSelection): void {
        try {
            if ("provider" in selection) assertRepositoryOnboardingSelection(selection);
            else {
                if (!isRecord(selection) || selection.strategy !== "access-token" || !ID.test(selection.driverKey) || !isRecord(selection.options)) invalid();
                exactKeys(selection, ["driverKey", "strategy", "options"]);
                const options = selection.options;
                if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(options.name) || typeof options.baseUrl !== "string" || options.baseUrl.length < 8 ||
                    options.baseUrl.length > 255 || typeof options.cloudConfirmed !== "boolean") invalid();
            }
        } catch (error) {
            if (error instanceof RepositoryOnboardingInputError) throw new OnboardingError(error.code);
            throw error;
        }
    }

    private async ownedFlow(id: string, actor: OnboardingActorClient): Promise<OnboardingFlowEntity> {
        const flow = await this.flows.findOne(id);
        if (!flow || flow.createdBy !== actor.actorId || flow.clientId !== actor.clientId) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
        return flow;
    }

    private command(actor: OnboardingActorClient, scope: string, commandId: string): Promise<OnboardingCommandEntity | undefined> {
        return this.commands.findOne({ actorId: actor.actorId, clientId: actor.clientId, commandScope: scope, commandId });
    }

    private sameFingerprint(command: OnboardingCommandEntity, fingerprint: string): void {
        if (command.fingerprint !== fingerprint) throw new OnboardingError("SETUP_COMMAND_REUSED");
    }

    private bindView(receipt: OnboardingBindReceiptEntity): Record<string, unknown> {
        return { state: receipt.state, receiptId: receipt.id, connectionId: receipt.connectionId, remoteId: receipt.remoteId,
            expectedNamespaceId: receipt.expectedNamespaceId, repositoryId: receipt.repositoryId, failureCode: receipt.failureCode };
    }

    private actorClient(input: OnboardingActorClient): void {
        if (!ID.test(input.actorId) || !CLIENT_ID.test(input.clientId)) invalid();
    }
}

const ACTIONS: OnboardingAction[] = ["external-authorization", "credential-stored", "begin-installation", "installation-verified",
    "verify", "configure", "complete", "finalize", "probe", "enable"];
function canonicalSetupBaseUrl(value: string): string {
    if (/\s/.test(value)) invalid();
    try { return canonicalRepositoryBaseUrl(value); }
    catch (error) {
        if (error instanceof RepositoryProviderError) invalid();
        throw error;
    }
}
function allow(): void {}
function invalid(): never { throw new OnboardingError("SETUP_INPUT_INVALID"); }
function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === "object" && !Array.isArray(value); }
function exactKeys(value: Record<string, unknown>, keys: string[]): void {
    if (Object.keys(value).length !== keys.length || Object.keys(value).some(key => !keys.includes(key))) invalid();
}
function resourceType(selection: OnboardingSelection): OnboardingResourceType { return "provider" in selection ? "repository" : "target"; }
function stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (isRecord(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
}
function nextActions(flow: OnboardingFlowEntity, now: Date): string[] {
    if (flow.state === "REVOKED") return ["admin:recover-or-reconcile"];
    if (flow.unconfirmedAction) return ["get-setup", "admin:reconcile-if-unconfirmed"];
    if (flow.state === "EXPIRED") return ["start-new-flow"];
    if (flow.state === "FAILED") return flow.retryable ? ["retry-with-new-command"] : ["admin:reconcile"];
    if (flow.state === "DISABLED") return flow.resourceType === "target" ? ["probe"] : ["admin:recover"];
    if (flow.state === "READY") return [];
    if (flow.state === "STARTED") return ["external-authorization"];
    if (flow.state === "WAITING_EXTERNAL_AUTHORIZATION") return [flow.providerKind === "github" && flow.remoteIdentity ? "installation-verified" : "credential-stored"];
    if (flow.state === "CREDENTIAL_STORED") return [flow.providerKind === "github" ? "begin-installation" : "verify"];
    if (flow.state === "IDENTITY_VERIFIED") return ["configure"];
    if (flow.resourceType === "repository") return ["complete"];
    if (!flow.targetId) return ["finalize"];
    if (!flow.targetProbedAt || now.getTime() - flow.targetProbedAt.getTime() > TARGET_PROBE_FRESHNESS_MS) return ["probe"];
    return ["probe", "enable"];
}
