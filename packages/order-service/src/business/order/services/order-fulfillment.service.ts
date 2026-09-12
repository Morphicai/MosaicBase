import { Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, getManager, Repository } from "typeorm";
import { OrderEntity, OrderStatus } from "../entities/order.entity";
import { OrderFulfillmentEntity, OrderFulfillmentStatus } from "../entities/order-fulfillment.entity";
import { OrderEventService } from "./order-event.service";
import { ProductFulfillmentRegistry } from "./product-handler.service";

export interface FulfillmentResult {
    success: boolean;
    status: OrderFulfillmentStatus;
    message: string;
    demo?: boolean;
}

/**
 * 订单履约服务。订单支付与履约分离，履约记录按 orderNo 幂等。
 */
@Injectable()
export class OrderFulfillmentService {
    private readonly logger = new Logger(OrderFulfillmentService.name);

    constructor(
        @InjectRepository(OrderFulfillmentEntity)
        private readonly fulfillmentRepository: Repository<OrderFulfillmentEntity>,
        private readonly fulfillmentRegistry: ProductFulfillmentRegistry,
        private readonly orderEventService: OrderEventService,
    ) {}

    async fulfill(order: OrderEntity): Promise<FulfillmentResult> {
        if (order.status !== OrderStatus.PAID && order.status !== OrderStatus.CONFIRMED) {
            return {
                success: false,
                status: OrderFulfillmentStatus.FAILED,
                message: `订单状态不允许履约: ${order.status}`,
            };
        }
        const fulfillmentKey = this.fulfillmentRegistry.resolveFulfillmentKey(order);
        const productCode = order.productSnapshot?.productCode || order.productId;
        const existing = await this.fulfillmentRepository.findOne({ where: { orderNo: order.orderNo } });
        if (existing?.status === OrderFulfillmentStatus.SUCCEEDED) {
            return { success: true, status: existing.status, message: "订单已完成履约" };
        }
        if (existing?.status === OrderFulfillmentStatus.PROCESSING) {
            return { success: false, status: existing.status, message: "订单正在履约处理中" };
        }

        if (!this.fulfillmentRegistry.hasHandler(fulfillmentKey)) {
            return this.fail(order, productCode, fulfillmentKey, `未找到履约处理器: ${fulfillmentKey}`);
        }

        const attempt = await getManager().transaction(async (manager: EntityManager) => {
            const repository = manager.getRepository(OrderFulfillmentEntity);
            let record = await repository
                .createQueryBuilder("fulfillment")
                .setLock("pessimistic_write")
                .where("fulfillment.order_no = :orderNo", { orderNo: order.orderNo })
                .getOne();
            if (record?.status === OrderFulfillmentStatus.SUCCEEDED) {
                return { run: false, record };
            }
            if (record?.status === OrderFulfillmentStatus.PROCESSING) {
                return { run: false, record };
            }
            if (!record) {
                record = repository.create({
                    orderNo: order.orderNo,
                    productCode,
                    fulfillmentKey,
                    status: OrderFulfillmentStatus.PROCESSING,
                    attempts: 1,
                    payload: { productCode, fulfillmentKey },
                });
            } else {
                record.productCode = productCode;
                record.fulfillmentKey = fulfillmentKey;
                record.status = OrderFulfillmentStatus.PROCESSING;
                record.attempts += 1;
                record.lastError = null;
            }
            return { run: true, record: await repository.save(record) };
        });

        if (!attempt.run) {
            return {
                success: attempt.record.status === OrderFulfillmentStatus.SUCCEEDED,
                status: attempt.record.status,
                message:
                    attempt.record.status === OrderFulfillmentStatus.SUCCEEDED
                        ? "订单已完成履约"
                        : "订单正在履约处理中",
            };
        }

        const result = await this.fulfillmentRegistry.handleOrder(order, fulfillmentKey);
        if (!result.success) {
            return this.fail(order, productCode, fulfillmentKey, result.message);
        }
        const handler = this.fulfillmentRegistry.getHandler(fulfillmentKey);
        const demo = result.demo === true || handler?.executionMode === "demo";

        try {
            const saved = await getManager().transaction(async (manager: EntityManager) => {
                const repository = manager.getRepository(OrderFulfillmentEntity);
                const record = await repository.findOne({ where: { orderNo: order.orderNo } });
                if (!record) throw new Error(`履约记录不存在: ${order.orderNo}`);
                record.status = OrderFulfillmentStatus.SUCCEEDED;
                record.fulfilledAt = new Date();
                record.lastError = null;
                record.payload = { ...(record.payload || {}), productCode, fulfillmentKey, demo };
                const savedRecord = await repository.save(record);
                await this.orderEventService.record(
                    {
                        orderNo: order.orderNo,
                        providerCode: null,
                        eventType: "fulfillment_succeeded",
                        success: true,
                        payload: {
                            productCode,
                            fulfillmentKey,
                            attempts: savedRecord.attempts,
                            demo,
                        },
                    },
                    manager,
                );
                return savedRecord;
            });
            return { success: true, status: saved.status, message: result.message, demo };
        } catch (error) {
            this.logger.error(`履约成功状态保存失败: orderNo=${order.orderNo}, error=${error.message}`, error.stack);
            return { success: false, status: OrderFulfillmentStatus.PROCESSING, message: "履约结果保存失败，请重试" };
        }
    }

    async retry(order: OrderEntity): Promise<FulfillmentResult> {
        return this.fulfill(order);
    }

    async findByOrderNo(orderNo: string): Promise<OrderFulfillmentEntity | null> {
        return this.fulfillmentRepository.findOne({ where: { orderNo } });
    }

    private async fail(
        order: OrderEntity,
        productCode: string,
        fulfillmentKey: string,
        message: string,
    ): Promise<FulfillmentResult> {
        try {
            const saved = await getManager().transaction(async (manager: EntityManager) => {
                const repository = manager.getRepository(OrderFulfillmentEntity);
                let record = await repository.findOne({ where: { orderNo: order.orderNo } });
                if (!record) {
                    record = repository.create({
                        orderNo: order.orderNo,
                        productCode,
                        fulfillmentKey,
                        attempts: 0,
                        payload: { productCode, fulfillmentKey },
                    });
                }
                record.status = OrderFulfillmentStatus.FAILED;
                record.lastError = message.substring(0, 500);
                const savedRecord = await repository.save(record);
                await this.orderEventService.record(
                    {
                        orderNo: order.orderNo,
                        providerCode: null,
                        eventType: "fulfillment_failed",
                        success: false,
                        reason: message,
                        payload: { productCode, fulfillmentKey, attempts: savedRecord.attempts },
                    },
                    manager,
                );
                return savedRecord;
            });
            return { success: false, status: saved.status, message };
        } catch (error) {
            this.logger.error(`履约失败状态保存失败: orderNo=${order.orderNo}, error=${error.message}`, error.stack);
            return { success: false, status: OrderFulfillmentStatus.FAILED, message };
        }
    }
}
