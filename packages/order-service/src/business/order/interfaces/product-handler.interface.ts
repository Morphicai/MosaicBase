import { OrderEntity } from "../entities/order.entity";

/**
 * 商品处理结果
 */
export interface ProductHandlerResult {
    /** 是否处理成功 */
    success: boolean;
    /** 处理消息 */
    message: string;
    /** 处理数据（可选） */
    data?: any;
    /** 当前 handler 是否只是本地演示实现，避免把日志成功误认为真实权益已发放。 */
    demo?: boolean;
}

/**
 * 商品履约处理器接口。
 * 商品代码是运营侧稳定标识，履约实现通过 key 绑定，允许多个商品复用同一实现。
 */
export interface IProductFulfillmentHandler {
    /** 演示 handler 不代表真实外部权益已经发放。未声明时按 live 处理。 */
    readonly executionMode?: "demo" | "live";
    /**
     * 获取履约实现的稳定 key
     */
    getFulfillmentKey(): string;

    /**
     * 处理订单支付成功后的逻辑
     * @param order 订单实体
     * @returns 处理结果
     */
    handle(order: OrderEntity): Promise<ProductHandlerResult>;

    /**
     * 验证订单是否可以处理
     * @param order 订单实体
     * @returns 是否可以处理
     */
    validate(order: OrderEntity): Promise<boolean>;
}

/** 兼容已有文件名，运行时不再按 productId 注册。 */
export type IProductHandler = IProductFulfillmentHandler;
