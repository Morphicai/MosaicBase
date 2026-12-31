import { EntityManager } from "typeorm";

export interface OrderEventRecord {
    orderNo: string;
    actorId?: string;
    paymentId?: string;
    refundId?: string;
    providerCode?: string | null;
    eventType: string;
    statusBefore?: string | null;
    statusAfter?: string | null;
    success: boolean;
    reason?: string | null;
    payload?: Record<string, any> | null;
}

/** 仅数据库 sink 使用事务管理器；其他 sink 可以忽略该上下文。 */
export interface OrderEventSinkContext {
    manager?: EntityManager;
}

export interface IOrderEventSink {
    getSinkCode(): string;
    write(event: OrderEventRecord, context?: OrderEventSinkContext): Promise<void>;
}
