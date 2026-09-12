import { Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { IOrderEventSink, OrderEventRecord, OrderEventSinkContext } from "../interfaces/order-event-sink.interface";
import { OrderEventEntity } from "../entities/order-event.entity";

@Injectable()
export class DatabaseOrderEventSink implements IOrderEventSink {
    constructor(
        @InjectRepository(OrderEventEntity)
        private readonly eventRepository: Repository<OrderEventEntity>,
    ) {}

    getSinkCode(): string {
        return "database";
    }

    async write(event: OrderEventRecord, context: OrderEventSinkContext = {}): Promise<void> {
        const repository = context.manager
            ? context.manager.getRepository(OrderEventEntity)
            : this.eventRepository;
        const entity = repository.create({
            orderNo: event.orderNo,
            providerCode: event.providerCode || null,
            eventType: event.eventType,
            statusBefore: event.statusBefore || null,
            statusAfter: event.statusAfter || null,
            success: event.success,
            reason: event.reason || null,
            payload: event.payload || null,
        });
        await repository.insert(entity);
    }
}
