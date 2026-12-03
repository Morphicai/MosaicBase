import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { createHash, randomUUID } from "node:crypto";
import { isEmail } from "class-validator";
import { Connection, EntityManager } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { SiteService } from "../site/site.service";
import {
    NotificationApprovedTemplate, NotificationLayoutRevisionEntity, NotificationSceneBinding, NotificationSceneEntity,
    NotificationSceneGrantEntity, NotificationTemplateRevisionEntity,
} from "./notification-configuration.entity";
import { NotificationConnectionEntity } from "./notification-connection.entity";
import { connectionReady, messagingEnvironment, NotificationConnectionsService } from "./notification-connections.service";
import { NotificationAttemptEntity, NotificationMessageEntity } from "./notification-delivery.entity";
import { AuthorizedNotification, NotificationDeliveryPlan, NotificationDeliveryService } from "./notification-delivery.service";
import { messageLocale, messageObject, messageText, messageVariables, renderNotification, sampleVariables, validateTemplate } from "./notification-render";

type Candidate = Omit<NotificationSceneBinding, "id" | "settingsRevision">;
const sceneKeyPattern = /^[a-z][a-z0-9-]{0,47}$/;
const policyConflict = "MESSAGE_CONFIGURATION_CHANGED";

@Injectable()
export class NotificationScenesService {
    constructor(@InjectConnection() private readonly db: Connection,
        private readonly connections: NotificationConnectionsService, private readonly ledger: NotificationDeliveryService,
        private readonly site: SiteService, private readonly logs: OperationLogService) {}

    list() {
        return serializeSqliteTransaction(this.db, () => this.db.manager.find(NotificationSceneEntity, { order: { sceneKey: "ASC" } }));
    }

    async create(raw: unknown, actor: string) {
        const input = messageObject(raw, ["sceneKey", "name", "channel", "purpose", "defaultLocale", "variables"]);
        const sceneKey = messageText(input.sceneKey, 48);
        const purpose = input.purpose ?? "transactional";
        if (!sceneKeyPattern.test(sceneKey) || (input.channel !== "email" && input.channel !== "sms") ||
            (purpose !== "transactional" && (purpose !== "authentication" || input.channel !== "sms"))) {
            throw new BadRequestException("INVALID_MESSAGE_SCENE");
        }
        const variables = messageVariables(input.variables ?? []);
        if (purpose === "authentication" && variables.length) throw new BadRequestException("INVALID_MESSAGE_VARIABLES");
        const row = this.db.manager.create(NotificationSceneEntity, {
            sceneKey, name: messageText(input.name, 100), channel: input.channel, purpose,
            defaultLocale: await this.locale(input.defaultLocale), variables,
            builtIn: false, enabled: false, authSlot: purpose === "authentication" ? "verification-code" : null,
            revision: 1, activeBinding: null,
        });
        try {
            await databaseTransaction(this.db.manager, manager => manager.insert(NotificationSceneEntity, row));
        } catch (error) {
            if (uniqueViolation(error)) throw new ConflictException("MESSAGE_SCENE_EXISTS");
            throw error;
        }
        await this.audit("scene-created", actor, { sceneKey });
        return row;
    }

