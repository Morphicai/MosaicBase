import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectConnection } from "@nestjs/typeorm";
import { Connection, In, LessThanOrEqual } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { NotificationSceneEntity } from "./notification-configuration.entity";
import { NotificationConnectionEntity } from "./notification-connection.entity";
import { directMessageChannel, directMessageKey, NotificationAttemptEntity, NotificationEventEntity, NotificationMessageEntity } from "./notification-delivery.entity";
import { NotificationDeliveryService } from "./notification-delivery.service";
import { messageObject, messageText } from "./notification-render";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../client-auth/auth-secret-cipher";
import { NotificationConnectionsService } from "./notification-connections.service";
import { NotificationStatusQueryEntity } from "./notification-status-query.entity";
import { lockReceiptConnection, saveReceipt } from "./notification-receipts.store";

const safeIdentifier = /^[a-zA-Z0-9_-]+$/;
const states = ["received", "accepted", "delivered", "failed", "unknown"];

@Injectable()
export class NotificationRecordsService {
    constructor(@InjectConnection() private readonly db: Connection, private readonly ledger: NotificationDeliveryService,
        private readonly connections: NotificationConnectionsService) {}

    async list(raw: unknown) {
        const query = messageObject(raw, ["sceneKey", "application", "channel", "driver", "connectionId", "state", "from", "to", "page"]);
        const page = query.page === undefined ? 1 : Number(query.page);
        if ((query.page !== undefined && typeof query.page !== "string") || !Number.isSafeInteger(page) || page < 1 || page > 1000) {
            throw new BadRequestException("INVALID_MESSAGE_PAGE");
        }
        return serializeSqliteTransaction(this.db, async () => {
            const builder = this.db.manager.createQueryBuilder(NotificationMessageEntity, "message")
                .innerJoin(NotificationAttemptEntity, "attempt", "attempt.messageId = message.id AND attempt.sequence = 1")
                .leftJoin(NotificationSceneEntity, "scene", "scene.sceneKey = message.sceneKey")
                .innerJoin(NotificationConnectionEntity, "connection", "connection.id = attempt.connectionId");
            for (const [key, column] of [
                ["sceneKey", "message.sceneKey"], ["application", "message.sourceId"], ["channel", "scene.channel"],
                ["driver", "connection.driverKey"], ["connectionId", "attempt.connectionId"],
            ]) {
                if (query[key] === undefined) continue;
                const value = messageText(query[key], 64);
                if (!safeIdentifier.test(value) || (key === "channel" && !["email", "sms"].includes(value))) {
                    throw new BadRequestException("INVALID_MESSAGE_FILTER");
                }
                if (key === "application") {
                    const service = await this.db.manager.findOne(ServiceRegistryEntity, { key: value });
                    if (!service) return { records: [], total: 0 };
                    builder.andWhere("message.origin = :origin", { origin: "service" });
                    builder.andWhere(`${column} = :${key}`, { [key]: String(service.id) });
                } else if (key === "channel" && (value === "email" || value === "sms")) {
                    builder.andWhere("(scene.channel = :channel OR message.sceneKey = :directKey)", { channel: value, directKey: directMessageKey(value) });
                } else builder.andWhere(`${column} = :${key}`, { [key]: value });
            }
            if (query.state !== undefined) {
                const state = messageText(query.state, 16);
                if (!states.includes(state)) throw new BadRequestException("INVALID_MESSAGE_FILTER");
                const now = Date.now();
                if (state === "unknown") {
                    builder.andWhere("(message.state = :unknown OR (message.state = :received AND attempt.deadlineAtMs <= :now))",
                        { unknown: state, received: "received", now });
                } else {
                    builder.andWhere("message.state = :state", { state });
                    if (state === "received") builder.andWhere("attempt.deadlineAtMs > :now", { now });
                }
            }
            if (query.from !== undefined) builder.andWhere("message.createdAtMs >= :from", { from: parseTime(query.from) });
            if (query.to !== undefined) builder.andWhere("message.createdAtMs <= :to", { to: parseTime(query.to) });
            const [messages, total] = await builder.orderBy("message.createdAtMs", "DESC").addOrderBy("message.id", "DESC")
                .skip((page - 1) * 25).take(25).getManyAndCount();
            if (!messages.length) return { records: [], total };
            const attempts = await this.db.manager.find(NotificationAttemptEntity, { messageId: In(messages.map(message => message.id)), sequence: 1 });
            const byMessage = new Map(attempts.map(attempt => [attempt.messageId, attempt]));
            return { records: messages.map(message => record(message, byMessage.get(message.id))), total };
        });
    }

