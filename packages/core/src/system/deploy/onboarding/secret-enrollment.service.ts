import { CallbackRequest, CallbackWork, OnboardingCallbackService, unmeteredCallback } from "./onboarding-callback.service";
import { BadRequestException, ConflictException, ForbiddenException, GoneException, Inject, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { EntityManager, Repository } from "typeorm";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { databaseTransaction } from "../../../shared/database/transaction";
import { OnboardingError, OnboardingFlowService } from "./onboarding-flow.service";
import { OnboardingFlowEntity, OnboardingSecretEnrollmentEntity, wasEnabledTarget } from "./onboarding.entity";
import { SECRET_ENROLLMENT_STORE, SecretEnrollmentStore } from "./secret-enrollment-store";

const ENROLLMENT_ACTION = "credential-enrollment";
const ENROLLMENT_TTL_MS = 10 * 60_000;
const keySuffix = (id: string) => id.replace(/-/g, "").toUpperCase();

export interface SecretEnrollmentReceipt {
    kind: string;
    secretRef: string;
    state: "stored" | "revoked";
    storedAt: Date;
}

export interface StoreEnrollmentInput {
    flowId: string;
    kind: "access-token" | "private-key" | "client-secret" | "webhook-secret";
    secretRef: string;
    value: string;
    caller: string;
    ownerType: "onboarding-flow" | "github-app";
    transaction?: EntityManager;
}

@Injectable()
export class SecretEnrollmentService {
    constructor(
        @InjectRepository(OnboardingFlowEntity) private readonly flows: Repository<OnboardingFlowEntity>,
        @InjectRepository(OnboardingSecretEnrollmentEntity) private readonly enrollments: Repository<OnboardingSecretEnrollmentEntity>,
        @Inject(SECRET_ENROLLMENT_STORE) private readonly storeAdapter: SecretEnrollmentStore,
        private readonly onboarding: OnboardingFlowService,
        private readonly logs: OperationLogService,
        private readonly callbacks?: OnboardingCallbackService,
    ) {}

    /** Issues only the browser URL. The ticket itself is also the synchronizer CSRF token and is never persisted. */
    async issue(actorId: string, flowId: string, input: { coreOrigin: string; returnUrl: string; throughAdmin?: boolean; origin?: { requestId?: string; grantId?: string } }): Promise<{ enrollmentUrl: string; expiresAt: Date }> {
        const flow = await this.flows.findOne(flowId);
        if (!flow || flow.createdBy !== actorId) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
        if (flow.strategy !== "access-token" || flow.state !== "WAITING_EXTERNAL_AUTHORIZATION") throw new OnboardingError("SETUP_STATE_CONFLICT");
        const coreOrigin = origin(input.coreOrigin);
        const returnUrl = exactReturnUrlForOrigin(input.returnUrl, coreOrigin);
        const expiresAt = new Date(Math.min(flow.expiresAt.getTime(), Date.now() + ENROLLMENT_TTL_MS));
        if (expiresAt <= new Date()) throw new OnboardingError("SETUP_FLOW_EXPIRED");
        const fingerprint = { flowId, action: ENROLLMENT_ACTION };
        const issued = await this.onboarding.issueTicket(flowId, ENROLLMENT_ACTION, fingerprint, { expiresAt, origin: input.origin });
        await this.onboarding.completeTicket(issued.ticket.id, { coreOrigin, returnUrl });
        const path = input.throughAdmin ? "/api/deploy/onboarding/enrollments" : "/system/deploy/onboarding/enrollments";
        return { enrollmentUrl: `${coreOrigin}${path}/${encodeURIComponent(issued.token)}`, expiresAt };
    }

    async form(actorId: string, token: string, request?: CallbackRequest) {
        return request && this.callbacks ? this.callbacks.run(request, "credential-form", context => this.readForm(actorId, token, context), actorId)
            : this.readForm(actorId, token, unmeteredCallback);
    }

    private async readForm(actorId: string, token: string, context: CallbackWork): Promise<{ csrfToken: string; flowId: string; expiresAt: Date; driverKey: string | null }> {
        const ticket = await this.onboarding.findTicket(token, ENROLLMENT_ACTION);
        const flow = await this.onboarding.requireTicketFlow(ticket);
        await context.observe(ticket, flow);
        if (flow.createdBy !== actorId || ticket.actorId !== actorId) throw new ForbiddenException("SETUP_ACCESS_DENIED");
        if (ticket.state !== "active") throw new ConflictException("SETUP_STATE_CONFLICT");
        if (ticket.expiresAt <= new Date() || flow.expiresAt <= new Date()) throw new GoneException("SETUP_FLOW_EXPIRED");
        return { csrfToken: token, flowId: flow.id, expiresAt: ticket.expiresAt, driverKey: flow.driverKey };
    }

    async submit(actorId: string, token: string, input: { csrfToken: unknown; credential: unknown; origin: unknown }, request?: CallbackRequest) {
        return request && this.callbacks ? this.callbacks.run(request, "credential-enrollment", context => this.submitCredential(actorId, token, input, context), actorId)
            : this.submitCredential(actorId, token, input, unmeteredCallback);
    }

    private async submitCredential(actorId: string, token: string, input: { csrfToken: unknown; credential: unknown; origin: unknown },
        context: CallbackWork): Promise<Record<string, unknown>> {
        const ticket = await this.onboarding.findTicket(token, ENROLLMENT_ACTION);
        const flow = await this.onboarding.requireTicketFlow(ticket);
        await context.observe(ticket, flow);
        if (flow.expiresAt <= new Date()) throw new GoneException("SETUP_FLOW_EXPIRED");
        if (flow.createdBy !== actorId || ticket.actorId !== actorId) throw new ForbiddenException("SETUP_ACCESS_DENIED");
        const metadata = ticket.result ?? {};
        if (typeof input.origin !== "string" || input.origin !== metadata.coreOrigin) throw new ForbiddenException("SETUP_CALLBACK_ORIGIN_INVALID");
        if (typeof input.csrfToken !== "string" || !sameSecret(token, input.csrfToken)) throw new ForbiddenException("SETUP_CSRF_INVALID");
        if (typeof input.credential !== "string" || !input.credential.length || input.credential.length > 8192 || /[\0]/.test(input.credential))
            throw new BadRequestException("SETUP_INPUT_INVALID");
        const fingerprint = { flowId: flow.id, action: ENROLLMENT_ACTION };
        const requestFingerprint = createHmac("sha256", token).update(input.credential).digest("hex");
        const claim = await this.onboarding.claimTicket(token, ENROLLMENT_ACTION, fingerprint, { requestFingerprint, admit: context.admit })
            .catch(error => { if (error instanceof OnboardingError && error.code === "SETUP_COMMAND_REUSED") throw new ConflictException(error.code); throw error; });
        const savedFingerprint = claim.ticket.result?.requestFingerprint;
        if (savedFingerprint && savedFingerprint !== requestFingerprint) throw new ConflictException("SETUP_COMMAND_REUSED");
        if (claim.replayed) {
            const current = await this.onboarding.reconcileFlowClaim(await this.onboarding.flows.findOneOrFail(flow.id));
            if (current.state === "CREDENTIAL_STORED" || ["IDENTITY_VERIFIED", "SCOPE_CONFIGURED", "READY"].includes(current.state))
                return this.completed(flow, String(metadata.returnUrl));
            throw new ConflictException(current.unconfirmedAction && current.failureCode ? "SETUP_OUTCOME_UNCONFIRMED" : "SETUP_COMMAND_IN_PROGRESS");
        }
        try {
            const actor = { actorId: flow.createdBy, clientId: flow.clientId };
            const kind = "access-token" as const;
            const secretRef = `onboarding/${flow.resourceType === "target" ? "CREDENTIAL" : "TOKEN"}_${keySuffix(flow.id)}`;
            const current = await this.onboarding.advance({ ...actor, flowId: flow.id, commandId: randomUUID(), expectedRevision: flow.revision,
                action: "credential-stored" }, {
                supportsSnapshot: value => value.flowVersion === 1,
                execute: async () => {
                    try {
                        await databaseTransaction(this.enrollments.manager, async manager => {
                            await this.store({ flowId: flow.id, kind, secretRef, value: input.credential as string,
                                caller: `onboarding-flow:${flow.id}`, ownerType: "onboarding-flow", transaction: manager });
                        });
                    } catch {
                        throw new OnboardingError("SETUP_CREDENTIAL_STORE_FAILED", { unconfirmed: true });
                    }
                    return {};
                },
            });
            if (current.state !== "CREDENTIAL_STORED") throw new ConflictException(current.failureCode || "SETUP_STATE_CONFLICT");
            await this.onboarding.completeTicket(ticket.id, { flowId: flow.id, state: "CREDENTIAL_STORED" });
            await this.audit(flow.createdBy, "onboarding-credential-stored", flow.id, kind);
            return this.completed(flow, String(metadata.returnUrl));
        } catch (error) {
            this.throwDomain(error);
        }
    }

    /** Stores a value and its flow/kind receipt in the caller's short transaction. */
    async store(input: StoreEnrollmentInput): Promise<SecretEnrollmentReceipt> {
        const flow = await this.flows.findOne(input.flowId);
        if (!flow) throw new OnboardingError("SETUP_FLOW_NOT_FOUND");
        this.assertStoreOwnership(flow, input);
        const storedAt = new Date();
        const write = async (manager: EntityManager) => {
            await this.storeAdapter.store({ secretRef: input.secretRef, value: input.value, caller: input.caller,
                owner: { type: input.ownerType, id: input.flowId }, transaction: manager });
            const repository = manager.getRepository(OnboardingSecretEnrollmentEntity);
            await repository.insert(repository.create({ id: randomUUID(), flowId: input.flowId, kind: input.kind, secretRef: input.secretRef,
                state: "stored", storedAt }));
        };
        if (input.transaction) await write(input.transaction);
        else await databaseTransaction(this.enrollments.manager, write);
        return { kind: input.kind, secretRef: input.secretRef, state: "stored", storedAt };
    }

    /** Resolves only a receipt owned by this exact flow/kind; the caller remains inside Core. */
    async resolve(input: { flowId: string; kind: string; secretRef: string; caller: string }): Promise<string> {
        const enrollment = await this.enrollments.findOne({ flowId: input.flowId, kind: input.kind });
        if (!enrollment || enrollment.state !== "stored" || enrollment.secretRef !== input.secretRef)
            throw new ForbiddenException("SECRET_ENROLLMENT_NOT_AVAILABLE");
        return this.storeAdapter.resolve({ secretRef: enrollment.secretRef, caller: input.caller });
    }

    async resolveRepositoryConnection(connectionId: string, secretRef: string): Promise<string> {
        const flow = await this.flows.findOne({ connectionId, resourceType: "repository", state: "READY", strategy: "access-token" });
        if (!flow) throw new ForbiddenException("SECRET_ENROLLMENT_NOT_AVAILABLE");
        return this.resolve({ flowId: flow.id, kind: "access-token", secretRef, caller: `onboarding-flow:${flow.id}` });
    }

    async targetReceipt(flowId: string, driverKey: string, manager?: EntityManager) {
        const flows = manager ? manager.getRepository(OnboardingFlowEntity) : this.flows;
        const flow = await flows.findOne({ id: flowId, driverKey, resourceType: "target", strategy: "access-token" });
        if (!flow) return undefined;
        const enrollments = manager ? manager.getRepository(OnboardingSecretEnrollmentEntity) : this.enrollments;
        return enrollments.findOne({ flowId, kind: "access-token", state: "stored" });
    }

    async resolveTargetConnection(targetId: string, driverKey: string, secretRef: string) {
        const flow = await this.flows.findOne({ targetId, driverKey, resourceType: "target" });
        // Stopping new deployments must still allow observation of apps already deployed to this Target.
        if (!flow || flow.state !== "READY" && !(["DISABLED", "SCOPE_CONFIGURED", "FAILED"].includes(flow.state) && wasEnabledTarget(flow)))
            throw new ForbiddenException("TARGET_ONBOARDING_NOT_READY");
        return this.resolve({ flowId: flow.id, kind: "access-token", secretRef, caller: `onboarding-flow:${flow.id}` });
    }

    async receipts(flowId: string): Promise<SecretEnrollmentReceipt[]> {
        const rows = await this.enrollments.find({ flowId });
        return rows.map(row => ({ kind: row.kind, secretRef: row.secretRef, state: row.state, storedAt: row.storedAt }));
    }

    private async completed(flow: OnboardingFlowEntity, returnUrl: string): Promise<Record<string, unknown>> {
        const view = await this.onboarding.get({ actorId: flow.createdBy, clientId: flow.clientId, flowId: flow.id });
        return { ...view, credentials: await this.receipts(flow.id), redirectUrl: exactReturnUrl(returnUrl) };
    }

    private assertStoreOwnership(flow: OnboardingFlowEntity, input: StoreEnrollmentInput): void {
        const github = flow.providerKind === "github" && flow.strategy === "github-app-manifest";
        const ownerType = github ? "github-app" : "onboarding-flow";
        const caller = `${ownerType}:${flow.id}`;
        const suffix = keySuffix(flow.id);
        const expectedRefs: Record<StoreEnrollmentInput["kind"], string> = github ? {
            "access-token": "", "private-key": `github-apps/PRIVATE_${suffix}`,
            "client-secret": `github-apps/CLIENT_SECRET_${suffix}`, "webhook-secret": `github-apps/WEBHOOK_${suffix}`,
        } : {
            "access-token": `onboarding/${flow.resourceType === "target" ? "CREDENTIAL" : "TOKEN"}_${suffix}`,
            "private-key": "", "client-secret": "", "webhook-secret": "",
        };
        if (input.ownerType !== ownerType || input.caller !== caller || input.secretRef !== expectedRefs[input.kind] ||
            flow.expiresAt <= new Date() || ["READY", "EXPIRED", "REVOKED", "DISABLED"].includes(flow.state))
            throw new OnboardingError("SETUP_STATE_CONFLICT");
    }

    private audit(actorId: string, action: string, flowId: string, kind: string): Promise<unknown> {
        return this.logs.createLog({ module: "managed-repository", action, description: action, userId: actorId,
            afterData: { flowId, kind, state: "CREDENTIAL_STORED" } }).catch(() => console.warn("Enrollment audit unavailable"));
    }

    private throwDomain(error: unknown): never {
        if (error instanceof OnboardingError) {
            if (error.code === "SETUP_FLOW_EXPIRED") throw new GoneException(error.code);
            if (error.code === "SETUP_CALLBACK_INVALID") throw new BadRequestException(error.code);
            throw new ConflictException(error.code);
        }
        throw error;
    }
}

export function origin(value: unknown): string {
    if (typeof value !== "string") throw new BadRequestException("SETUP_CALLBACK_ORIGIN_INVALID");
    const url = parseUrl(value, "SETUP_CALLBACK_ORIGIN_INVALID");
    if (url.origin !== value.replace(/\/$/, "") || url.pathname !== "/" && url.pathname !== "") throw new BadRequestException("SETUP_CALLBACK_ORIGIN_INVALID");
    return url.origin;
}

function exactReturnUrl(value: unknown): string {
    if (typeof value !== "string" || value.length > 2048) throw new BadRequestException("SETUP_RETURN_URL_INVALID");
    const url = parseUrl(value, "SETUP_RETURN_URL_INVALID");
    return url.toString();
}

export function exactReturnUrlForOrigin(value: unknown, coreOrigin: string): string {
    const returnUrl = exactReturnUrl(value);
    if (new URL(returnUrl).origin !== coreOrigin) throw new BadRequestException("SETUP_RETURN_URL_INVALID");
    return returnUrl;
}

function parseUrl(value: string, code: string): URL {
    let url: URL;
    try { url = new URL(value); } catch { throw new BadRequestException(code); }
    const local = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if (!["https:", "http:"].includes(url.protocol) || process.env.NODE_ENV === "production" && url.protocol !== "https:" ||
        url.protocol === "http:" && !local || url.username || url.password || /[\\\x00-\x1f\x7f]/.test(value)) throw new BadRequestException(code);
    return url;
}

function sameSecret(expected: string, actual: string): boolean {
    const left = createHash("sha256").update(expected).digest();
    const right = createHash("sha256").update(actual).digest();
    return timingSafeEqual(left, right);
}