    async update(sceneKey: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["revision", "name", "enabled", "defaultLocale", "variables"]);
        if (input.enabled !== undefined && input.enabled !== false) throw new BadRequestException("MESSAGE_ACTIVATION_REQUIRES_TEST");
        const locale = input.defaultLocale === undefined ? undefined : await this.locale(input.defaultLocale);
        const row = await databaseTransaction(this.db.manager, async manager => {
            const scene = await lockScene(manager, sceneKey);
            assertSceneRevision(scene, input.revision);
            if ((locale || input.variables !== undefined) && (scene.enabled && input.enabled !== false ||
                scene.purpose === "authentication" && input.variables !== undefined)) {
                throw new ConflictException("MESSAGE_SCENE_CONTRACT_LOCKED");
            }
            scene.name = input.name === undefined ? scene.name : messageText(input.name, 100);
            if (input.enabled === false) scene.enabled = false;
            if (locale) scene.defaultLocale = locale;
            if (input.variables !== undefined) scene.variables = messageVariables(input.variables);
            if (locale || input.variables !== undefined) scene.activeBinding = null;
            scene.revision++;
            await manager.save(scene);
            return scene;
        });
        await this.audit("scene-updated", actor, { sceneKey, revision: row.revision, enabled: row.enabled });
        return row;
    }

    async test(sceneKey: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["revision", "candidate", "recipient", "locale", "idempotencyKey"]);
        const scene = await this.readScene(sceneKey);
        assertSceneRevision(scene, input.revision);
        const candidate = parseCandidate(input.candidate);
        const { binding, route, evidence } = await this.inspectCandidate(scene, candidate);
        const requested = input.locale === undefined ? undefined : messageLocale(input.locale);
        const command: AuthorizedNotification = {
            origin: "test", sourceId: actor, sceneKey, recipient: this.recipient(scene, input.recipient),
            idempotencyKey: `${evidence}:${messageText(input.idempotencyKey, 128)}`, variables: sampleVariables(scene),
            locale: requested, deadlineAtMs: Date.now() + 8_000,
        };
        const result = await this.ledger.dispatch(command, () =>
            this.plan(scene, binding, command, route, true));
        await this.audit("scene-test-send", actor, { sceneKey, messageId: result.messageId, state: result.state });
        return result;
    }

    async activate(sceneKey: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["revision", "candidate", "testMessageId"]);
        const scene = await this.readScene(sceneKey);
        assertSceneRevision(scene, input.revision);
        const { binding, route, evidence } = await this.inspectCandidate(scene, parseCandidate(input.candidate));
        const testMessageId = messageText(input.testMessageId, 36);
        const row = await databaseTransaction(this.db.manager, async manager => {
            const current = await lockScene(manager, sceneKey);
            assertSceneRevision(current, scene.revision);
            await this.assertConnection(manager, route.row);
            const test = await manager.findOne(NotificationMessageEntity, { id: testMessageId, sceneKey, origin: "test", policyRevision: evidence });
            const attempt = test && await manager.findOne(NotificationAttemptEntity, { messageId: test.id, sequence: 1 });
            if (!attempt || attempt.acceptedAtMs === null) throw new ConflictException("MESSAGE_ACCEPTED_TEST_REQUIRED");
            current.activeBinding = { ...binding, id: randomUUID() };
            current.enabled = true;
            current.revision++;
            return manager.save(current);
        });
        await this.audit("scene-activated", actor, { sceneKey, connectionId: binding.connectionId, revision: row.revision, testMessageId });
        return row;
    }

    async dispatch(command: AuthorizedNotification, serviceId?: number, assertOrigin?: NotificationDeliveryPlan["assertCurrent"]) {
        const scene = await this.readScene(command.sceneKey);
        if (!canUseScene(scene, command.origin)) throw new ForbiddenException("MESSAGE_SCENE_FORBIDDEN");
        if (command.origin === "service") await serializeSqliteTransaction(this.db, () => this.assertGrant(this.db.manager, scene.sceneKey, serviceId));
        const normalized = { ...command, recipient: this.recipient(scene, command.recipient),
            locale: command.locale === undefined ? undefined : messageLocale(command.locale) };
        return this.ledger.dispatch(normalized, async () => {
            if (!scene.enabled || !scene.activeBinding) throw new ServiceUnavailableException("MESSAGE_SCENE_DISABLED");
            const plan = await this.plan(scene, scene.activeBinding, normalized, undefined, false, serviceId);
            return assertOrigin ? { ...plan, assertCurrent: async manager => {
                await assertOrigin(manager);
                await plan.assertCurrent(manager);
            } } : plan;
        });
    }

    async checkAuthRoute(sceneKey: string) {
        const scene = await this.readScene(sceneKey);
        if (!canUseScene(scene, "auth") || !scene.enabled || !scene.activeBinding) {
            throw new ServiceUnavailableException("MESSAGE_SCENE_DISABLED");
        }
        return this.plan(scene, scene.activeBinding, {
            origin: "auth", sourceId: sceneKey, sceneKey, recipient: "fixture@example.invalid",
            idempotencyKey: "readiness", variables: sampleVariables(scene), deadlineAtMs: Date.now() + 8000,
        });
    }

    async checkHookRoute(sceneKey: string) {
        const scene = await this.readScene(sceneKey);
        if (!canUseScene(scene, "hook") || !scene.enabled || !scene.activeBinding) {
            throw new ServiceUnavailableException("MESSAGE_SCENE_DISABLED");
        }
        return this.plan(scene, scene.activeBinding, {
            origin: "hook", sourceId: "readiness", sceneKey, recipient: "+12025550101", idempotencyKey: "readiness",
            variables: sampleVariables(scene), deadlineAtMs: Date.now() + 4_000,
        });
    }

    async preview(sceneKey: string, raw: unknown) {
        const input = messageObject(raw, ["templateRevisionId", "locale"]);
        const scene = await this.readScene(sceneKey);
        const { template, layout } = await this.template(messageText(input.templateRevisionId, 64), false);
        validateTemplate(scene, template);
        const { payload, locale } = renderNotification(scene, template, layout, "", sampleVariables(scene),
            input.locale === undefined ? undefined : messageLocale(input.locale));
        return { payload, locale };
    }

    async getGrants(sceneKey: string) {
        return serializeSqliteTransaction(this.db, async () => {
            await findScene(this.db.manager, sceneKey);
            const rows = await this.db.manager.find(NotificationSceneGrantEntity, { where: { sceneKey }, order: { serviceId: "ASC" } });
            const services = await this.db.manager.find(ServiceRegistryEntity, {
                select: ["id", "key", "name", "enabled"], order: { name: "ASC" },
            });
            return { serviceIds: rows.map(row => row.serviceId), services };
        });
    }

    async updateGrants(sceneKey: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["revision", "serviceIds"]);
        if (!Array.isArray(input.serviceIds) || input.serviceIds.length > 100 ||
            input.serviceIds.some(id => !Number.isSafeInteger(id) || id < 1)) throw new BadRequestException("INVALID_MESSAGE_GRANTS");
        const serviceIds = [...new Set(input.serviceIds as number[])];
        const result = await databaseTransaction(this.db.manager, async manager => {
            const scene = await lockScene(manager, sceneKey);
            assertSceneRevision(scene, input.revision);
            if (!canUseScene(scene, "service")) throw new ForbiddenException("MESSAGE_SCENE_FORBIDDEN");
            if (serviceIds.length && (await manager.findByIds(ServiceRegistryEntity, serviceIds)).length !== serviceIds.length) {
                throw new BadRequestException("MESSAGE_SERVICE_UNKNOWN");
            }
            await manager.delete(NotificationSceneGrantEntity, { sceneKey });
            if (serviceIds.length) await manager.insert(NotificationSceneGrantEntity, serviceIds.map(serviceId => ({ sceneKey, serviceId })));
            scene.revision++;
            await manager.save(scene);
            return { revision: scene.revision, serviceIds };
        });
        await this.audit("scene-grants-updated", actor, { sceneKey, serviceIds });
        return result;
    }

    private async inspectCandidate(scene: NotificationSceneEntity, candidate: Candidate) {
        const connection = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOne(NotificationConnectionEntity, candidate.connectionId));
        if (!connection || !connectionReady(connection)) throw new BadRequestException("MESSAGE_CONNECTION_VERIFY_REQUIRED");
        const binding = { ...candidate, settingsRevision: connection.settingsRevision, id: "" };
        const route = await this.connections.resolveForDelivery(binding.connectionId, binding.settingsRevision, messagingEnvironment());
        if (route.row.revision !== connection.revision) throw new ConflictException(policyConflict);
        const { template, layout } = await this.template(binding.templateRevisionId, true);
        this.validateRoute(scene, binding, route, template);
        const evidence = createHash("sha256").update(JSON.stringify([
            scene.sceneKey, scene.defaultLocale, scene.variables, binding, route.credentialsKey, layout?.id,
        ])).digest("hex");
        return { binding: { ...binding, id: evidence }, route, evidence };
    }

    private async plan(scene: NotificationSceneEntity, binding: NotificationSceneBinding, command: AuthorizedNotification,
        candidate?: Awaited<ReturnType<NotificationConnectionsService["resolveForDelivery"]>>, test = false, serviceId?: number): Promise<NotificationDeliveryPlan> {
        const route = candidate ?? await this.connections.resolveForDelivery(binding.connectionId, binding.settingsRevision, messagingEnvironment());
        const { template, layout } = await this.template(binding.templateRevisionId, true);
        this.validateRoute(scene, binding, route, template);
        const { payload, locale } = renderNotification(scene, template, layout, command.recipient, command.variables, command.locale);
        const mapping = binding.approvedTemplates?.[locale];
        const outgoing = mapping ? {
            channel: "sms" as const, to: command.recipient, templateId: mapping.templateId, signature: mapping.signature,
            variables: Object.fromEntries(Object.entries(mapping.variables).map(([vendorKey, localKey]) => [vendorKey, command.variables[localKey] ?? ""])),
        } : payload;
        return {
            connectionId: binding.connectionId, connectionRevision: `${binding.settingsRevision}:${route.row.revision}`,
            policyRevision: binding.id, templateRevision: template.id, locale, signedReceipts: Boolean(route.driver.verifyReceipt),
            statusQuery: Boolean(route.driver.queryReceipt),
            quota: test ? { key: "message-tests", maxPerMinute: 5 }
                : { key: `${command.origin}:${command.sourceId}:${scene.sceneKey}`, maxPerMinute: 60 },
            assertCurrent: async manager => {
                const current = await lockScene(manager, scene.sceneKey);
                if (current.revision !== scene.revision || (!test && (!current.enabled || current.activeBinding?.id !== binding.id))) {
                    throw new ConflictException(policyConflict);
                }
                if (command.origin === "service") await this.assertGrant(manager, scene.sceneKey, serviceId, true);
                await this.assertConnection(manager, route.row);
            },
            send: attempt => route.driver.send(route.config, outgoing, attempt),
        };
    }

    private validateRoute(scene: NotificationSceneEntity, binding: NotificationSceneBinding,
        route: Awaited<ReturnType<NotificationConnectionsService["resolveForDelivery"]>>, template: NotificationTemplateRevisionEntity) {
        if (route.driver.descriptor.channel !== scene.channel || !route.purposes.includes(scene.purpose)) {
            throw new BadRequestException("MESSAGE_CONNECTION_INCOMPATIBLE");
        }
        try { route.driver.validatePurpose?.(route.config, scene.purpose); }
        catch { throw new BadRequestException("MESSAGE_CONNECTION_PURPOSE_UNAVAILABLE"); }
        validateTemplate(scene, template);
        validateMappings(scene, binding.approvedTemplates, template, route.driver.descriptor.templateMode);
    }

    private async assertConnection(manager: EntityManager, selected: NotificationConnectionEntity) {
        const row = await manager.findOne(NotificationConnectionEntity, selected.id, rowLock(manager));
        if (!row?.enabled || row.revision !== selected.revision) throw new ConflictException(policyConflict);
    }

    private async assertGrant(manager: EntityManager, sceneKey: string, serviceId?: number, locked = false) {
        const service = serviceId && await manager.findOne(ServiceRegistryEntity, serviceId, locked ? rowLock(manager) : {});
        if (!service || !service.enabled || !service.grants?.includes("messaging:send") ||
            !await manager.findOne(NotificationSceneGrantEntity, { sceneKey, serviceId })) {
            throw new ForbiddenException("MESSAGE_SCENE_FORBIDDEN");
        }
    }

    private template(id: string, published: boolean) {
        return serializeSqliteTransaction(this.db, async () => {
            const template = await this.db.manager.findOne(NotificationTemplateRevisionEntity, id);
            if (!template || (published && !template.published)) throw new NotFoundException("MESSAGE_TEMPLATE_NOT_FOUND");
            const layout = template.layoutRevisionId
                ? await this.db.manager.findOne(NotificationLayoutRevisionEntity, template.layoutRevisionId) : null;
            if (template.layoutRevisionId && (!layout || (published && !layout.published))) {
                throw new BadRequestException("MESSAGE_LAYOUT_UNAVAILABLE");
            }
            return { template, layout };
        });
    }

    private readScene(key: string) {
        return serializeSqliteTransaction(this.db, () => findScene(this.db.manager, key));
    }

    private async locale(value: unknown) {
        const locale = messageLocale(value);
        if (!(await this.site.enabledLanguages()).includes(locale)) throw new BadRequestException("MESSAGE_LOCALE_NOT_CONFIGURED");
        return locale;
    }

    private recipient(scene: NotificationSceneEntity, value: unknown) {
        const recipient = messageText(value, 254).trim();
        if (scene.channel === "email" ? !isEmail(recipient) : !/^\+[1-9]\d{7,14}$/.test(recipient)) {
            throw new BadRequestException("MESSAGE_RECIPIENT_INVALID");
        }
        return recipient;
    }

    private audit(action: string, actor: string, afterData: Record<string, unknown>) {
        return this.logs.createLog({ module: "messaging", action, description: `Messaging ${action}`, userId: actor, afterData });
    }
}

