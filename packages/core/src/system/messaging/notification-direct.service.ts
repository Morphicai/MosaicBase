import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { isEmail } from "class-validator";
import { createHash } from "node:crypto";
import { Connection, EntityManager } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { NotificationConnectionEntity } from "./notification-connection.entity";
import { connectionReady, messagingEnvironment, NotificationConnectionsService } from "./notification-connections.service";
import { directMessageKey } from "./notification-delivery.entity";
import { NotificationDeliveryService } from "./notification-delivery.service";
import { NotificationDirectRouteEntity } from "./notification-direct-route.entity";
import type { NotificationChannel, NotificationPayload } from "./notification-driver";
import { messageObject, messageText } from "./notification-render";

export const DIRECT_MESSAGE_GRANT = "messaging:send-direct";
const channels = ["email", "sms"] as const;
const conflict = "MESSAGE_DIRECT_ROUTE_CHANGED";
type ResolvedConnection = Awaited<ReturnType<NotificationConnectionsService["resolveForDelivery"]>>;
type DirectCaller = { origin: "service" | "test"; sourceId: string };

@Injectable()
export class NotificationDirectService {
    constructor(@InjectConnection() private readonly db: Connection, private readonly connections: NotificationConnectionsService,
        private readonly ledger: NotificationDeliveryService, private readonly logs: OperationLogService) {}

    async routes() {
        const environment = messagingEnvironment();
        const rows = await serializeSqliteTransaction(this.db, () => this.db.getRepository(NotificationDirectRouteEntity).find({ environment }));
        return channels.map(channel => rows.find(row => row.channel === channel) ?? { environment, channel, connectionId: null, revision: 0 });
    }

