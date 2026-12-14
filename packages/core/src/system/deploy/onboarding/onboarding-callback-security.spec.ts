import "reflect-metadata";
import { BadRequestException } from "@nestjs/common";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import type { RepositoryOnboardingSelection } from "@mosaic-base/repository-provider";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { CoolifyApiDriver } from "../drivers/coolify-driver";
import { COOLIFY_TARGET_DRIVER_DESCRIPTOR } from "../drivers/coolify-descriptor";
import { RepositoryOnboardingCatalog } from "../repositories/repository-onboarding.catalog";
import { RepositoryOnboardingRegistry } from "../repositories/repository-onboarding.registry";
import { GitHubAppsController } from "../repositories/github-app.controller";
import { ONBOARDING_ENTITIES, OnboardingCallbackTicketEntity, OnboardingFlowEntity } from "./onboarding.entity";
import { callbackResponse } from "./onboarding-callback.service";
import { OnboardingError, OnboardingFlowService, SETUP_CLAIM_TIMEOUT_MS } from "./onboarding-flow.service";
import { SecretEnrollmentController } from "./secret-enrollment.controller";
import { SecretEnrollmentService } from "./secret-enrollment.service";
import { SecretEnrollmentStore } from "./secret-enrollment-store";

const actor = { actorId: "actor-1", clientId: "client-1" };
const repository: RepositoryOnboardingSelection = { provider: "gitea", strategy: "access-token", options: {
    name: "gitea-main", baseUrl: "https://gitea.invalid", operatorIds: [],
} };

function makeCatalog() {
    const drivers = new DeployDriverRegistry();
    const driver = new CoolifyApiDriver();
    drivers.registerVerified(driver, { driverKey: driver.driverKey, cases: [], passed: true }, COOLIFY_TARGET_DRIVER_DESCRIPTOR);
    return new RepositoryOnboardingCatalog(new RepositoryOnboardingRegistry(createRepositoryProvider), drivers).get();
}

function response() {
    const headers: Record<string, string> = {};
    return { headers, status: undefined as number | undefined, body: undefined as string | undefined, location: undefined as string | undefined,
        setHeader(name: string, value: string) { headers[name] = value; },
        type() { return this; },
        send(value: string) { this.body = value; return this; },
        redirect(status: number, location: string) { this.status = status; this.location = location; },
    };
}

