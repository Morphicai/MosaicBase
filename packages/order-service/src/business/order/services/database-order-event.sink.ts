import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { IOrderEventSink, OrderEventRecord, OrderEventSinkContext } from "../interfaces/order-event-sink.interface";
import { CommerceEvent } from "../../commerce/commerce.entity";

@Injectable()
export class DatabaseOrderEventSink implements IOrderEventSink {
    constructor(
        @InjectRepository(CommerceEvent)
        private readonly eventRepository: Repository<CommerceEvent>,
    ) {}

    getSinkCode(): string {
        return "database";
    }

    async write(event: OrderEventRecord, context: OrderEventSinkContext = {}): Promise<void> {
        const repository = context.manager
            ? context.manager.getRepository(CommerceEvent)
            : this.eventRepository;
        const entity = repository.create({
            id: randomUUID(),
            orderNo: event.orderNo,
            actorId: event.actorId ?? null,
            paymentId: event.paymentId ?? null,
            refundId: event.refundId ?? null,
            type: event.eventType,
            reason: event.reason ?? null,
            createdAt: new Date().toISOString(),
        });
        await repository.insert(entity);
    }
}