    async configure(rawChannel: string, raw: unknown, actorId: string) {
        const channel = directChannel(rawChannel);
        const input = messageObject(raw, ["connectionId", "revision"]);
        const connectionId = input.connectionId === null ? null : messageText(input.connectionId, 36);
        const revision = input.revision;
        if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0 ||
            (connectionId !== null && !/^[a-f0-9-]{36}$/.test(connectionId))) throw new BadRequestException("INVALID_MESSAGE_DIRECT_ROUTE");
        const key = { environment: messagingEnvironment(), channel };
        const candidate = connectionId === null ? null : await this.resolve(connectionId, key.environment, channel);
        const result = await databaseTransaction(this.db.manager, async manager => {
            if (revision === 0) {
                await manager.createQueryBuilder().insert().into(NotificationDirectRouteEntity)
                    .values({ ...key, connectionId: null, revision: 0 }).orIgnore().execute();
            }
            const next = { connectionId, revision: revision + 1 };
            const updated = await manager.update(NotificationDirectRouteEntity, { ...key, revision }, next);
            if (updated.affected !== 1) throw new ConflictException(conflict);
            if (candidate) await this.assertConnection(manager, candidate);
            return { ...key, ...next };
        });
        await this.logs.createLog({ module: "messaging", action: "direct-route-updated", description: "Messaging direct route updated",
            userId: actorId, afterData: result });
        return result;
    }

    async send(rawChannel: string, raw: unknown, caller: DirectCaller) {
        const channel = directChannel(rawChannel);
        const email = channel === "email";
        const input = messageObject(raw, email ? ["to", "subject", "text", "idempotencyKey"] :
            ["to", "text", "templateId", "signature", "variables", "idempotencyKey"]);
        const to = messageText(input.to, 254).trim();
        if (email ? !isEmail(to) : !/^\+[1-9]\d{7,14}$/.test(to)) throw new BadRequestException("MESSAGE_RECIPIENT_INVALID");
        const approved = !email && ["templateId", "signature", "variables"].some(key => Object.hasOwn(input, key));
        if (approved && Object.hasOwn(input, "text")) throw new BadRequestException("INVALID_MESSAGE_CONFIGURATION");
        const templateMode: "rendered" | "approved" = approved ? "approved" : "rendered";
        const payload: NotificationPayload = channel === "email"
            ? { channel, to, text: messageText(input.text, 32_768, true), subject: messageText(input.subject, 240) }
            : approved ? { channel, to, ...messageTemplate(input) } : { channel, to, text: messageText(input.text, 1600, true) };
        const sceneKey = directMessageKey(channel);
        const contentHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
        const key = { environment: messagingEnvironment(), channel };
        const result = await this.ledger.dispatch({
            ...caller, sceneKey, recipient: to, variables: { contentHash },
            idempotencyKey: messageText(input.idempotencyKey, 256), deadlineAtMs: Date.now() + 8000,
        }, async () => {
            const route = await serializeSqliteTransaction(this.db, () => this.db.getRepository(NotificationDirectRouteEntity).findOne(key));
            if (!route?.connectionId) throw new ServiceUnavailableException("MESSAGE_DIRECT_ROUTE_UNCONFIGURED");
            const connection = await this.resolve(route.connectionId, key.environment, channel, templateMode);
            return {
                connectionId: connection.row.id,
                connectionRevision: `${connection.row.settingsRevision}:${connection.row.revision}`,
                policyRevision: `direct:${route.revision}`, templateRevision: "direct", locale: "und",
                signedReceipts: Boolean(connection.driver.verifyReceipt), statusQuery: Boolean(connection.driver.queryReceipt),
                quota: caller.origin === "test" ? { key: "message-tests", maxPerMinute: 5 } :
                    { key: `service:${caller.sourceId}:${sceneKey}`, maxPerMinute: 60 },
                assertCurrent: async manager => {
                    const current = await manager.getRepository(NotificationDirectRouteEntity).findOne(key, lock(manager));
                    if (current?.revision !== route.revision || current.connectionId !== route.connectionId) throw new ConflictException(conflict);
                    await this.assertConnection(manager, connection);
                    if (caller.origin === "service") {
                        const service = await manager.findOne(ServiceRegistryEntity, Number(caller.sourceId), lock(manager));
                        if (!service?.enabled || !service.grants?.includes(DIRECT_MESSAGE_GRANT)) throw new ForbiddenException("MESSAGE_SERVICE_FORBIDDEN");
                    }
                },
                send: attempt => connection.driver.send(connection.config, payload, attempt),
            };
        });
        if (caller.origin === "test") {
            await this.logs.createLog({ module: "messaging", action: "direct-test-send", description: "Messaging direct test send",
                userId: caller.sourceId, afterData: { channel, messageId: result.messageId, state: result.state } });
        }
        return result;
    }

    private async resolve(id: string, environment: string, channel: NotificationChannel, templateMode?: "rendered" | "approved") {
        const connection = await this.connections.resolveForDelivery(id, undefined, environment);
        if (connection.driver.descriptor.channel !== channel ||
            (templateMode !== undefined && connection.driver.descriptor.templateMode !== templateMode) ||
            (templateMode === undefined && connection.driver.descriptor.templateMode !== "rendered" && channel !== "sms") ||
            !connection.purposes.includes("transactional")) throw new BadRequestException("MESSAGE_DIRECT_CONNECTION_INCOMPATIBLE");
        if (!connectionReady(connection.row)) throw new BadRequestException("MESSAGE_CONNECTION_VERIFY_REQUIRED");
        try { connection.driver.validatePurpose?.(connection.config, "transactional"); }
        catch { throw new BadRequestException("MESSAGE_CONNECTION_PURPOSE_UNAVAILABLE"); }
        return connection;
    }

    private async assertConnection(manager: EntityManager, candidate: ResolvedConnection) {
        const connection = await manager.findOne(NotificationConnectionEntity, candidate.row.id, lock(manager));
        if (!connection?.enabled || connection.revision !== candidate.row.revision) throw new ConflictException(conflict);
    }
}

function messageTemplate(input: Record<string, unknown>) {
    const variables = Object.fromEntries(Object.entries(messageObject(input.variables ?? {})).sort().map(([key, target]) => {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(key) || ["constructor", "prototype"].includes(key)) {
            throw new BadRequestException("MESSAGE_PROVIDER_VARIABLE_INVALID");
        }
        return [key, messageText(target, 48)];
    }));
    return { templateId: messageText(input.templateId, 80), signature: messageText(input.signature, 80), variables };
}

function directChannel(value: string): NotificationChannel {
    if (value === "email" || value === "sms") return value;
    throw new BadRequestException("INVALID_MESSAGE_CHANNEL");
}

function lock(manager: EntityManager) {
    return ["postgres", "mysql", "mariadb"].includes(manager.connection.options.type) ? { lock: { mode: "pessimistic_read" as const } } : {};
}