function canUseScene(scene: NotificationSceneEntity, origin: AuthorizedNotification["origin"]) {
    if (origin === "service") return scene.purpose === "transactional";
    if (origin === "auth") return scene.builtIn && scene.purpose === "authentication" && scene.channel === "email";
    return origin === "hook" && scene.purpose === "authentication" && scene.channel === "sms" && scene.authSlot === "verification-code";
}

async function findScene(manager: EntityManager, key: string, lock = false) {
    const row = await manager.findOne(NotificationSceneEntity, key, lock ? rowLock(manager) : {});
    if (!row) throw new NotFoundException("MESSAGE_SCENE_NOT_FOUND");
    return row;
}

export function lockScene(manager: EntityManager, key: string) {
    return findScene(manager, key, true);
}

function rowLock(manager: EntityManager) {
    return ["postgres", "mysql", "mariadb"].includes(manager.connection.options.type)
        ? { lock: { mode: "pessimistic_write" as const } } : {};
}

function assertSceneRevision(scene: NotificationSceneEntity, revision: unknown) {
    if (scene.revision !== revision) throw new ConflictException(policyConflict);
}

export function uniqueViolation(error: any) {
    return ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"]
        .includes(error?.driverError?.code ?? error?.code);
}

function parseCandidate(raw: unknown): Candidate {
    const input = messageObject(raw, ["connectionId", "templateRevisionId", "approvedTemplates"]);
    const parsed: Candidate = {
        connectionId: messageText(input.connectionId, 36), templateRevisionId: messageText(input.templateRevisionId, 64),
    };
    if (input.approvedTemplates !== undefined) {
        parsed.approvedTemplates = Object.fromEntries(Object.entries(messageObject(input.approvedTemplates)).sort().map(([rawLocale, value]) => {
            const locale = messageLocale(rawLocale);
            if (locale !== rawLocale) throw new BadRequestException("MESSAGE_LOCALE_NOT_CANONICAL");
            const item = messageObject(value, ["templateId", "signature", "variables"]);
            const variables = Object.fromEntries(Object.entries(messageObject(item.variables)).sort().map(([key, target]) => {
                if (!/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(key) || ["constructor", "prototype"].includes(key)) {
                    throw new BadRequestException("MESSAGE_PROVIDER_VARIABLE_INVALID");
                }
                return [key, messageText(target, 48)];
            }));
            return [locale, { templateId: messageText(item.templateId, 80), signature: messageText(item.signature, 80), variables }];
        }));
    }
    return parsed;
}

function validateMappings(scene: NotificationSceneEntity, mappings: Record<string, NotificationApprovedTemplate> | undefined,
    template: NotificationTemplateRevisionEntity, mode: "rendered" | "approved") {
    if (mode === "rendered") {
        if (mappings) throw new BadRequestException("MESSAGE_PROVIDER_MAPPING_UNEXPECTED");
        return;
    }
    const available = new Set((scene.variables ?? []).map(field => field.key));
    if (scene.authSlot === "verification-code") available.add("verificationCode");
    const required = [...(scene.variables ?? []).filter(field => field.required).map(field => field.key),
        ...(scene.authSlot === "verification-code" ? ["verificationCode"] : [])];
    if (!mappings || Object.keys(template.variants).length !== Object.keys(mappings).length ||
        Object.keys(template.variants).some(locale => {
            if (!Object.hasOwn(mappings, locale)) return true;
            const values = Object.values(mappings[locale].variables);
            return values.some(key => !available.has(key)) || required.some(key => !values.includes(key)) ||
                (scene.authSlot === "verification-code" && values.filter(key => key === "verificationCode").length !== 1);
        })) throw new BadRequestException("MESSAGE_PROVIDER_MAPPING_INCOMPLETE");
}