    async detail(id: string) {
        const message = await serializeSqliteTransaction(this.db, () => this.db.manager.findOne(NotificationMessageEntity, id));
        if (!message) throw new NotFoundException("MESSAGE_NOT_FOUND");
        await this.ledger.readResult(id);
        return serializeSqliteTransaction(this.db, async () => {
            const attempt = await this.db.manager.findOneOrFail(NotificationAttemptEntity, { messageId: id, sequence: 1 });
            const events = await this.db.manager.find(NotificationEventEntity, { where: { attemptId: attempt.id }, order: { occurredAtMs: "ASC", id: "ASC" } });
            return {
                ...record(message, attempt),
                events: events.map(({ id: eventId, state, code, occurredAtMs }) => ({ id: eventId, state, code, occurredAtMs })),
            };
        });
    }

    async readOwn(id: string, serviceId: string) {
        if (!await serializeSqliteTransaction(this.db, () => this.db.manager.findOne(NotificationMessageEntity, { id, origin: "service", sourceId: serviceId }))) {
            throw new NotFoundException("MESSAGE_NOT_FOUND");
        }
        return this.ledger.readResult(id);
    }

    async refresh(id: string) {
        const attempt = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOne(NotificationAttemptEntity, { messageId: id, sequence: 1 }));
        if (!attempt) throw new NotFoundException("MESSAGE_NOT_FOUND");
        if (attempt.acceptedAtMs === null || !attempt.providerMessageId) throw new BadRequestException("MESSAGE_STATUS_QUERY_UNAVAILABLE");
        const stored = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOne(NotificationStatusQueryEntity, attempt.id, {
                select: ["attemptId", "encryptedPayload", "iv", "authTag", "expiresAtMs"],
            }));
        if (!stored || Number(stored.expiresAtMs) <= Date.now()) throw new BadRequestException("MESSAGE_STATUS_QUERY_UNAVAILABLE");
        const connection = await this.connections.resolveForStatusQuery(attempt.connectionId, Number(attempt.connectionRevision.split(":")[0]));
        if (!connection.driver.queryReceipt) throw new BadRequestException("MESSAGE_STATUS_QUERY_UNAVAILABLE");
        const signal = AbortSignal.timeout(4_000);
        try {
            const decoded = new AuthSecretCipher(readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY)).decrypt(stored);
            if (decoded.attemptId !== attempt.id || !Number.isFinite(Number(decoded.sentAt))) throw new Error("Invalid query data");
            const receipt = await connection.driver.queryReceipt(connection.config, {
                providerMessageId: attempt.providerMessageId, messageId: id,
                destination: decoded.destination, submittedAt: new Date(Number(decoded.sentAt)),
            }, signal);
            if (!signal.aborted && receipt?.providerMessageId === attempt.providerMessageId) {
                await databaseTransaction(this.db.manager, async manager => {
                    if (await lockReceiptConnection(manager, attempt.connectionId)) {
                        await saveReceipt(manager, attempt.connectionId, receipt);
                    }
                });
            }
        } catch { throw new ServiceUnavailableException("MESSAGE_STATUS_QUERY_FAILED"); }
        return this.detail(id);
    }

    @Interval(3600_000)
    async expireStatusQueries() {
        await databaseTransaction(this.db.manager, manager => manager.delete(NotificationStatusQueryEntity, {
            expiresAtMs: LessThanOrEqual(String(Date.now())),
        }));
    }
}

function record(message: NotificationMessageEntity, attempt: NotificationAttemptEntity) {
    const state = attempt.state === "received" && attempt.deadlineAtMs <= Date.now() ? "unknown" : attempt.state;
    const channel = directMessageChannel(message.sceneKey);
    return {
        messageId: message.id, origin: message.origin, sourceId: message.sourceId, sceneKey: channel ? null : message.sceneKey,
        mode: channel ? "direct" : "scene", channel,
        policyRevision: message.policyRevision, createdAtMs: message.createdAtMs, state,
        connectionId: attempt.connectionId, connectionRevision: attempt.connectionRevision, templateRevision: channel ? null : attempt.templateRevision,
        locale: channel ? null : attempt.locale, maskedRecipient: attempt.maskedRecipient, providerMessageId: attempt.providerMessageId, acceptedAtMs: attempt.acceptedAtMs,
    };
}

function parseTime(input: unknown): number {
    const value = Date.parse(messageText(input, 40));
    if (!Number.isSafeInteger(value) || value < 0) throw new BadRequestException("INVALID_MESSAGE_TIME");
    return value;
}