describe("onboarding callback and ticket security", () => {
    let db: Connection;
    let onboarding: OnboardingFlowService;
    let service: SecretEnrollmentService;
    let store: jest.Mocked<SecretEnrollmentStore>;
    const catalog = makeCatalog();

    beforeEach(async () => {
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: ONBOARDING_ENTITIES, synchronize: false });
        const runner = db.createQueryRunner();
        await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        await runner.release();
        onboarding = new OnboardingFlowService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_command"),
            db.getRepository("op_onboarding_callback_ticket"), db.getRepository("op_onboarding_bind_receipt"));
        store = { store: jest.fn(async input => ({ secretRef: input.secretRef })), resolve: jest.fn(async _input => "internal-only") };
        service = new SecretEnrollmentService(db.getRepository(OnboardingFlowEntity), db.getRepository("op_onboarding_secret_enrollment"),
            store, onboarding, { createLog: jest.fn(async () => null) } as unknown as OperationLogService);
    });
    afterEach(async () => { await db?.close(); });

    async function waiting() {
        const started = await onboarding.start({ ...actor, commandId: randomUUID(), flowVersion: 1,
            catalogRevision: catalog.catalogRevision, resource: repository }, catalog);
        await onboarding.advance({ ...actor, flowId: started.flowId, commandId: randomUUID(), expectedRevision: 0,
            action: "external-authorization" }, { supportsSnapshot: () => true, execute: async () => ({}) });
        return onboarding.flows.findOneOrFail(started.flowId);
    }

    async function issue(flowId: string, returnUrl = "https://core.example.test/setup/done?exact=yes") {
        const issued = await service.issue(actor.actorId, flowId, { coreOrigin: "https://core.example.test", returnUrl });
        return { ...issued, token: new URL(issued.enrollmentUrl).pathname.split("/").pop()! };
    }

    it("generates high-entropy state, stores only hashes, and binds all ticket scope fields", async () => {
        const first = await waiting();
        const second = await waiting();
        const one = await issue(first.id);
        const two = await issue(second.id);
        expect(one.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(two.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(one.token).not.toBe(two.token);
        const ticket = await db.getRepository(OnboardingCallbackTicketEntity).findOneOrFail({ flowId: first.id, action: "credential-enrollment" });
        expect(ticket.tokenHash).toBe(createHash("sha256").update(one.token).digest("hex"));
        expect(JSON.stringify(ticket)).not.toContain(one.token);
        expect(ticket).toMatchObject({ flowId: first.id, action: "credential-enrollment", actorId: actor.actorId,
            strategy: first.strategy, instanceId: first.instanceId, state: "active" });
        expect(ticket.expiresAt.getTime()).toBeLessThanOrEqual(first.expiresAt.getTime());
        expect(one.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 10 * 60_000);
        await expect(onboarding.claimTicket(one.token, "github-create", { flowId: first.id, action: "credential-enrollment" }))
            .rejects.toThrow("SETUP_CALLBACK_INVALID");
        await expect(onboarding.claimTicket(one.token, "credential-enrollment", { flowId: second.id, action: "credential-enrollment" }))
            .rejects.toThrow("SETUP_COMMAND_REUSED");
    });

    it("rejects cross-flow, actor and instance replay without consuming or storing credentials", async () => {
        const first = await waiting();
        const second = await waiting();
        const { token } = await issue(first.id);
        await expect(service.form("actor-2", token)).rejects.toThrow("SETUP_ACCESS_DENIED");
        await db.getRepository(OnboardingCallbackTicketEntity).update({ flowId: first.id }, { instanceId: second.instanceId });
        await expect(service.submit(actor.actorId, token, { csrfToken: token, credential: "must-not-store",
            origin: "https://core.example.test" })).rejects.toThrow("SETUP_CALLBACK_INVALID");
        expect(store.store).not.toHaveBeenCalled();
        expect((await onboarding.flows.findOneOrFail(first.id)).state).toBe("WAITING_EXTERNAL_AUTHORIZATION");
        expect((await onboarding.flows.findOneOrFail(second.id)).state).toBe("WAITING_EXTERNAL_AUTHORIZATION");
    });

    it("rejects open redirects, foreign Origins and CSRF mismatch while preserving the exact registered return URL", async () => {
        const flow = await waiting();
        await expect(issue(flow.id, "https://evil.example.test/steal")).rejects.toThrow("SETUP_RETURN_URL_INVALID");
        await expect(service.issue(actor.actorId, flow.id, { coreOrigin: "https://core.example.test/unexpected",
            returnUrl: "https://core.example.test/setup/done" })).rejects.toThrow("SETUP_CALLBACK_ORIGIN_INVALID");
        const { token } = await issue(flow.id);
        await expect(service.submit(actor.actorId, token, { csrfToken: token, credential: "must-not-store",
            origin: "https://evil.example.test" })).rejects.toThrow("SETUP_CALLBACK_ORIGIN_INVALID");
        await expect(service.submit(actor.actorId, token, { csrfToken: "wrong", credential: "must-not-store",
            origin: "https://core.example.test" })).rejects.toThrow("SETUP_CSRF_INVALID");
        expect(store.store).not.toHaveBeenCalled();
        const result = await service.submit(actor.actorId, token, { csrfToken: token, credential: "stored-once",
            origin: "https://core.example.test" });
        expect(result.redirectUrl).toBe("https://core.example.test/setup/done?exact=yes");
    });

    it("expires ticket consumption and form display before any secret write", async () => {
        const flow = await waiting();
        const { token } = await issue(flow.id);
        await db.getRepository(OnboardingCallbackTicketEntity).update({ flowId: flow.id }, { expiresAt: new Date(Date.now() - 1) });
        await expect(service.form(actor.actorId, token)).rejects.toThrow("SETUP_FLOW_EXPIRED");
        await expect(service.submit(actor.actorId, token, { csrfToken: token, credential: "must-not-store",
            origin: "https://core.example.test" })).rejects.toThrow("SETUP_FLOW_EXPIRED");
        expect(store.store).not.toHaveBeenCalled();
    });

    it("classifies an expired credential claim without storing the submitted credential again", async () => {
        const flow = await waiting();
        const { token } = await issue(flow.id);
        const credential = "fixture-credential";
        await onboarding.claimTicket(token, "credential-enrollment", { flowId: flow.id, action: "credential-enrollment" }, {
            requestFingerprint: createHmac("sha256", token).update(credential).digest("hex"),
        });
        await onboarding.flows.update(flow.id, { unconfirmedAction: "credential-stored" });
        const command = db.getRepository("op_onboarding_command");
        const id = randomUUID();
        await command.insert({ id, ...actor, flowId: flow.id, commandScope: flow.id, commandId: randomUUID(),
            commandType: "advance", fingerprint: "f".repeat(64), state: "pending",
            createdAt: new Date(Date.now() - SETUP_CLAIM_TIMEOUT_MS - 1_000) });
        await expect(service.submit(actor.actorId, token, { csrfToken: token, credential, origin: "https://core.example.test" }))
            .rejects.toThrow("SETUP_OUTCOME_UNCONFIRMED");
        expect(await command.findOneOrFail(id)).toMatchObject({ state: "unconfirmed" });
        expect(store.store).not.toHaveBeenCalled();
    });

    it("serializes concurrent consumption, rejects changed credentials and recovers only the legal replay", async () => {
        const flow = await waiting();
        const { token } = await issue(flow.id);
        let release!: () => void;
        const gate = new Promise<void>(resolve => release = resolve);
        store.store.mockImplementationOnce(async input => { await gate; return { secretRef: input.secretRef }; });
        const first = service.submit(actor.actorId, token, { csrfToken: token, credential: "same-secret", origin: "https://core.example.test" });
        while (store.store.mock.calls.length === 0) await new Promise(resolve => setImmediate(resolve));
        const raced = service.submit(actor.actorId, token, { csrfToken: token, credential: "same-secret", origin: "https://core.example.test" })
            .catch(error => error);
        release();
        const completed = await first;
        const racedResult = await raced;
        if (racedResult instanceof Error) expect(racedResult.message).toBe("SETUP_COMMAND_IN_PROGRESS");
        else expect(racedResult).toEqual(completed);
        expect(store.store).toHaveBeenCalledTimes(1);
        await expect(service.submit(actor.actorId, token, { csrfToken: token, credential: "same-secret",
            origin: "https://core.example.test" })).resolves.toEqual(completed);
        await expect(service.submit(actor.actorId, token, { csrfToken: token, credential: "different-secret",
            origin: "https://core.example.test" })).rejects.toThrow("SETUP_COMMAND_REUSED");
        expect(store.store).toHaveBeenCalledTimes(1);
    });

    it("returns bounded callback rate details and drops arbitrary exception details", async () => {
        const reply = response();
        await expect(callbackResponse(reply as any, Promise.reject(new OnboardingError("SETUP_RATE_LIMITED", { retryAfter: 900 }))))
            .rejects.toMatchObject({ status: 429, response: { code: "SETUP_RATE_LIMITED", retryable: true, retryAfter: 300 } });
        expect(reply.headers["Retry-After"]).toBe("300");
        await expect(callbackResponse(reply as any, Promise.reject(new BadRequestException({
            message: "SETUP_CALLBACK_INVALID", ticket: "secret-canary",
        })))).rejects.toHaveProperty("response", { code: "SETUP_CALLBACK_INVALID", message: "SETUP_CALLBACK_INVALID", retryable: false });
        await expect(callbackResponse(reply as any, Promise.reject(new Error("secret-canary"))))
            .rejects.toMatchObject({ status: 500, message: "MCP_INTERNAL_ERROR" });
    });

    it("uses an origin-only referrer for the enrollment form and no-referrer for exact GitHub redirects", async () => {
        const flow = await waiting();
        const { token } = await issue(flow.id);
        const enrollmentResponse = response();
        const controller = new SecretEnrollmentController(service);
        await controller.form(token, { headers: { "x-mosaic-admin-theme": "dark" }, user: { id: actor.actorId } } as any, enrollmentResponse as any);
        expect(enrollmentResponse.headers).toMatchObject({ "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "strict-origin" });
        expect(enrollmentResponse.body).toContain("name=\"csrfToken\"");
        expect(enrollmentResponse.body).toContain("Register an access token");
        expect(enrollmentResponse.body).toContain('data-theme="dark"');
        expect(enrollmentResponse.body).toContain('fill="#7973E8"');
        expect(enrollmentResponse.body).not.toMatch(/<meta[^>]*name="referrer"|<script/i);
        const css = enrollmentResponse.body?.match(/<style>([\s\S]+)<\/style>/)?.[1];
        expect(css).toBeDefined();
        const hash = createHash("sha256").update(css!).digest("base64");
        expect(enrollmentResponse.headers["Content-Security-Policy"]).toBe(
            `default-src 'none'; style-src 'sha256-${hash}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`,
        );

        const github = new GitHubAppsController({ convert: jest.fn(async () => "https://admin.example.test/repositories?githubState=created"),
            install: jest.fn(async () => "https://admin.example.test/repositories?githubState=installed") } as any);
        for (const method of ["callback", "setup"] as const) {
            const callbackResponse = response();
            if (method === "callback") await github.callback("state", "code", { headers: {} } as any, callbackResponse as any);
            else await github.setup("state", "77", { headers: {} } as any, callbackResponse as any);
            expect(callbackResponse.status).toBe(303);
            expect(callbackResponse.location).toContain("https://admin.example.test/repositories?githubState=");
            expect(callbackResponse.headers).toMatchObject({ "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer" });
        }
    });
});
