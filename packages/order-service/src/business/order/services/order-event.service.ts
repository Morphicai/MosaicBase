import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { EntityManager } from "typeorm";
import {
    IOrderEventSink,
    OrderEventRecord,
    OrderEventSinkContext,
} from "../interfaces/order-event-sink.interface";
import { DatabaseOrderEventSink } from "./database-order-event.sink";

export const ORDER_EVENT_SINKS = "ORDER_EVENT_SINKS";

/**
 * 订单事件的唯一写入口。
 * 数据库 sink 是强制事实来源；可选 sink 失败只记录告警，不影响订单主流程。
 */
@Injectable()
export class OrderEventService {
    private readonly logger = new Logger(OrderEventService.name);
    private readonly optionalSinks: IOrderEventSink[];

    constructor(
        private readonly databaseSink: DatabaseOrderEventSink,
        @Optional() @Inject(ORDER_EVENT_SINKS) optionalSinks: IOrderEventSink[] = [],
    ) {
        this.optionalSinks = optionalSinks.filter((sink) => sink.getSinkCode() !== databaseSink.getSinkCode());
    }

    /**
     * 追加一条订单事件。传入 manager 时，数据库事件加入调用方事务。
     */
    async record(event: OrderEventRecord, manager?: EntityManager): Promise<void> {
        const context: OrderEventSinkContext = manager ? { manager } : {};
        await this.databaseSink.write(this.sanitize(event), context);

        await Promise.all(
            this.optionalSinks.map(async (sink) => {
                try {
                    await sink.write(this.sanitize(event));
                } catch (error) {
                    this.logger.error(`订单事件 sink 写入失败: sink=${sink.getSinkCode()}, error=${error.message}`);
                }
            }),
        );
    }

    private sanitize(event: OrderEventRecord): OrderEventRecord {
        const payload = event.payload || undefined;
        if (!payload) {
            return { ...event, payload: null };
        }
        const blocked = /password|secret|token|authorization|cookie|signature|rawbody|raw_body/i;
        const safePayload = Object.keys(payload).reduce<Record<string, any>>((result, key) => {
            if (!blocked.test(key)) {
                result[key] = payload[key];
            }
            return result;
        }, {});
        return { ...event, payload: safePayload };
    }
}
