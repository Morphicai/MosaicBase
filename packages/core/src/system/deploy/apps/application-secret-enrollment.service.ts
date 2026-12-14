import { BadRequestException, ConflictException, ForbiddenException, GoneException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { EntityManager, Repository } from "typeorm";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { PermService } from "../../perm/perm.service";
import { SecretsService } from "../../secrets/secrets.service";
import { serviceRegistrationTransaction } from "../../service-ops/service-registration";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { ApplicationSecretEnrollmentEntity } from "../entities/application-secret-enrollment.entity";
import { applicationDeployPermissions, requireApplicationDeployPermission } from "./application-deploy-permissions";
import { AppActor } from "./app-registration.service";
import { applicationSecretLocation, assertDeclaredApplicationSecret, storeApplicationSecret } from "./application-secret";
import { deploymentWriteLock, lockDeployableApp } from "./deployable-app-lock";

const ticketPattern = /^[A-Za-z0-9_-]{43}$/;
const ticketDigest = (ticket: string) => createHash("sha256").update(ticket).digest("hex");
const csrfToken = (ticket: string) => createHmac("sha256", ticket).update("application-secret-enrollment").digest("base64url");

@Injectable()
export class ApplicationSecretEnrollmentService {
    constructor(
        @InjectRepository(ApplicationSecretEnrollmentEntity) private readonly enrollments: Repository<ApplicationSecretEnrollmentEntity>,
        private readonly permissions: PermService,
        private readonly secrets: SecretsService,
        private readonly config: ConfigService,
        private readonly logs: OperationLogService,
    ) {}

    async start(actor: AppActor, appId: string, envName: string, key: string) {
        const origin = this.adminOrigin();
        const ticket = randomBytes(32).toString("base64url");
        const row = await serviceRegistrationTransaction(this.enrollments.manager, async manager => {
            const app = await this.authorize(manager, actor, appId, envName, "write");
            assertDeclaredApplicationSecret(app, envName, key);
            const id = randomUUID();
            const valueRevision = await this.valueRevision(manager, appId, envName, key);
            return manager.getRepository(ApplicationSecretEnrollmentEntity).save({
                id, appId, envName, key, actorId: actor.id, manifestDigest: app.manifestDigest,
                ticketDigest: ticketDigest(ticket), valueRevision, expiresAt: Date.now() + 10 * 60_000, completedAt: null,
            });
        });
        return { ...this.view(row), enrollmentUrl: `${origin}/api/deploy/application-secret-enrollments/${ticket}` };
    }

    async get(actor: AppActor, id: string) {
        const row = await this.enrollments.findOne(id);
        this.assertActor(row, actor);
        await this.authorize(this.enrollments.manager, actor, row.appId, row.envName, "read", false);
        return this.view(row);
    }

    async form(actor: AppActor, ticket: string) {
        await this.withTicket(actor, ticket, async () => undefined);
        return { csrfToken: csrfToken(ticket) };
    }

    async submit(actor: AppActor, ticket: string, input: { origin: unknown; csrfToken: unknown; value: unknown }) {
        if (input.origin !== this.adminOrigin()) throw new ForbiddenException("APPLICATION_SECRET_ORIGIN_INVALID");
        if (!ticketPattern.test(ticket) || typeof input.csrfToken !== "string" || !ticketPattern.test(input.csrfToken)
            || !timingSafeEqual(Buffer.from(input.csrfToken), Buffer.from(csrfToken(ticket))))
            throw new ForbiddenException("APPLICATION_SECRET_CSRF_INVALID");
        const row = await this.withTicket(actor, ticket, async (manager, active, app) => {
            await storeApplicationSecret(this.secrets, manager, app, active.envName, active.key, input.value);
            const updated = await manager.getRepository(ApplicationSecretEnrollmentEntity).update(active.id, { completedAt: Date.now() });
            if (updated.affected !== 1) throw new ConflictException("APPLICATION_SECRET_ENROLLMENT_CHANGED");
            return active;
        });
        await this.logs.createLog({
            module: "deploy-app", action: "app-secret-enrollment-complete", description: "Application environment secret stored",
            userId: actor.id, status: "success",
            afterData: { enrollmentId: row.id, appId: row.appId, envName: row.envName, key: row.key },
        }, { redactFailure: true });
        return `${this.adminOrigin()}/deployments`;
    }

    private async withTicket<T>(actor: AppActor, ticket: string, work: (manager: EntityManager,
        row: ApplicationSecretEnrollmentEntity, app: Awaited<ReturnType<typeof lockDeployableApp>>) => Promise<T>) {
        if (!ticketPattern.test(ticket)) throw new NotFoundException("APPLICATION_SECRET_ENROLLMENT_NOT_FOUND");
        const observed = await this.enrollments.findOne({ ticketDigest: ticketDigest(ticket) });
        this.assertActor(observed, actor);
        return serviceRegistrationTransaction(this.enrollments.manager, async manager => {
            const app = await this.authorize(manager, actor, observed.appId, observed.envName, "write");
            const row = await manager.getRepository(ApplicationSecretEnrollmentEntity)
                .findOne({ where: { id: observed.id }, ...deploymentWriteLock(manager) });
            this.assertActor(row, actor);
            this.assertOpen(row);
            if (row.manifestDigest !== app.manifestDigest) throw new ConflictException("APPLICATION_SECRET_ENROLLMENT_CHANGED");
            assertDeclaredApplicationSecret(app, row.envName, row.key);
            if (row.valueRevision !== await this.valueRevision(manager, row.appId, row.envName, row.key))
                throw new ConflictException("APPLICATION_SECRET_ENROLLMENT_CHANGED");
            return work(manager, row, app);
        });
    }

    private async authorize(manager: EntityManager, actor: AppActor, appId: string, envName: string,
        action: "read" | "write", lock = true) {
        const app = lock ? await lockDeployableApp(manager, appId)
            : await manager.getRepository(DeployableAppEntity).findOne({ appId });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        const can = await applicationDeployPermissions(this.permissions, actor, manager);
        requireApplicationDeployPermission(can, `platform:deploy:${action}`);
        requireApplicationDeployPermission(can, `deploy:${envName}:${app.name}`);
        return app;
    }

    private assertActor(row: ApplicationSecretEnrollmentEntity | undefined, actor: AppActor): asserts row is ApplicationSecretEnrollmentEntity {
        if (!row || row.actorId !== actor.id) throw new NotFoundException("APPLICATION_SECRET_ENROLLMENT_NOT_FOUND");
    }

    private assertOpen(row: ApplicationSecretEnrollmentEntity) {
        if (row.completedAt) throw new ConflictException("APPLICATION_SECRET_ENROLLMENT_CHANGED");
        if (Number(row.expiresAt) <= Date.now()) throw new GoneException("APPLICATION_SECRET_ENROLLMENT_EXPIRED");
    }

    private async valueRevision(manager: EntityManager, appId: string, env: string, key: string) {
        const { ref, caller } = applicationSecretLocation(appId, key);
        const active = await this.secrets.internalActiveValue(ref, env, caller, manager);
        return active ? String(active.valueId) : null;
    }

    private view(row: ApplicationSecretEnrollmentEntity) {
        return { enrollmentId: row.id, appId: String(row.appId), envName: row.envName, key: row.key,
            state: row.completedAt ? "completed" : Number(row.expiresAt) <= Date.now() ? "expired" : "pending",
            expiresAt: new Date(Number(row.expiresAt)).toISOString(),
            completedAt: row.completedAt ? new Date(Number(row.completedAt)).toISOString() : null };
    }

    private adminOrigin() {
        const configured = this.config.get<string>("MOSAIC_ADMIN_PUBLIC_URL") || this.config.get<string>("SITE_DOMAIN")
            || this.config.get<string>("MOSAIC_ADMIN_BASE_URL") || (process.env.NODE_ENV !== "production" ? "http://localhost:8090" : "");
        try {
            const url = new URL(configured);
            if (!url.username && !url.password && !url.search && !url.hash && (url.protocol === "https:" ||
                (process.env.NODE_ENV !== "production" && url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))))
                return url.origin;
        } catch {}
        throw new BadRequestException("APPLICATION_SECRET_ENROLLMENT_UNAVAILABLE");
    }
}
